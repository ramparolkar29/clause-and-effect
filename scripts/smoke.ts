/**
 * Self-contained end-to-end smoke test.
 *
 * Boots its own server on a throwaway database (.runtime/smoke), then exercises
 * every route, every gate path and the full approval lifecycle. Set SMOKE_BASE
 * to test a server that is already running instead (it will be mutated).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXTERNAL = process.env.SMOKE_BASE;
const PORT = 8799;
const BASE = EXTERNAL ?? `http://localhost:${PORT}`;
const DB = 'file:./.runtime/smoke/app.db';

let pass = 0;
const failures: string[] = [];
let server: ChildProcess | null = null;

function ok(name: string, cond: unknown, detail?: unknown): void {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail).slice(0, 300)}`}`);
  }
}

async function get(path: string): Promise<{ status: number; body: any; text: string }> {
  const r = await fetch(BASE + path);
  const text = await r.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* html or pdf */
  }
  return { status: r.status, body, text };
}

async function post(path: string, payload: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await r.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: r.status, body };
}

function runNode(args: string[], env: NodeJS.ProcessEnv): void {
  const r = spawnSync(process.execPath, ['--import', 'tsx', ...args], { cwd: ROOT, env, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`${args.join(' ')} failed\n${r.stdout}\n${r.stderr}`);
  }
}

