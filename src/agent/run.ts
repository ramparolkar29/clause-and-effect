import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFixture } from '../adapters/extract/fixture';
import { extractPages } from '../adapters/extract/rules';
import { readPdfDocument } from '../adapters/pdf-read';
import { fxForFacts } from '../adapters/fx';
import { decide } from '../core/policy';
import { gateSend, type GateResult } from '../core/gate';
import { appendEvent, verifyChain, type AuditEvent } from '../core/audit';
import { newId, sha256 } from '../core/ids';
import { resolvedValue } from '../core/provenance';
import { renderNoticePdf } from '../tools/pdf';
import { renderChorePdf } from '../tools/chore-pdf';
import { executeSandbox, type SandboxReceipt } from '../tools/sandbox';
import { sendNotice, type SendResult } from '../tools/email';
import { OUTBOX_DIR, STANDING_AUTH } from '../config';
import { db } from '../db/client';
import { ensureSchema } from '../db/schema';
import type { ContractFact, Decision, QuarantineFlag } from '../core/types';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export type Lane = 'dry-run' | 'live';

export interface RunOptions {
  contractId: string;
  today: string;
  lane: Lane;
  /** true delivers to the vendor address; false routes to the sandbox sink. */
  liveEmail: boolean;
  actor: string;
  /** Optional document text; defaults to the demo fixture on disk. */
  text?: string;
}

export interface RunEvent {
  type: string;
  payload: unknown;
  ts: string;
}

export interface RunOutcome {
  runId: string;
  contractId: string;
  decision: Decision;
  gate: GateResult;
  status: 'completed' | 'halted' | 'failed';
  letter: { pages: number; bytes: number; sha256: string; path: string } | null;
  send: SendResult | null;
  receipt: SandboxReceipt | null;
  approval: { approvalId: string; actionId: string } | null;
  events: RunEvent[];
  auditOk: boolean;
  actionId?: string;
  error?: string;
}

interface Meta {
  runId: string;
  contractId: string;
  title: string;
  vendor: string;
  sourcePath: string;
  sourceSha256: string;
}

interface Loaded {
  title: string;
  sourcePath: string;
  source: string;
  sourceSha256: string;
  extractor: string;
  extraction: { facts: ContractFact[]; quarantine: QuarantineFlag | null };
}

/**
 * The demo corpus ships as PDFs. Text is read from the PDF's own page layer, so
 * every fact's page number and quote come from the document the agent was given.
 * Inline text and the markdown fixtures remain for tests and the eval set.
 * Contracts that arrived through the inbox are found by their stored path.
 */
