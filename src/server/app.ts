import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runContract, approvedProposal, type RunEvent } from '../agent/run';
import { fxForFacts } from '../adapters/fx';
import { scanForInjection } from '../adapters/injection';
import { readPdfDocument } from '../adapters/pdf-read';
import { quarantineForPages } from '../adapters/extract/rules';
import { decide } from '../core/policy';
import { verifyChain, canonicalJson, type AuditEvent } from '../core/audit';
import { sha256 } from '../core/ids';
import { STANDING_AUTH, DEFAULT_DEMO_NOW, OUTBOX_DIR } from '../config';
import { API_TOKEN, authRequired, clientIp, isAuthorized, RateWindow, setAuthCookie, tokenMatches } from './auth';
import { dueForAutoSweep, startLoop } from './scheduler';
import { inboxDir, ingestInbox } from './intake';
import { db } from '../db/client';
import { ensureSchema } from '../db/schema';
import type { ContractFact, Decision } from '../core/types';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WEB = resolve(ROOT, 'web');
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';

const mutationLimit = new RateWindow(120, 60_000);
const authFailLimit = new RateWindow(10, 60_000);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
};

const streamClients = new Set<ServerResponse>();

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
  });
  res.end(data);
}

/** Rate-limits every mutation and, when CE_API_TOKEN is set, gates it behind the operator key. */
function guardMutation(req: IncomingMessage, res: ServerResponse): boolean {
  const ip = clientIp(req);
  if (!mutationLimit.allow(ip)) {
    json(res, 429, { error: 'too many requests; slow down' });
    return false;
  }
  if (authRequired && !isAuthorized(req)) {
    if (!authFailLimit.allow(ip)) {
      json(res, 429, { error: 'too many failed attempts' });
      return false;
    }
    json(res, 401, { error: 'operator key required', code: 'AUTH_REQUIRED' });
    return false;
  }
  return true;
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function broadcast(event: RunEvent & { runId?: string; contractId?: string }): void {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of streamClients) {
    try {
      res.write(payload);
    } catch {
      streamClients.delete(res);
    }
  }
}

async function flagValue(key: string): Promise<string | null> {
  try {
    const r = await db().execute({ sql: 'SELECT value FROM flags WHERE key = ?', args: [key] });
    const v = r.rows[0]?.value;
    return v === undefined || v === null ? null : String(v);
  } catch {
    return null;
  }
}