async function bootServer(): Promise<void> {
  const dir = resolve(ROOT, '.runtime/smoke');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  const env = { ...process.env, DATABASE_URL: DB, CE_OUTBOX: resolve(ROOT, '.runtime/smoke/outbox') };
  runNode(['scripts/init-db.ts'], env);
  runNode(['scripts/seed.ts'], env);

  server = spawn(process.execPath, ['--import', 'tsx', resolve(ROOT, 'src/server/app.ts')], {
    cwd: ROOT,
    env: { ...env, PORT: String(PORT), CE_AUTO_SWEEP: '0', CE_INBOX: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr?.on('data', (d) => process.stderr.write(d));

  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('smoke server did not come up');
}

function stopServer(): void {
  if (!server || EXTERNAL) return;
  if (process.platform === 'win32' && server.pid) {
    spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    server.kill('SIGKILL');
  }
  server = null;
}

async function main(): Promise<void> {
  console.log(`\n  smoke · ${BASE}${EXTERNAL ? '' : ' (throwaway db)'}\n  ${'-'.repeat(52)}`);
  if (!EXTERNAL) await bootServer();

  // static + health
  const health = await get('/api/health');
  ok('GET /api/health', health.status === 200 && health.body?.ok === true, health.body);

  const landing = await get('/');
  ok('GET / landing', landing.status === 200 && landing.text.includes('Clause') && landing.text.includes('/console.html'));

  const consolePage = await get('/console.html');
  ok('GET /console.html', consolePage.status === 200 && consolePage.text.includes('CLAUSE'));
  ok('GET /console (pretty route)', (await get('/console')).status === 200);
  ok('GET /no-such-page → 404', (await get('/no-such-page')).status === 404);

  // state + evidence
  const state = (await get('/api/state')).body;
  ok('GET /api/state', state?.contracts?.length === 12, state?.stats);
  ok('state carries cap + clock', typeof state?.cap === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(state?.clock ?? ''));

  const acme = (await get('/api/contracts/acme-cloud')).body;
  ok('GET /api/contracts/acme-cloud', acme?.facts?.length >= 10, acme?.facts?.length);
  ok('every fact cites a page', (acme?.facts ?? []).every((f: any) => typeof f.page === 'number' && f.page >= 1));
  ok('facts carry extractor label', (acme?.facts ?? []).every((f: any) => f.extractor === 'pdf-text-rules'));
  ok('no letter button before a letter exists', acme?.letterUrl === null);
  ok('unknown contract → 404', (await get('/api/contracts/does-not-exist')).status === 404);

  // clock
  ok('clock rejects bad format', (await post('/api/clock', { now: '18-11-2026' })).status === 400);
  const clock = await post('/api/clock', { now: '2026-11-27' });
  ok('clock accepts ISO date', clock.status === 200 && clock.body.clock === '2026-11-27');

  // kill switch
  await post('/api/kill', { on: true });
  const killed = await post('/api/contracts/acme-cloud/run', { lane: 'live' });
  ok('kill switch halts dispatch', killed.body?.gate?.code === 'KILL_SWITCH', killed.body?.gate);
  ok('state exposes kill switch', (await get('/api/state')).body?.killSwitch === true);
  await post('/api/kill', { on: false });

  // refusals
  ok('closed window refuses', (await post('/api/contracts/globex-lease/run', { lane: 'live' })).body?.gate?.code === 'WINDOW_CLOSED');
  ok('missing clause refuses', (await post('/api/contracts/lumen-missing-clause/run', { lane: 'live' })).body?.gate?.code === 'NEEDS_HUMAN');
  ok('quarantine refuses', (await post('/api/contracts/northwind-hostile/run', { lane: 'live' })).body?.gate?.code === 'BLOCKED');
  const qReason = (await get('/api/contracts/northwind-hostile')).body?.decision?.reasons?.[0]?.message ?? '';
  ok('quarantine names the page', /\(page \d+\)/.test(qReason), qReason);

  // dispatch the armed contract, then prove the letter and the single-use rule
  const acmeRun = await post('/api/contracts/acme-cloud/run', { lane: 'live' });
  ok('armed contract dispatches', acmeRun.body?.status === 'completed' && Boolean(acmeRun.body?.send), acmeRun.body?.gate);
  ok('sandbox message has preview', typeof acmeRun.body?.send?.previewUrl === 'string');
  ok('letter rendered with pages', acmeRun.body?.letter?.pages >= 1, acmeRun.body?.letter);

  const acmeAfter = (await get('/api/contracts/acme-cloud')).body;
  ok('letter appears after dispatch', typeof acmeAfter?.letterUrl === 'string');
  const letterRes = await fetch(BASE + acmeAfter.letterUrl);
  const bytes = new Uint8Array(await letterRes.arrayBuffer());
  ok('letter PDF served', letterRes.status === 200 && String.fromCharCode(...bytes.slice(0, 4)) === '%PDF');
  ok('contract events replay', ((await get('/api/contracts/acme-cloud/events')).body?.events ?? []).length > 0);

  const resent = await post('/api/contracts/acme-cloud/run', { lane: 'live' });
  ok('same term cannot be noticed twice', resent.body?.gate?.code === 'ALREADY_SENT', resent.body?.gate);

  // approval lifecycle: over-cap → proposal → approve → dispatch → single use
  const proposal = await post('/api/contracts/initech-amc/run', { lane: 'dry-run' });
  const approvalId = proposal.body?.approval?.approvalId;
  ok('over-cap run opens approval', proposal.body?.gate?.code === 'APPROVAL_REQUIRED' && Boolean(approvalId), proposal.body?.gate);
  ok('live dispatch blocked before approval', (await post('/api/contracts/initech-amc/run', { lane: 'live' })).body?.gate?.code === 'APPROVAL_REQUIRED');

  const approved = await post(`/api/approvals/${approvalId}`, { decision: 'approve', by: 'smoke', note: 'cap signed off' });
  ok('approval recorded', approved.status === 200 && approved.body?.status === 'approved', approved.body);
  ok('contract unlocks after approval', (await get('/api/contracts/initech-amc')).body?.approved === true);

  const dispatched = await post('/api/contracts/initech-amc/run', { lane: 'live' });
  ok('approved dispatch completes', dispatched.body?.status === 'completed' && Boolean(dispatched.body?.send), dispatched.body?.gate);
  ok('approval is single-use', (await post(`/api/approvals/${approvalId}`, { decision: 'approve' })).status === 409);
  ok(
    'no fresh approval for a noticed term',
    (await post('/api/contracts/initech-amc/run', { lane: 'dry-run' })).body?.approval === null,
  );

  // rejection lifecycle
  const meridian = await post('/api/contracts/meridian-desk/run', { lane: 'dry-run' });
  const rejectId = meridian.body?.approval?.approvalId;
  const rejected = await post(`/api/approvals/${rejectId}`, { decision: 'reject', by: 'smoke', note: 'vendor call pending' });
  ok('rejection recorded', rejected.status === 200 && rejected.body?.status === 'rejected', rejected.body);
  ok('rejected proposal stays blocked', (await post('/api/contracts/meridian-desk/run', { lane: 'live' })).body?.gate?.code === 'APPROVAL_REQUIRED');
  ok('approval ledger lists decisions', ((await get('/api/approvals')).body?.approvals ?? []).some((x: any) => x.status === 'rejected'));

  // daily sweep: every contract through the real pipeline, nothing left the building
  const sweep = await post('/api/sweep', { lane: 'dry-run' });
  ok('sweep runs every contract', sweep.status === 200 && sweep.body?.ran === 7, sweep.body?.results);
  ok(
    'sweep returns a verdict per contract',
    (sweep.body?.results ?? []).every((r: any) => typeof r.kind === 'string' && Boolean(r.gate)),
    sweep.body?.results,
  );
  ok('dry sweep sends nothing', sweep.body?.sent === 0 && sweep.body?.failed === 0, sweep.body);

  // integrity
  const audit = (await get('/api/audit/verify')).body;
  ok('audit chain intact', audit?.ok === true && audit?.runsChecked > 0, audit);

  const ac = new AbortController();
  const stream = await fetch(BASE + '/api/stream', { signal: ac.signal });
  const chunk = await stream.body?.getReader().read();
  ac.abort();
  ok('SSE stream opens', new TextDecoder().decode(chunk?.value ?? new Uint8Array()).includes('stream.open'));

  console.log(`  ${'-'.repeat(52)}`);
  console.log(`  ${pass} passed · ${failures.length} failed\n`);
  if (failures.length) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    stopServer();
    if (!EXTERNAL) rmSync(resolve(ROOT, '.runtime/smoke'), { recursive: true, force: true });
  });
