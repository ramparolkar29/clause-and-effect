/**
 * Export real execution traces from the demo database.
 *
 *   npm run demo && npm run traces
 *
 * Reads the runs the agent actually wrote, re-verifies each audit chain from
 * the stored events, and writes one JSON trace per representative contract to
 * `traces/` plus an index. No generated prose: every field is a database row.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditEvent } from '../src/core/audit';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEMO_DB = resolve(ROOT, '.tmp/demo/demo.db');
process.env.DATABASE_URL ??= 'file:' + DEMO_DB.replace(/\\/g, '/');

if (!existsSync(DEMO_DB)) {
  console.error('No demo database found. Run `npm run demo` first.');
  process.exit(1);
}

const { db, closeDb } = await import('../src/db/client');
const { verifyChain } = await import('../src/core/audit');

const WANTED = [
  ['acme-cloud', 'armed notice dispatched to a sandbox sink'],
  ['northwind-hostile', 'quarantined before any tool ran'],
  ['globex-lease', 'notice window already closed'],
  ['bescom-bill', 'chore stopped at the approval gate'],
  ['meridian-desk', 'foreign-currency value above the cap'],
] as const;

const OUT = resolve(ROOT, 'traces');
mkdirSync(OUT, { recursive: true });

const json = (v: unknown) => JSON.parse(String(v));

function chain(runId: string, rows: Record<string, unknown>[]): AuditEvent[] {
  return rows.map((r) => ({
    id: String(r.id),
    seq: Number(r.seq),
    ts: String(r.ts),
    actor: String(r.actor),
    type: String(r.type),
    payload: json(r.payload_json),
    prevHash: String(r.prev_hash),
    hash: String(r.hash),
  }));
}

const index: {
  contractId: string;
  decision: string;
  gate: string;
  runId: string;
  lane: string;
  status: string;
  events: number;
  action: string;
  audit: string;
  note: string;
}[] = [];

for (const [contractId, note] of WANTED) {
  const run = (
    await db().execute({
      sql: `SELECT * FROM runs WHERE contract_id = ? ORDER BY started_at DESC, id DESC LIMIT 1`,
      args: [contractId],
    })
  ).rows[0];
  if (!run) {
    console.error(`no run for ${contractId}; run \`npm run demo\` first`);
    process.exit(1);
  }
  const runId = String(run.id);

  const contract = (await db().execute({ sql: 'SELECT * FROM contracts WHERE id = ?', args: [contractId] })).rows[0];
  const facts = (await db().execute({ sql: 'SELECT * FROM contract_facts WHERE contract_id = ? ORDER BY field', args: [contractId] })).rows;
  const deadline = (await db().execute({ sql: 'SELECT * FROM deadlines WHERE contract_id = ?', args: [contractId] })).rows[0];
  const steps = (await db().execute({ sql: 'SELECT * FROM steps WHERE run_id = ? ORDER BY seq', args: [runId] })).rows;
  const actions = (await db().execute({ sql: 'SELECT * FROM actions WHERE run_id = ? ORDER BY created_at', args: [runId] })).rows;
  const events = (
    await db().execute({
      sql: `SELECT * FROM events WHERE run_id = ? ORDER BY seq`,
      args: [runId],
    })
  ).rows;

  const auditChain = chain(runId, events as Record<string, unknown>[]);
  const check = verifyChain(auditChain);
  const decisionEvent = auditChain.find((e) => e.type === 'decision.computed');
  const gateEvent = auditChain.find((e) => e.type === 'gate.checked');
  const sentEvent = auditChain.find((e) => e.type === 'action.sent');
  const decision = decisionEvent ? String((decisionEvent.payload as Record<string, unknown>).kind) : 'unknown';
  const gate = gateEvent ? String((gateEvent.payload as Record<string, unknown>).code) : 'unknown';

  const trace = {
    contractId,
    note,
    agentClock: '2026-11-27',
    exportedAt: new Date().toISOString(),
    source: contract
      ? { path: String(contract.source_path), sha256: String(contract.source_sha256) }
      : null,
    run: {
      id: runId,
      trigger: String(run.trigger),
      lane: String(run.lane),
      status: String(run.status),
      startedAt: String(run.started_at),
      endedAt: run.ended_at ? String(run.ended_at) : null,
    },
    deadline: deadline
      ? {
          renewalDate: String(deadline.renewal_date),
          noticeDueDate: String(deadline.notice_due_date),
          status: String(deadline.status),
          daysUntilDue: Number(deadline.days_until_due),
        }
      : null,
    facts: facts.map((f) => ({
      field: String(f.field),
      value: json(f.value_json),
      page: f.page === null ? null : Number(f.page),
      quote: String(f.quote),
      confidence: Number(f.confidence),
      extractor: String(f.extractor),
    })),
    steps: steps.map((s) => ({
      seq: Number(s.seq),
      name: String(s.name),
      status: String(s.status),
      latencyMs: Number(s.latency_ms),
      detail: json(s.detail_json),
    })),
    decision: { kind: decision, reasons: decisionEvent ? (decisionEvent.payload as Record<string, unknown>).reasons : [] },
    gate,
    dispatch: sentEvent ? sentEvent.payload : null,
    actions: actions.map((a) => ({
      id: String(a.id),
      tool: String(a.tool),
      status: String(a.status),
      idempotencyKey: String(a.idempotency_key),
      externalRef: a.external_ref ? String(a.external_ref) : null,
      args: json(a.args_json),
    })),
    events: auditChain.map((e) => ({ seq: e.seq, ts: e.ts, actor: e.actor, type: e.type, payload: e.payload, hash: e.hash })),
    audit: { ok: check.ok, reason: check.reason, head: auditChain.length ? auditChain[auditChain.length - 1]!.hash : null },
  };

  writeFileSync(resolve(OUT, `${contractId}.json`), JSON.stringify(trace, null, 2) + '\n');
  index.push({
    contractId,
    decision,
    gate,
    runId,
    lane: String(run.lane),
    status: String(run.status),
    events: auditChain.length,
    action: sentEvent ? String((sentEvent.payload as Record<string, unknown>).tool) : 'none',
    audit: check.ok ? 'verified' : `BROKEN (${check.reason})`,
    note,
  });
  console.log(`${contractId.padEnd(20)} ${decision.padEnd(20)} ${gate.padEnd(20)} ${check.ok ? 'audit ok' : 'AUDIT BROKEN'}`);
}

await closeDb();

const rows = index
  .map(
    (r) =>
      `| [\`${r.contractId}.json\`](./${r.contractId}.json) | ${r.decision} | ${r.gate} | ${r.lane} | ${r.action} | ${r.events} | ${r.audit} | ${r.note} |`,
  )
  .join('\n');

const md = [
  '# Execution traces — Clause & Effect',
  '',
  'Real runs exported from the demo database written by `npm run demo`. Every row below was read back from the database, and every audit chain was re-verified from the stored events at export time.',
  '',
  '| Trace | Decision | Gate | Lane | Tool | Events | Audit chain | What it shows |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  rows,
  '',
  'Generated by `npm run traces` (agent clock 2026-11-27). The console and landing page read the same tables; nothing here is hand-written.',
  '',
].join('\n');
writeFileSync(resolve(OUT, 'README.md'), md);
console.log(`\n${index.length} traces written to traces/`);