async function loadFromFile(contractId: string, file: string, sourcePath: string): Promise<Loaded> {
  if (file.toLowerCase().endsWith('.pdf')) {
    const bytes = readFileSync(file);
    const pdf = await readPdfDocument(bytes);
    const ex = extractPages(contractId, pdf.pages, pdf.title);
    return {
      title: (pdf.title ?? contractId).trim(),
      sourcePath,
      source: pdf.pages.join('\n'),
      sourceSha256: createHash('sha256').update(bytes).digest('hex'),
      extractor: ex.extractor,
      extraction: { facts: ex.facts, quarantine: ex.quarantine },
    };
  }
  const text = readFileSync(file, 'utf8');
  return {
    title: (text.match(/^#\s+(.+)$/m)?.[1] ?? contractId).trim(),
    sourcePath,
    source: text,
    sourceSha256: sha256(text),
    extractor: 'fixture-ground-truth',
    extraction: extractFixture(text, contractId),
  };
}

async function loadDocument(contractId: string, inline?: string): Promise<Loaded> {
  if (inline !== undefined) {
    return {
      title: (inline.match(/^#\s+(.+)$/m)?.[1] ?? contractId).trim(),
      sourcePath: 'inline',
      source: inline,
      sourceSha256: sha256(inline),
      extractor: 'fixture-ground-truth',
      extraction: extractFixture(inline, contractId),
    };
  }

  const pdfFile = resolve(ROOT, 'demo/pdfs', `${contractId}.pdf`);
  if (existsSync(pdfFile)) {
    return loadFromFile(contractId, pdfFile, `demo/pdfs/${contractId}.pdf`);
  }

  const mdFile = resolve(ROOT, 'demo/contracts', `${contractId}.md`);
  if (existsSync(mdFile)) {
    return loadFromFile(contractId, mdFile, `demo/contracts/${contractId}.md`);
  }

  const stored = await db().execute({
    sql: 'SELECT source_path FROM contracts WHERE id = ?',
    args: [contractId],
  });
  const storedPath = stored.rows[0]?.source_path ? String(stored.rows[0].source_path) : null;
  if (storedPath) {
    const file = resolve(ROOT, storedPath);
    if (existsSync(file)) return loadFromFile(contractId, file, storedPath);
  }

  throw new Error(`no document for ${contractId}`);
}

interface EventDraft {
  actor: string;
  type: string;
  payload: unknown;
}

async function dbFlag(key: string): Promise<boolean> {
  try {
    const r = await db().execute({ sql: 'SELECT value FROM flags WHERE key = ?', args: [key] });
    const v = r.rows[0]?.value;
    return v === '1' || v === 'true';
  } catch {
    return false;
  }
}

async function dispatchKeyUsed(idem: string | null): Promise<boolean> {
  if (!idem) return false;
  try {
    const r = await db().execute({
      sql: `SELECT 1 FROM actions WHERE idempotency_key = ? AND status IN ('claimed', 'sent')`,
      args: [idem],
    });
    return r.rows.length > 0;
  } catch {
    return false;
  }
}

export async function approvedProposal(
  contractId: string,
): Promise<{ approvalId: string; actionId: string } | null> {
  try {
    const r = await db().execute({
      sql: `SELECT ap.id AS approval_id, a.id AS action_id
            FROM approvals ap
            JOIN actions a ON a.id = ap.action_id
            WHERE a.contract_id = ? AND ap.status = 'approved' AND a.status = 'approved'
            ORDER BY ap.decided_at DESC LIMIT 1`,
      args: [contractId],
    });
    const row = r.rows[0];
    if (!row) return null;
    return { approvalId: String(row.approval_id), actionId: String(row.action_id) };
  } catch {
    return null;
  }
}

async function ensureContract(meta: Meta): Promise<void> {
  await db().execute({
    sql: `INSERT OR IGNORE INTO contracts (id, title, vendor, source_path, source_sha256, status, created_at)
          VALUES (?, ?, ?, ?, ?, 'active', ?)`,
    args: [meta.contractId, meta.title, meta.vendor, meta.sourcePath, meta.sourceSha256, new Date().toISOString()],
  });
}

async function beginRun(meta: Meta, lane: Lane): Promise<void> {
  await db().execute({
    sql: `INSERT INTO runs (id, contract_id, trigger, lane, status, started_at)
          VALUES (?, ?, 'console', ?, 'running', ?)`,
    args: [meta.runId, meta.contractId, lane, new Date().toISOString()],
  });
}

async function writeSteps(runId: string, steps: { name: string; ms: number; detail?: unknown }[]): Promise<void> {
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i]!;
    await db().execute({
      sql: `INSERT INTO steps (id, run_id, seq, name, status, latency_ms, detail_json)
            VALUES (?, ?, ?, ?, 'ok', ?, ?)`,
      args: [`${runId}_step_${String(i).padStart(2, '0')}`, runId, i, s.name, Math.round(s.ms), JSON.stringify(s.detail ?? {})],
    });
  }
}

async function writeEvents(runId: string, drafts: EventDraft[]): Promise<{ ok: boolean; events: RunEvent[] }> {
  const ts = new Date().toISOString();
  const chain: AuditEvent[] = [];
  for (const d of drafts) chain.push(appendEvent(chain, { actor: d.actor, type: d.type, payload: d.payload, ts }));
  for (const e of chain) {
    await db().execute({
      sql: `INSERT INTO events (id, run_id, seq, ts, actor, type, payload_json, prev_hash, hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [e.id, runId, e.seq, e.ts, e.actor, e.type, JSON.stringify(e.payload), e.prevHash, e.hash],
    });
  }
  return { ok: verifyChain(chain).ok, events: chain.map((e) => ({ type: e.type, payload: e.payload, ts: e.ts })) };
}

async function closeRun(runId: string, status: 'completed' | 'halted' | 'failed'): Promise<void> {
  await db().execute({
    sql: `UPDATE runs SET status = ?, ended_at = ? WHERE id = ?`,
    args: [status, new Date().toISOString(), runId],
  });
}

async function createProposal(
  meta: Meta,
  idem: string,
  tool: string,
  args: unknown,
): Promise<{ approvalId: string; actionId: string } | null> {
  const proposalKey = `${idem}:proposal`;
  try {
    const existing = await db().execute({
      sql: `SELECT ap.id AS approval_id, a.id AS action_id
            FROM actions a JOIN approvals ap ON ap.action_id = a.id
            WHERE a.idempotency_key = ? AND ap.status = 'pending' LIMIT 1`,
      args: [proposalKey],
    });
    const row = existing.rows[0];
    if (row) return { approvalId: String(row.approval_id), actionId: String(row.action_id) };

    const actionId = newId('act');
    const approvalId = newId('apr');
    const now = new Date().toISOString();
    await db().execute({
      sql: `INSERT INTO actions (id, run_id, contract_id, tool, args_json, idempotency_key, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'awaiting_approval', ?)`,
      args: [actionId, meta.runId, meta.contractId, tool, JSON.stringify(args), proposalKey, now],
    });
    await db().execute({
      sql: `INSERT INTO approvals (id, action_id, status, requested_at) VALUES (?, ?, 'pending', ?)`,
      args: [approvalId, actionId, now],
    });
    return { approvalId, actionId };
  } catch {
    return null;
  }
}

async function markApprovalUsed(approvalId: string): Promise<void> {
  try {
    await db().execute({
      sql: `UPDATE approvals SET status = 'used' WHERE id = ?`,
      args: [approvalId],
    });
  } catch {
    /* the dispatch already happened; usage stamp is best effort */
  }
}

export async function runContract(
  opts: RunOptions,
  hooks?: { onEvent?: (e: RunEvent) => void },
): Promise<RunOutcome> {
  await ensureSchema();

  const runId = newId('run');
  const started = Date.now();
  const emit = (e: EventDraft) => hooks?.onEvent?.({ ...e, ts: new Date().toISOString() });

  const loaded = await loadDocument(opts.contractId, opts.text);
  const { title, sourcePath, source, sourceSha256, extractor, extraction } = loaded;
  const fx = await fxForFacts(extraction.facts);
  const decision = decide({
    contractId: opts.contractId,
    facts: extraction.facts,
    quarantine: extraction.quarantine,
    authorization: STANDING_AUTH,
    now: opts.today,
    fx,
  });

  const vendor = String(resolvedValue<string>(extraction.facts, 'vendor_name') ?? opts.contractId);
  const recipient = String(resolvedValue<string>(extraction.facts, 'vendor_notice_email') ?? '');
  const approvalRow = await approvedProposal(opts.contractId);

  const kill = process.env.CE_KILL === '1' || (await dbFlag('kill_switch'));
  // A rehearsal has no side effect, so a term that already went out may still be rendered.
  const alreadySent = opts.lane === 'dry-run' ? false : await dispatchKeyUsed(decision.idempotencyKey);
  // A term that has already been noticed must not queue a fresh approval request.
  const noticedBefore = decision.idempotencyKey ? await dispatchKeyUsed(decision.idempotencyKey) : false;
  const gate = gateSend({
    decision,
    today: opts.today,
    killSwitch: kill,
    alreadySent,
    approved: Boolean(approvalRow),
    mode: opts.liveEmail ? 'live' : 'sandbox',
    recipient,
    allowlist: STANDING_AUTH.allowlistedNoticeEmails,
  });

  const meta: Meta = { runId, contractId: opts.contractId, title, vendor, sourcePath, sourceSha256 };
  const events: EventDraft[] = [
    { actor: 'agent', type: 'agent.started', payload: { contractId: opts.contractId, lane: opts.lane, clock: opts.today, actor: opts.actor } },
    { actor: 'agent', type: 'contract.ingested', payload: { path: sourcePath, sha256: sourceSha256.slice(0, 16) } },
    { actor: 'agent', type: 'facts.extracted', payload: { count: extraction.facts.length, extractor } },
    { actor: 'policy', type: 'decision.computed', payload: { kind: decision.kind, reasons: decision.reasons.map((r) => r.code) } },
    { actor: 'gateway', type: 'gate.checked', payload: { code: gate.code, allowed: gate.allowed, approved: Boolean(approvalRow) } },
  ];
  const currency = String(resolvedValue<string>(extraction.facts, 'currency') ?? 'INR').toUpperCase();
  if (currency && currency !== 'INR') {
    events.push({
      actor: 'tool',
      type: 'fx.quoted',
      payload: fx
        ? { base: fx.base, rate: fx.rate, asOf: fx.asOf, source: fx.source }
        : { base: currency, unavailable: true },
    });
  }
  emit(events[0]!);

  const outcome = (extra: Partial<RunOutcome>): RunOutcome => ({
    runId,
    contractId: opts.contractId,
    decision,
    gate,
    status: 'halted',
    letter: null,
    send: null,
    receipt: null,
    approval: null,
    events: events.map((e) => ({ type: e.type, payload: e.payload, ts: new Date().toISOString() })),
    auditOk: false,
    ...extra,
  });

  try {
    await ensureContract(meta);
    await beginRun(meta, opts.lane);
  } catch (err) {
    return outcome({ error: `db unavailable: ${(err as Error).message}` });
  }

  const chorePlan = decision.chore && decision.chore !== 'renewal' ? decision.action ?? null : null;
  const isChore = Boolean(chorePlan);
  const choreFilename = `chore-${opts.contractId}-${decision.deadline?.renewalDate ?? 'due'}.pdf`;

  // A rehearsal is allowed to show its paper even when the gate holds the action
  // back: the point of "run dry" is to read exactly what would be filed.
  const renderChorePreview = async () => {
    if (!chorePlan) return null;
    mkdirSync(OUTBOX_DIR, { recursive: true });
    const t0 = Date.now();
    const pdf = await renderChorePdf({
      contractId: opts.contractId,
      title,
      facts: extraction.facts,
      decision,
      plan: chorePlan,
      today: opts.today,
      sandbox: true,
      receipt: null,
    });
    const pdfPath = resolve(OUTBOX_DIR, choreFilename);
    writeFileSync(pdfPath, pdf.bytes);
    const letter = {
      pages: pdf.pages,
      bytes: pdf.bytes.length,
      sha256: createHash('sha256').update(pdf.bytes).digest('hex'),
      path: relative(ROOT, pdfPath).replace(/\\/g, '/'),
    };
    return { letter, ms: Date.now() - t0 };
  };

  if (!gate.allowed) {
    let approval: { approvalId: string; actionId: string } | null = null;
    // A chore with no proposed action (over cap, conflict, incomplete form) has
    // nothing to approve — a human has to fix the input, not rubber-stamp it.
    const proposable = !isChore || chorePlan !== null;
    if (gate.code === 'APPROVAL_REQUIRED' && decision.idempotencyKey && !noticedBefore && proposable) {
      approval = await createProposal(
        meta,
        decision.idempotencyKey,
        chorePlan ? chorePlan.tool : 'email.send',
        chorePlan
          ? { tool: chorePlan.tool, plan: chorePlan, reasons: decision.reasons.map((r) => r.code), title, vendor }
          : {
              intendedTo: recipient,
              decision: decision.kind,
              reasons: decision.reasons.map((r) => r.code),
              title,
              vendor,
            },
      );
      if (approval) {
        events.push({ actor: 'agent', type: 'approval.requested', payload: { actionId: approval.actionId, approvalId: approval.approvalId, tool: chorePlan?.tool ?? 'email.send' } });
        emit(events[events.length - 1]!);
      }
    }
    if (opts.lane === 'dry-run' && isChore && !alreadySent) {
      const preview = await renderChorePreview();
      if (preview) {
        events.push({ actor: 'agent', type: 'letter.rendered', payload: { ...preview.letter, dryRun: true } });
        const audit = await writeEvents(runId, [
          ...events,
          { actor: 'agent', type: 'run.completed', payload: { dryRun: true, tool: chorePlan?.tool } },
        ]);
        await writeSteps(runId, [
          { name: 'ingest', ms: 0, detail: { bytes: source.length } },
          { name: 'extract', ms: 0, detail: { facts: extraction.facts.length } },
          { name: 'policy', ms: 0, detail: { kind: decision.kind, chore: decision.chore } },
          { name: 'gate', ms: 0, detail: { code: gate.code } },
          { name: 'render', ms: preview.ms, detail: { pages: preview.letter.pages } },
        ]);
        await closeRun(runId, 'completed');
        return outcome({ status: 'completed', letter: preview.letter, approval, auditOk: audit.ok, events: audit.events });
      }
    }
    const audit = await writeEvents(runId, events);
    await closeRun(runId, 'halted');
    return outcome({ status: 'halted', approval, auditOk: audit.ok, events: audit.events });
  }

  // Chore lanes: every tool is a sandbox instrument, so dispatch is a local,
  // deterministic receipt plus a PDF that records exactly what was approved.
  if (decision.chore && decision.chore !== 'renewal' && decision.action) {
    const plan = decision.action;
    const outDir = OUTBOX_DIR;
    mkdirSync(outDir, { recursive: true });
    const filename = choreFilename;
    const pdfPath = resolve(outDir, filename);
    const steps = [
      { name: 'ingest', ms: 0, detail: { bytes: source.length } },
      { name: 'extract', ms: 0, detail: { facts: extraction.facts.length } },
      { name: 'policy', ms: 0, detail: { kind: decision.kind, chore: decision.chore } },
      { name: 'gate', ms: 0, detail: { code: gate.code } },
    ];

    if (opts.lane === 'dry-run') {
      const preview = await renderChorePreview();
      if (!preview) {
        const audit = await writeEvents(runId, [...events, { actor: 'agent', type: 'action.refused', payload: { error: 'no preview available' } }]);
        await closeRun(runId, 'failed');
        return outcome({ status: 'failed', auditOk: audit.ok, events: audit.events, error: 'no preview available' });
      }
      events.push({ actor: 'agent', type: 'letter.rendered', payload: { ...preview.letter, dryRun: true } });
      const audit = await writeEvents(runId, [
        ...events,
        { actor: 'agent', type: 'run.completed', payload: { dryRun: true, tool: plan.tool } },
      ]);
      await writeSteps(runId, [...steps, { name: 'render', ms: preview.ms, detail: { pages: preview.letter.pages } }]);
      await closeRun(runId, 'completed');
      return outcome({ status: 'completed', letter: preview.letter, auditOk: audit.ok, events: audit.events });
    }

    const idem = decision.idempotencyKey ?? `idem_${runId}`;
    const actionId = newId('act');
    try {
      await db().execute({
        sql: `INSERT INTO actions (id, run_id, contract_id, tool, args_json, idempotency_key, status, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 'claimed', ?)`,
        args: [
          actionId,
          runId,
          opts.contractId,
          plan.tool,
          JSON.stringify({ plan, lane: opts.liveEmail ? 'live' : 'sandbox' }),
          idem,
          new Date().toISOString(),
        ],
      });
    } catch (err) {
      const audit = await writeEvents(runId, [...events, { actor: 'gateway', type: 'action.refused', payload: { error: (err as Error).message } }]);
      await closeRun(runId, 'failed');
      return outcome({ status: 'failed', auditOk: audit.ok, events: audit.events, error: 'could not claim the action' });
    }

    const t0 = Date.now();
    const receipt = executeSandbox(plan, opts.contractId, new Date().toISOString());
    const pdf = await renderChorePdf({
      contractId: opts.contractId,
      title,
      facts: extraction.facts,
      decision,
      plan,
      today: opts.today,
      sandbox: true,
      receipt,
    });
    writeFileSync(pdfPath, pdf.bytes);
    const letter = {
      pages: pdf.pages,
      bytes: pdf.bytes.length,
      sha256: createHash('sha256').update(pdf.bytes).digest('hex'),
      path: relative(ROOT, pdfPath).replace(/\\/g, '/'),
    };
    await db().execute({
      sql: `UPDATE actions SET status = 'sent', external_ref = ?, executed_at = ? WHERE id = ?`,
      args: [receipt.ref, receipt.at, actionId],
    }).catch(() => {});
    if (approvalRow) await markApprovalUsed(approvalRow.approvalId);

    events.push({ actor: 'agent', type: 'letter.rendered', payload: letter });
    events.push({
      actor: 'gateway',
      type: 'action.sent',
      payload: { tool: plan.tool, ref: receipt.ref, sandbox: true, note: receipt.note, idempotencyKey: idem },
    });
    const audit = await writeEvents(runId, [...events, { actor: 'agent', type: 'run.completed', payload: { tool: plan.tool, elapsedMs: Date.now() - started } }]);
    await writeSteps(runId, [...steps, { name: 'execute', ms: Date.now() - t0, detail: { tool: plan.tool, ref: receipt.ref } }]);
    await closeRun(runId, 'completed');
    return outcome({ status: 'completed', letter, receipt, auditOk: audit.ok, events: audit.events, actionId });
  }

  const t0 = Date.now();
  const pdf = await renderNoticePdf({
    contractId: opts.contractId,
    title,
    facts: extraction.facts,
    decision,
    today: opts.today,
    intendedTo: recipient,
    sandbox: !opts.liveEmail,
  });
  const renderMs = Date.now() - t0;

  const outDir = OUTBOX_DIR;
  mkdirSync(outDir, { recursive: true });
  const filename = `notice-${opts.contractId}-${decision.deadline?.renewalDate ?? 'term'}.pdf`;
  const pdfPath = resolve(outDir, filename);
  writeFileSync(pdfPath, pdf.bytes);
  const pdfSha = createHash('sha256').update(pdf.bytes).digest('hex');
  const letter = {
    pages: pdf.pages,
    bytes: pdf.bytes.length,
    sha256: pdfSha,
    path: relative(ROOT, pdfPath).replace(/\\/g, '/'),
  };

  events.push({ actor: 'agent', type: 'letter.rendered', payload: letter });
  emit(events[events.length - 1]!);

  const steps = [
    { name: 'ingest', ms: 0, detail: { bytes: source.length } },
    { name: 'extract', ms: 0, detail: { facts: extraction.facts.length } },
    { name: 'policy', ms: 0, detail: { kind: decision.kind } },
    { name: 'gate', ms: 0, detail: { code: gate.code } },
    { name: 'render', ms: renderMs, detail: { pages: pdf.pages } },
  ];

  if (opts.lane === 'dry-run') {
    const audit = await writeEvents(runId, [...events, { actor: 'agent', type: 'run.completed', payload: { dryRun: true } }]);
    await writeSteps(runId, steps);
    await closeRun(runId, 'completed');
    return outcome({ status: 'completed', letter, auditOk: audit.ok, events: audit.events });
  }

  const idem = decision.idempotencyKey ?? `idem_${runId}`;
  let actionId = newId('act');
  try {
    await db().execute({
      sql: `INSERT INTO actions (id, run_id, contract_id, tool, args_json, idempotency_key, status, created_at)
            VALUES (?, ?, ?, 'email.send', ?, ?, 'claimed', ?)`,
      args: [
        actionId,
        runId,
        opts.contractId,
        JSON.stringify({ intendedTo: recipient, subject: `Notice of non-renewal — ${vendor}`, filename, sha256: pdfSha, pages: pdf.pages, lane: opts.liveEmail ? 'live' : 'sandbox' }),
        idem,
        new Date().toISOString(),
      ],
    });
  } catch (err) {
    const audit = await writeEvents(runId, [...events, { actor: 'gateway', type: 'action.refused', payload: { error: (err as Error).message } }]);
    await closeRun(runId, 'failed');
    return outcome({ status: 'failed', letter, auditOk: audit.ok, events: audit.events, error: 'could not claim the action' });
  }

  const sendStarted = Date.now();
  let result: SendResult;
  try {
    result = await sendNotice({
      contractId: opts.contractId,
      intendedTo: recipient,
      subject: `Notice of non-renewal — ${vendor} (term ends ${decision.deadline?.renewalDate})`,
      text: [
        `Dear ${vendor},`,
        '',
        `Attached is written notice of non-renewal for "${title}" (contract ${opts.contractId}).`,
        `The current term ends ${decision.deadline?.renewalDate}; this notice is inside the required window.`,
        '',
        `Intended recipient: ${recipient}`,
        `Idempotency key: ${idem}`,
      ].join('\n'),
      pdf: pdf.bytes,
      filename,
      idempotencyKey: idem,
      live: opts.liveEmail,
    });
  } catch (err) {
    const msg = (err as Error).message;
    await db().execute({
      sql: `UPDATE actions SET status = 'failed' WHERE id = ?`,
      args: [actionId],
    }).catch(() => {});
    const audit = await writeEvents(runId, [...events, { actor: 'gateway', type: 'action.failed', payload: { tool: 'email.send', error: msg } }]);
    await writeSteps(runId, [...steps, { name: 'dispatch', ms: Date.now() - sendStarted, detail: { tool: 'email.send' } }]);
    await closeRun(runId, 'failed');
    return outcome({ status: 'failed', letter, auditOk: audit.ok, events: audit.events, error: msg });
  }

  await db().execute({
    sql: `UPDATE actions SET status = 'sent', external_ref = ?, executed_at = ? WHERE id = ?`,
    args: [result.messageId, new Date().toISOString(), actionId],
  }).catch(() => {});
  if (approvalRow) await markApprovalUsed(approvalRow.approvalId);

  events.push({
    actor: 'gateway',
    type: 'action.sent',
    payload: {
      tool: 'email.send',
      messageId: result.messageId,
      envelopeTo: result.envelopeTo,
      sandbox: result.sandbox,
      preview: result.previewUrl,
      idempotencyKey: idem,
    },
  });
  emit(events[events.length - 1]!);

  const audit = await writeEvents(runId, [...events, { actor: 'agent', type: 'run.completed', payload: { elapsedMs: Date.now() - started } }]);
  await writeSteps(runId, [...steps, { name: 'dispatch', ms: Date.now() - sendStarted, detail: { tool: 'email.send' } }]);
  await closeRun(runId, 'completed');

  return outcome({
    status: 'completed',
    letter,
    send: result,
    auditOk: audit.ok,
    events: audit.events,
    actionId,
  });
}