async function setFlag(key: string, value: string): Promise<void> {
  await db().execute({
    sql: `INSERT INTO flags (key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    args: [key, value],
  });
}

async function clock(): Promise<string> {
  const stored = await flagValue('clock');
  if (stored && /^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored;
  return process.env.DEMO_NOW ?? DEFAULT_DEMO_NOW;
}

type SweepLane = 'dry-run' | 'live';

interface SweepResult {
  contractId: string;
  kind?: string;
  status?: string;
  gate?: string;
  sendAt?: string | null;
  sent?: boolean;
  error?: string;
}

interface SweepSummary {
  today: string;
  lane: SweepLane;
  ran: number;
  armed: number;
  awaiting: number;
  elsewhere: number;
  sent: number;
  failed: number;
}

let sweeping = false;

async function sweepAll(lane: SweepLane): Promise<{ summary: SweepSummary; results: SweepResult[] } | null> {
  if (sweeping) return null;
  sweeping = true;
  try {
    const today = await clock();
    const ids = await db().execute(`SELECT id FROM contracts ORDER BY id`);
    const results: SweepResult[] = [];

    for (const row of ids.rows) {
      const contractId = String(row.id);
      try {
        const outcome = await runContract(
          {
            contractId,
            today,
            lane,
            liveEmail: process.env.CE_LIVE_EMAIL === '1',
            actor: 'sweep',
          },
          { onEvent: (e) => broadcast({ ...e, contractId }) },
        );
        results.push({
          contractId,
          kind: outcome.decision.kind,
          status: outcome.status,
          gate: outcome.gate.code,
          sendAt: outcome.decision.sendAt,
          sent: Boolean(outcome.send || outcome.receipt),
        });
      } catch (err) {
        results.push({ contractId, error: (err as Error).message });
      }
    }

    const summary: SweepSummary = {
      today,
      lane,
      ran: results.length,
      armed: results.filter((r) => r.kind === 'ARMED').length,
      awaiting: results.filter((r) => r.kind === 'AWAITING_APPROVAL').length,
      elsewhere: results.filter((r) => ['NEEDS_HUMAN', 'MISSED_WINDOW', 'BLOCKED_QUARANTINE'].includes(String(r.kind))).length,
      sent: results.filter((r) => r.sent).length,
      failed: results.filter((r) => r.error).length,
    };
    broadcast({ type: 'sweep.finished', payload: summary, ts: new Date().toISOString() });
    return { summary, results };
  } finally {
    sweeping = false;
  }
}

function parseValue(raw: unknown): string | number | null {
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(String(raw)) as string | number | null;
  } catch {
    return String(raw);
  }
}

async function factsFor(contractId: string): Promise<ContractFact[]> {
  const r = await db().execute({
    sql: `SELECT id, field, value_json, page, quote, confidence, extractor FROM contract_facts WHERE contract_id = ?`,
    args: [contractId],
  });
  return r.rows.map((row) => ({
    id: String(row.id),
    contractId,
    field: String(row.field) as ContractFact['field'],
    value: parseValue(row.value_json),
    page: row.page === null || row.page === undefined ? null : Number(row.page),
    quote: String(row.quote ?? ''),
    confidence: Number(row.confidence ?? 0),
    extractor: String(row.extractor ?? 'unknown'),
  }));
}

interface ContractView {
  id: string;
  title: string;
  vendor: string;
  facts: number;
  decision: Decision;
  sendAt: string | null;
  latestRun: { id: string; lane: string; status: string; startedAt: string } | null;
  latestAction: { id: string; tool: string; status: string; ref: string | null; executedAt: string | null } | null;
  pendingApproval: { approvalId: string; actionId: string } | null;
  approved: boolean;
  letterUrl: string | null;
}

interface SourceView {
  title: string | null;
  text: string;
  pages: string[] | null;
}

const pdfCache = new Map<string, { mtimeMs: number; view: SourceView }>();

async function readSource(sourcePath: string): Promise<SourceView> {
  const empty: SourceView = { title: null, text: '', pages: null };
  if (!sourcePath) return empty;
  const file = resolve(ROOT, sourcePath);
  if (!existsSync(file)) return empty;

  try {
    if (!sourcePath.toLowerCase().endsWith('.pdf')) {
      const text = readFileSync(file, 'utf8');
      return { title: text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? null, text, pages: null };
    }
    const mtimeMs = statSync(file).mtimeMs;
    const cached = pdfCache.get(file);
    if (cached && cached.mtimeMs === mtimeMs) return cached.view;
    const pdf = await readPdfDocument(readFileSync(file));
    const view: SourceView = { title: pdf.title, text: pdf.pages.join('\n'), pages: pdf.pages };
    pdfCache.set(file, { mtimeMs, view });
    return view;
  } catch {
    return empty;
  }
}

async function contractView(id: string, today: string): Promise<ContractView | null> {
  const c = await db().execute({
    sql: `SELECT id, title, vendor, source_path FROM contracts WHERE id = ?`,
    args: [id],
  });
  const row = c.rows[0];
  if (!row) return null;

  const facts = await factsFor(id);
  const src = await readSource(String(row.source_path ?? ''));
  const quarantine = src.pages
    ? quarantineForPages(src.pages)
    : src.text
      ? scanForInjection(src.text)
      : null;
  const fx = await fxForFacts(facts);
  const decision = decide({
    contractId: id,
    facts,
    quarantine,
    authorization: STANDING_AUTH,
    now: today,
    fx,
  });

  const run = await db().execute({
    sql: `SELECT id, lane, status, started_at FROM runs WHERE contract_id = ? ORDER BY started_at DESC LIMIT 1`,
    args: [id],
  });
  const action = await db().execute({
    sql: `SELECT id, tool, status, external_ref, executed_at FROM actions WHERE contract_id = ? ORDER BY created_at DESC LIMIT 1`,
    args: [id],
  });
  const pending = await db().execute({
    sql: `SELECT ap.id AS approval_id, a.id AS action_id
          FROM approvals ap JOIN actions a ON a.id = ap.action_id
          WHERE a.contract_id = ? AND ap.status = 'pending' ORDER BY ap.requested_at DESC LIMIT 1`,
    args: [id],
  });
  const approved = await approvedProposal(id);
  const runRow = run.rows[0];
  const actionRow = action.rows[0];
  const pendingRow = pending.rows[0];

  const letterName = decision.deadline ? `notice-${id}-${decision.deadline.renewalDate}.pdf` : null;
  const choreName = decision.deadline ? `chore-${id}-${decision.deadline.renewalDate}.pdf` : null;
  const artifactName = [letterName, choreName].find((n) => n !== null && existsSync(resolve(OUTBOX_DIR, n))) ?? null;

  return {
    id,
    title: src.title || String(row.title),
    vendor: String(row.vendor),
    facts: facts.length,
    decision,
    sendAt: decision.sendAt,
    latestRun: runRow
      ? { id: String(runRow.id), lane: String(runRow.lane), status: String(runRow.status), startedAt: String(runRow.started_at) }
      : null,
    latestAction: actionRow
      ? {
          id: String(actionRow.id),
          tool: String(actionRow.tool),
          status: String(actionRow.status),
          ref: actionRow.external_ref === null ? null : String(actionRow.external_ref),
          executedAt: actionRow.executed_at === null ? null : String(actionRow.executed_at),
        }
      : null,
    pendingApproval: pendingRow
      ? { approvalId: String(pendingRow.approval_id), actionId: String(pendingRow.action_id) }
      : null,
    approved: Boolean(approved),
    letterUrl: artifactName ? `/api/letter/${artifactName}` : null,
  };
}

async function state(): Promise<unknown> {
  const today = await clock();
  const ids = await db().execute(`SELECT id FROM contracts ORDER BY id`);
  const contracts: ContractView[] = [];
  for (const r of ids.rows) {
    const view = await contractView(String(r.id), today);
    if (view) contracts.push(view);
  }
  const kill = (await flagValue('kill_switch')) === '1' || process.env.CE_KILL === '1';
  const approvals = await db().execute(
    `SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'`,
  );
  const sent = await db().execute(
    `SELECT COUNT(*) AS n FROM actions WHERE status = 'sent'`,
  );
  return {
    clock: today,
    killSwitch: kill,
    cap: STANDING_AUTH.capMinor,
    leadBufferDays: STANDING_AUTH.leadBufferDays,
    contracts,
    stats: {
      contracts: contracts.length,
      pendingApprovals: Number(approvals.rows[0]?.n ?? 0),
      sent: Number(sent.rows[0]?.n ?? 0),
    },
  };
}

async function audit(): Promise<unknown> {
  const runs = await db().execute(`SELECT id FROM runs ORDER BY started_at DESC LIMIT 50`);
  const broken: { runId: string; seq: number; reason: string }[] = [];
  let checked = 0;
  for (const r of runs.rows) {
    const runId = String(r.id);
    const ev = await db().execute({
      sql: `SELECT id, seq, ts, actor, type, payload_json, prev_hash, hash FROM events WHERE run_id = ? ORDER BY seq`,
      args: [runId],
    });
    if (ev.rows.length === 0) continue;
    const chain: AuditEvent[] = ev.rows.map((e) => ({
      id: String(e.id),
      seq: Number(e.seq),
      ts: String(e.ts),
      actor: String(e.actor),
      type: String(e.type),
      payload: JSON.parse(String(e.payload_json)),
      prevHash: String(e.prev_hash),
      hash: String(e.hash),
    }));
    checked += 1;
    const check = verifyChain(chain);
    if (!check.ok) broken.push({ runId, seq: check.brokenSeq ?? -1, reason: check.reason ?? 'broken' });
  }
  return { ok: broken.length === 0, runsChecked: checked, broken };
}

/**
 * Everything a judge needs to replay one contract: grounded facts, the verdict,
 * the run steps, actions, approvals and the hash-linked events, plus a digest
 * of the stable inputs. No clock timestamp enters the digest, so the same
 * corpus on the same demo date always hashes the same.
 */
async function traceBundle(contractId: string, today: string, view: ContractView): Promise<unknown> {
  const facts = await factsFor(contractId);
  const runs = await db().execute({
    sql: `SELECT id, trigger, lane, status, started_at, ended_at, halt_reason
          FROM runs WHERE contract_id = ? ORDER BY started_at DESC`,
    args: [contractId],
  });
  const steps = await db().execute({
    sql: `SELECT s.run_id, s.seq, s.name, s.status, s.latency_ms, s.detail_json
          FROM steps s JOIN runs r ON r.id = s.run_id
          WHERE r.contract_id = ? ORDER BY r.started_at, s.seq`,
    args: [contractId],
  });
  const actions = await db().execute({
    sql: `SELECT id, run_id, tool, args_json, idempotency_key, status, external_ref, executed_at, created_at
          FROM actions WHERE contract_id = ? ORDER BY created_at DESC`,
    args: [contractId],
  });
  const approvals = await db().execute({
    sql: `SELECT ap.id, ap.action_id, ap.status, ap.requested_at, ap.decided_at, ap.decided_by, ap.reason
          FROM approvals ap JOIN actions a ON a.id = ap.action_id
          WHERE a.contract_id = ? ORDER BY ap.requested_at DESC`,
    args: [contractId],
  });
  const events = await db().execute({
    sql: `SELECT e.id AS event_id, e.run_id, e.seq, e.ts, e.actor, e.type, e.payload_json, e.prev_hash, e.hash
          FROM events e JOIN runs r ON r.id = e.run_id
          WHERE r.contract_id = ? ORDER BY r.started_at, e.seq`,
    args: [contractId],
  });

  const byRun = new Map<string, AuditEvent[]>();
  for (const e of events.rows) {
    const runId = String(e.run_id);
    const chain = byRun.get(runId) ?? [];
    chain.push({
      id: String(e.event_id),
      seq: Number(e.seq),
      ts: String(e.ts),
      actor: String(e.actor),
      type: String(e.type),
      payload: JSON.parse(String(e.payload_json)),
      prevHash: String(e.prev_hash),
      hash: String(e.hash),
    });
    byRun.set(runId, chain);
  }
  const broken: { runId: string; seq: number; reason: string }[] = [];
  for (const [runId, chain] of byRun) {
    const check = verifyChain(chain);
    if (!check.ok) broken.push({ runId, seq: check.brokenSeq ?? -1, reason: check.reason ?? 'broken' });
  }

  const digestFacts = facts
    .map((f) => ({ field: f.field, value: f.value, page: f.page, quote: f.quote, confidence: f.confidence }))
    .sort((a, b) => `${a.field}|${a.quote}`.localeCompare(`${b.field}|${b.quote}`));

  const decisionDigest = sha256(
    canonicalJson({
      contractId,
      clock: today,
      facts: digestFacts,
      verdict: {
        kind: view.decision.kind,
        deadline: view.decision.deadline
          ? `${view.decision.deadline.renewalDate}|${view.decision.deadline.noticeDueDate}`
          : null,
        sendAt: view.decision.sendAt,
        idempotencyKey: view.decision.idempotencyKey,
        codes: view.decision.reasons.map((r) => r.code),
      },
    }),
  );

  return {
    schema: 'clause-and-effect/trace@1',
    generatedAt: new Date().toISOString(),
    clock: today,
    contract: { id: contractId, title: view.title, vendor: view.vendor, letterUrl: view.letterUrl },
    decision: view.decision,
    decisionDigest,
    facts,
    runs: runs.rows.map((r) => ({
      id: String(r.id),
      trigger: String(r.trigger),
      lane: String(r.lane),
      status: String(r.status),
      startedAt: String(r.started_at),
      endedAt: r.ended_at === null ? null : String(r.ended_at),
      haltReason: r.halt_reason === null ? null : String(r.halt_reason),
    })),
    steps: steps.rows.map((s) => ({
      runId: String(s.run_id),
      seq: Number(s.seq),
      name: String(s.name),
      status: String(s.status),
      latencyMs: Number(s.latency_ms),
      detail: JSON.parse(String(s.detail_json)),
    })),
    actions: actions.rows.map((a) => ({
      id: String(a.id),
      runId: String(a.run_id),
      tool: String(a.tool),
      args: JSON.parse(String(a.args_json)),
      idempotencyKey: String(a.idempotency_key),
      status: String(a.status),
      ref: a.external_ref === null ? null : String(a.external_ref),
      executedAt: a.executed_at === null ? null : String(a.executed_at),
      createdAt: String(a.created_at),
    })),
    approvals: approvals.rows.map((a) => ({
      id: String(a.id),
      actionId: String(a.action_id),
      status: String(a.status),
      requestedAt: String(a.requested_at),
      decidedAt: a.decided_at === null ? null : String(a.decided_at),
      decidedBy: a.decided_by === null ? null : String(a.decided_by),
      reason: a.reason === null ? null : String(a.reason),
    })),
    events: events.rows.map((e) => ({
      runId: String(e.run_id),
      seq: Number(e.seq),
      ts: String(e.ts),
      actor: String(e.actor),
      type: String(e.type),
      payload: JSON.parse(String(e.payload_json)),
      prevHash: String(e.prev_hash),
      hash: String(e.hash),
    })),
    audit: { ok: broken.length === 0, runsChecked: byRun.size, broken },
  };
}

function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  let rel = pathname === '/' ? 'landing.html' : decodeURIComponent(pathname.slice(1));
  if (rel === 'console' || rel === 'console/') rel = 'console.html';
  const file = normalize(join(WEB, rel));
  if (!file.startsWith(WEB)) {
    json(res, 403, { error: 'forbidden' });
    return true;
  }
  try {
    if (!statSync(file).isFile()) return false;
  } catch {
    return false;
  }
  const data = readFileSync(file);
  res.writeHead(200, {
    'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': 'no-store',
    'content-length': data.length,
  });
  res.end(data);
  return true;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const { pathname } = url;
  const method = req.method ?? 'GET';

  try {
    if (pathname === '/api/health') {
      json(res, 200, { ok: true, service: 'clause-and-effect', clock: await clock(), auth: authRequired ? 'operator-key' : 'open' });
      return;
    }

    if (authRequired && method === 'GET' && (pathname === '/console' || pathname === '/console.html') && url.searchParams.has('key')) {
      const key = url.searchParams.get('key') ?? '';
      if (!tokenMatches(key)) {
        json(res, 401, { error: 'invalid operator key' });
        return;
      }
      setAuthCookie(res, req, key);
      res.writeHead(302, { location: '/console.html' });
      res.end();
      return;
    }

    if (pathname === '/api/state' && method === 'GET') {
      json(res, 200, await state());
      return;
    }

    if (pathname === '/api/sweep' && method === 'POST') {
      if (!guardMutation(req, res)) return;
      const body = await readBody(req);
      const lane: SweepLane = body.lane === 'live' ? 'live' : 'dry-run';
      const out = await sweepAll(lane);
      if (!out) {
        json(res, 409, { error: 'sweep already running' });
        return;
      }
      json(res, 200, { ...out.summary, results: out.results });
      return;
    }

    if (pathname === '/api/stream' && method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'stream.open', ts: new Date().toISOString() })}\n\n`);
      streamClients.add(res);
      req.on('close', () => streamClients.delete(res));
      return;
    }

    if (pathname === '/api/audit/verify' && method === 'GET') {
      json(res, 200, await audit());
      return;
    }

    if (pathname === '/api/kill' && method === 'POST') {
      if (!guardMutation(req, res)) return;
      const body = await readBody(req);
      const on = Boolean(body.on);
      await setFlag('kill_switch', on ? '1' : '0');
      broadcast({ type: 'kill.switched', payload: { on }, ts: new Date().toISOString() });
      json(res, 200, { killSwitch: on });
      return;
    }

    if (pathname === '/api/clock' && method === 'POST') {
      if (!guardMutation(req, res)) return;
      const body = await readBody(req);
      const now = String(body.now ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(now)) {
        json(res, 400, { error: 'clock must be YYYY-MM-DD' });
        return;
      }
      await setFlag('clock', now);
      json(res, 200, { clock: now });
      return;
    }

    const contractMatch = /^\/api\/contracts\/([\w-]+)$/.exec(pathname);
    if (contractMatch && method === 'GET') {
      const id = contractMatch[1]!;
      const view = await contractView(id, await clock());
      if (!view) {
        json(res, 404, { error: 'contract not found' });
        return;
      }
      json(res, 200, { ...view, facts: await factsFor(id) });
      return;
    }

    const eventsMatch = /^\/api\/contracts\/([\w-]+)\/events$/.exec(pathname);
    if (eventsMatch && method === 'GET') {
      const contractId = eventsMatch[1]!;
      const last = await db().execute({
        sql: `SELECT id FROM runs WHERE contract_id = ? ORDER BY started_at DESC LIMIT 1`,
        args: [contractId],
      });
      const runId = last.rows[0]?.id;
      if (!runId) {
        json(res, 200, { runId: null, events: [] });
        return;
      }
      const ev = await db().execute({
        sql: `SELECT ts, actor, type, payload_json FROM events WHERE run_id = ? ORDER BY seq`,
        args: [String(runId)],
      });
      json(res, 200, {
        runId: String(runId),
        events: ev.rows.map((e) => ({
          ts: String(e.ts),
          type: String(e.type),
          payload: JSON.parse(String(e.payload_json)),
        })),
      });
      return;
    }

    const bundleMatch = /^\/api\/contracts\/([\w-]+)\/bundle$/.exec(pathname);
    if (bundleMatch && method === 'GET') {
      const id = bundleMatch[1]!;
      const today = await clock();
      const view = await contractView(id, today);
      if (!view) {
        json(res, 404, { error: 'contract not found' });
        return;
      }
      const bundle = await traceBundle(id, today, view);
      if (url.searchParams.get('download') === '1') {
        const body = JSON.stringify(bundle, null, 2);
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="trace-${id}.json"`,
          'cache-control': 'no-store',
          'content-length': Buffer.byteLength(body),
        });
        res.end(body);
        return;
      }
      json(res, 200, bundle);
      return;
    }

    const runMatch = /^\/api\/contracts\/([\w-]+)\/run$/.exec(pathname);
    if (runMatch && method === 'POST') {
      if (!guardMutation(req, res)) return;
      const contractId = runMatch[1]!;
      const body = await readBody(req);
      const lane = body.lane === 'live' ? 'live' : 'dry-run';
      const today = await clock();
      const outcome = await runContract(
        {
          contractId,
          today,
          lane,
          liveEmail: process.env.CE_LIVE_EMAIL === '1',
          actor: String(body.actor ?? 'console'),
        },
        {
          onEvent: (e) => broadcast({ ...e, runId: undefined, contractId }),
        },
      );
      broadcast({ type: 'run.finished', payload: { runId: outcome.runId, contractId, status: outcome.status, gate: outcome.gate.code }, ts: new Date().toISOString() });
      json(res, 200, outcome);
      return;
    }

    if (pathname === '/api/approvals' && method === 'GET') {
      const r = await db().execute(
        `SELECT ap.id, ap.status, ap.requested_at, ap.decided_at, ap.decided_by, ap.reason,
                a.id AS action_id, a.contract_id, a.tool, a.args_json
         FROM approvals ap JOIN actions a ON a.id = ap.action_id
         ORDER BY ap.requested_at DESC LIMIT 50`,
      );
      json(res, 200, {
        approvals: r.rows.map((row) => ({
          id: String(row.id),
          status: String(row.status),
          requestedAt: String(row.requested_at),
          decidedAt: row.decided_at === null ? null : String(row.decided_at),
          decidedBy: row.decided_by === null ? null : String(row.decided_by),
          reason: row.reason === null ? null : String(row.reason),
          actionId: String(row.action_id),
          contractId: String(row.contract_id),
          tool: String(row.tool),
          args: JSON.parse(String(row.args_json)),
        })),
      });
      return;
    }

    const approvalMatch = /^\/api\/approvals\/([\w-]+)$/.exec(pathname);
    if (approvalMatch && method === 'POST') {
      if (!guardMutation(req, res)) return;
      const id = approvalMatch[1]!;
      const body = await readBody(req);
      const verdict = body.decision === 'approve' ? 'approved' : 'rejected';
      const by = String(body.by ?? 'operator');
      const note = String(body.note ?? '');
      const now = new Date().toISOString();

      const found = await db().execute({
        sql: `SELECT id, action_id, status FROM approvals WHERE id = ?`,
        args: [id],
      });
      const row = found.rows[0];
      if (!row) {
        json(res, 404, { error: 'approval not found' });
        return;
      }
      if (String(row.status) !== 'pending') {
        json(res, 409, { error: `approval already ${row.status}` });
        return;
      }
      await db().execute({
        sql: `UPDATE approvals SET status = ?, decided_at = ?, decided_by = ?, reason = ? WHERE id = ?`,
        args: [verdict, now, by, note, id],
      });
      await db().execute({
        sql: `UPDATE actions SET status = ? WHERE id = ?`,
        args: [verdict, String(row.action_id)],
      });
      broadcast({ type: 'approval.decided', payload: { approvalId: id, decision: verdict, by }, ts: now });
      json(res, 200, { id, status: verdict, decidedBy: by });
      return;
    }

    const letterMatch = /^\/api\/letter\/([\w.-]+\.pdf)$/.exec(pathname);
    if (letterMatch && method === 'GET') {
      if (!guardMutation(req, res)) return;
      const file = resolve(OUTBOX_DIR, letterMatch[1]!);
      try {
        const data = readFileSync(file);
        res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${letterMatch[1]}"` });
        res.end(data);
      } catch {
        json(res, 404, { error: 'letter not found' });
      }
      return;
    }

    if (method === 'GET' && serveStatic(req, res, pathname)) return;

    json(res, 404, { error: 'not found' });
  } catch (err) {
    json(res, 500, { error: (err as Error).message });
  }
});

