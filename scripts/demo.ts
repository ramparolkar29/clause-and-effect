/**
 * Judge path: one complete unattended run, offline, from a clean database.
 *
 *   npm run demo
 *
 * Seeds the twelve-contract corpus into a scratch database, sweeps every
 * contract in dry-run, then lets the agent run acme-cloud end to end: read the
 * PDF, extract facts, compute the deadline, render the notice, dispatch it to a
 * local sandbox sink and verify the audit chain. No network, no real vendor.
 */
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditEvent } from '../src/core/audit';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEMO = resolve(ROOT, '.tmp/demo');
const CLOCK = '2026-11-27';

rmSync(DEMO, { recursive: true, force: true });
mkdirSync(resolve(DEMO, 'outbox'), { recursive: true });
process.env.DATABASE_URL = 'file:' + resolve(DEMO, 'demo.db').replace(/\\/g, '/');
process.env.CE_OUTBOX = resolve(DEMO, 'outbox').replace(/\\/g, '/');
process.env.CE_MAIL = 'json';
process.env.CE_KILL = '0';
process.env.DEMO_NOW = CLOCK;

// A recorded ECB rate keeps the USD contract's cap check deterministic offline.
mkdirSync(resolve(ROOT, '.runtime/cache'), { recursive: true });
writeFileSync(
  resolve(ROOT, '.runtime/cache/fx-USD-INR.json'),
  JSON.stringify({ rate: 87.5, asOf: '2026-11-26', fetchedAt: Date.now() }),
);

const line = (s = '') => console.log(s);
const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s.padEnd(n));

console.log('');
line('Clause & Effect — unattended demo');
line(`clock ${CLOCK} · kill switch off · mail sink local (CE_MAIL=json) · no network`);
line('');

line('[1/3] seed');
await import('./init-db');
await import('./seed');
const { runContract } = await import('../src/agent/run');
const { closeDb, db } = await import('../src/db/client');

const ids = readdirSync(resolve(ROOT, 'demo/contracts'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.replace(/\.md$/, ''))
  .sort();

line('');
line('[2/3] sweep — every contract, dry run, nothing dispatched');
line(`${pad('CONTRACT', 24)}${pad('DECISION', 20)}${pad('TERM ENDS', 13)}${pad('NOTICE DUE', 13)}DAYS`);
const counts = new Map<string, number>();
for (const id of ids) {
  const outcome = await runContract({ contractId: id, today: CLOCK, lane: 'dry-run', liveEmail: false, actor: 'demo-sweep' });
  const d = outcome.decision.deadline;
  counts.set(outcome.decision.kind, (counts.get(outcome.decision.kind) ?? 0) + 1);
  line(
    `${pad(id, 24)}${pad(outcome.decision.kind, 20)}${pad(d?.renewalDate ?? '—', 13)}${pad(d?.noticeDueDate ?? '—', 13)}${d ? String(d.daysUntilDue) : '—'}`,
  );
}
line(counts.size ? [...counts.entries()].map(([k, n]) => `${k.toLowerCase().replace(/_/g, ' ')} ${n}`).join(' · ') : '—');
// Dry runs render chore previews without dispatching; keep them out of the
// dispatch outbox so the artefacts read unambiguously.
const previewDir = resolve(DEMO, 'outbox/dry-run-previews');
mkdirSync(previewDir, { recursive: true });
for (const f of readdirSync(resolve(DEMO, 'outbox'))) {
  if (f.startsWith('chore-')) renameSync(resolve(DEMO, 'outbox', f), resolve(previewDir, f));
}
line(`dry-run previews: ${readdirSync(previewDir).length} chore letter(s) in .tmp/demo/outbox/dry-run-previews/`);

line('');
line('[3/3] acme-cloud — one complete run, live lane, sandbox transport');
const run = await runContract({ contractId: 'acme-cloud', today: CLOCK, lane: 'live', liveEmail: false, actor: 'demo' });

const detail = (e: { type: string; payload: unknown }): string => {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  if (e.type === 'agent.started') return `lane ${String(p.lane)} · clock ${String(p.clock)} · actor ${String(p.actor)}`;
  if (e.type === 'contract.ingested') return `${String(p.path)} (sha256 ${String(p.sha256)})`;
  if (e.type === 'facts.extracted') return `${String(p.count)} facts`;
  if (e.type === 'decision.computed') return `${String(p.kind)} — ${(p.reasons as string[]).join(', ')}`;
  if (e.type === 'gate.checked') return `${String(p.code)} (allowed=${String(p.allowed)})`;
  if (e.type === 'approval.requested') return `${String(p.tool)} → approval ${String(p.approvalId)}`;
  if (e.type === 'letter.rendered') return `${String(p.path)} (${String(p.pages)} page(s), ${String(p.bytes)} bytes)`;
  if (e.type === 'action.sent') return `${String(p.tool)} → ${String(p.envelopeTo)} (sandbox=${String(p.sandbox)})`;
  if (e.type === 'run.completed') return 'run closed';
  return '';
};
for (const e of run.events) {
  const d = detail(e);
  line(`  ${pad(e.type, 22)}${d}`);
}
line(`  decision               ${run.decision.reasons.map((r) => r.message).join('; ')}`);
line(`  send at                ${run.decision.sendAt}`);
line(`  letter sha256          ${run.letter?.sha256 ?? '—'}`);
line(`  message id             ${run.send?.messageId ?? '—'}`);
line(`  audit chain            ${run.auditOk ? 'verified' : 'BROKEN'}`);

const { verifyChain } = await import('../src/core/audit');

const stored = (
  await db().execute({
    sql: `SELECT run_id, id, seq, ts, actor, type, payload_json, prev_hash, hash
          FROM events ORDER BY run_id, seq`,
  })
).rows;
const grouped = new Map<string, AuditEvent[]>();
for (const row of stored) {
  const runId = String(row.run_id);
  const list = grouped.get(runId) ?? [];
  list.push({
    id: String(row.id),
    seq: Number(row.seq),
    ts: String(row.ts),
    actor: String(row.actor),
    type: String(row.type),
    payload: JSON.parse(String(row.payload_json)),
    prevHash: String(row.prev_hash),
    hash: String(row.hash),
  });
  grouped.set(runId, list);
}
const badChains = [...grouped.entries()].filter(([, evs]) => !verifyChain(evs).ok).map(([id]) => id);
await closeDb();

const ok = Boolean(run.send && run.letter && run.auditOk && badChains.length === 0);
line('');
line(
  ok
    ? `Done. ${grouped.size} audit chains re-verified from the scratch database, ${ids.length} contracts read, 1 notice dispatched to a sandbox sink.`
    : `Demo failed: run incomplete or broken audit chain(s): ${badChains.join(', ') || 'n/a'}.`,
);
line(`Artefacts: .tmp/demo/demo.db · .tmp/demo/outbox/`);
line('');
process.exit(ok ? 0 : 1);
