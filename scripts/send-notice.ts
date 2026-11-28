import { runContract } from '../src/agent/run';
import { DEFAULT_DEMO_NOW } from '../src/config';
import { closeDb } from '../src/db/client';

const argv = process.argv.slice(2);
const positional = argv.filter((a) => !a.startsWith('--'));
const has = (name: string) => argv.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const contractId = positional[0] ?? 'acme-cloud';
const dryRun = has('dry-run');
const live = has('live');
const today = opt('now') ?? process.env.DEMO_NOW ?? DEFAULT_DEMO_NOW;

const bold = (s: string) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);
const dim = (s: string) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const amber = (s: string) => (process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s);
const green = (s: string) => (process.stdout.isTTY ? `\x1b[32m${s}\x1b[0m` : s);
const red = (s: string) => (process.stdout.isTTY ? `\x1b[31m${s}\x1b[0m` : s);

function line(label: string, value: string): void {
  console.log(`  ${label.padEnd(12)}${value}`);
}

async function main(): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    console.log(`\n  ${red('✕')} invalid --now date: ${today}\n`);
    process.exit(1);
  }

  const outcome = await runContract({
    contractId,
    today,
    lane: dryRun ? 'dry-run' : 'live',
    liveEmail: live,
    actor: 'cli',
  });

  const { decision, gate, letter, send, approval, error } = outcome;
  const vendor = String(decision.reasons[0]?.message ?? '');

  console.log('');
  console.log(`  ${bold('CLAUSE & EFFECT')} ${dim('· dispatch')}`);
  console.log('  ' + '-'.repeat(60));
  line('contract', contractId);
  line('clock', today);
  line('decision', decision.kind === 'ARMED' ? green(decision.kind) : amber(decision.kind));
  line('send at', decision.sendAt ?? '-');
  line('lane', live ? red('live') : 'sandbox');
  line('gate', gate.allowed ? green(`${gate.code} — ${gate.message}`) : red(`${gate.code} — ${gate.message}`));
  if (decision.kind !== 'ARMED' && vendor) line('policy', dim(vendor));
  console.log('  ' + '-'.repeat(60));

  if (letter) {
    line('letter', `${letter.pages} page(s) · ${letter.bytes} bytes`);
    line('saved', './' + letter.path);
    line('sha256', letter.sha256.slice(0, 32));
  }

  if (send) {
    console.log('');
    line('message-id', send.messageId);
    line('envelope', `${send.envelopeTo}${send.sandbox ? dim('  (sandbox sink)') : ''}`);
    line('intended', decision.kind === 'ARMED' ? 'see action args' : '-');
    if (send.previewUrl) line('preview', send.previewUrl);
  }

  if (error) {
    console.log(`\n  ${red('✕')} ${error}`);
  }
  if (approval) {
    console.log(`\n  ${amber('⌛')} proposal ${approval.actionId} is waiting for a human`);
    console.log(`  ${dim('approve it in the console, then dispatch again')}`);
  }

  console.log('  ' + '-'.repeat(60));
  console.log(
    `  ${outcome.status === 'completed' ? green('✓ ' + (dryRun ? 'dry run' : 'sent')) : red('✕ ' + outcome.status)}` +
      `  ${dim(`audit ${outcome.auditOk ? 'chain OK' : 'NOT verified'} · ${outcome.events.length} events · run ${outcome.runId}`)}`,
  );
  console.log('');

  await closeDb();
  process.exit(gate.allowed || approval ? 0 : gate.code === 'APPROVAL_REQUIRED' ? 4 : 3);
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => {});
  process.exit(1);
});