await ensureSchema();
server.listen(PORT, HOST, async () => {
  console.log(`\n  CLAUSE & EFFECT · console server`);
  console.log(`  http://localhost:${PORT}/console.html`);
  console.log(`  bind ${HOST}:${PORT} · auth ${authRequired ? 'operator key' : 'open (local)'}`);
  if (!authRequired && HOST !== '127.0.0.1' && HOST !== 'localhost') {
    console.log('  WARNING: reachable beyond localhost with no CE_API_TOKEN — set one before exposing');
  }
  console.log(`  clock ${await clock()}\n`);

  if (process.env.CE_AUTO_SWEEP !== '0') {
    startLoop(async () => {
      const today = await clock();
      const lastRun = await flagValue('auto_sweep_date');
      const killSwitch = (await flagValue('kill_switch')) === '1';
      if (!dueForAutoSweep({ today, lastRun, killSwitch, enabled: true })) return;
      const out = await sweepAll('dry-run');
      if (!out) return;
      await setFlag('auto_sweep_date', today);
      const s = out.summary;
      console.log(
        `  auto sweep ${today} · ran ${s.ran} · armed ${s.armed} · awaiting ${s.awaiting} · elsewhere ${s.elsewhere} · sent ${s.sent} · failed ${s.failed}`,
      );
    }, 300_000, 1500);
    console.log('  auto sweep armed · once per clock day (5 min poll)');
  } else {
    console.log('  auto sweep disabled (CE_AUTO_SWEEP=0)');
  }

  if (process.env.CE_INBOX !== '0') {
    startLoop(async () => {
      const results = await ingestInbox();
      for (const r of results) {
        if (r.status === 'error') {
          console.log(`  intake rejected ${r.file}: ${r.error}`);
          continue;
        }
        if (r.status !== 'ingested' || !r.id) continue;
        console.log(`  intake ${r.file} → ${r.id} · ${r.facts} facts`);
        broadcast({
          type: 'intake.ingested',
          payload: { contractId: r.id, file: r.file, facts: r.facts },
          ts: new Date().toISOString(),
        });
        const contractId = r.id;
        try {
          const outcome = await runContract(
            { contractId, today: await clock(), lane: 'dry-run', liveEmail: false, actor: 'intake' },
            { onEvent: (e) => broadcast({ ...e, contractId }) },
          );
          console.log(`  intake ${contractId} · ${outcome.decision.kind} (${outcome.gate.code})`);
        } catch (err) {
          console.log(`  intake run failed ${contractId}: ${(err as Error).message}`);
        }
      }
    }, 60_000, 2500);
    console.log(`  inbox watched · ${inboxDir()} (60s poll)`);
  } else {
    console.log('  inbox intake disabled (CE_INBOX=0)');
  }
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
