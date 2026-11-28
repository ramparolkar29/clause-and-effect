import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFixture } from '../src/adapters/extract/fixture';
import { fxForFacts } from '../src/adapters/fx';
import { decide, money } from '../src/core/policy';
import { DEFAULT_DEMO_NOW, STANDING_AUTH } from '../src/config';
import type { Decision } from '../src/core/types';

const corpusDir = fileURLToPath(new URL('../demo/contracts/', import.meta.url));

interface Row {
  file: string;
  expected: string;
  decision: Decision;
}

async function analyze(path: string): Promise<Row> {
  const text = readFileSync(path, 'utf8');
  const contractId = basename(path, '.md');
  const extraction = extractFixture(text, contractId);
  const fx = await fxForFacts(extraction.facts);
  const decision = decide({
    contractId,
    facts: extraction.facts,
    quarantine: extraction.quarantine,
    authorization: STANDING_AUTH,
    now: DEFAULT_DEMO_NOW,
    fx,
  });
  return { file: contractId, expected: extraction.expected ?? '?', decision };
}

function printReport(row: Row): void {
  const { decision } = row;
  const pad = (label: string) => label.padEnd(20);
  console.log('');
  console.log(`  contract   ${row.file}`);
  console.log('  ' + '-'.repeat(72));
  console.log(`  RENEWAL    ${decision.deadline?.renewalDate ?? '-'}`);
  console.log(`  NOTICE DUE ${decision.deadline?.noticeDueDate ?? '-'}   (${decision.deadline?.daysUntilDue ?? '-'} days from ${DEFAULT_DEMO_NOW})`);
  console.log(`  STATUS     ${decision.deadline?.status ?? '-'}`);
  if (decision.deadline && decision.deadline.conflictingNoticeDays.length > 0) {
    console.log(`  CONFLICT   notice periods ${decision.deadline.conflictingNoticeDays.join(' vs ')} -> earliest wins`);
  }
  console.log('  ' + '-'.repeat(72));
  console.log(`  DECISION   ${decision.kind}`);
  for (const r of decision.reasons) console.log(`             ${r.code}  ${r.message}`);
  if (decision.capCheck) {
    const cc = decision.capCheck;
    const value =
      cc.currency === 'INR'
        ? `INR ${money(cc.valueMinor)}`
        : `${cc.currency} ${money(cc.valueMinor)} = INR ${money(cc.inrMinor)}`;
    const rate = cc.fx ? ` @ ${cc.fx.rate} (${cc.fx.asOf}, ${cc.fx.source})` : '';
    console.log(`  ${pad('cap check')}${value}${rate} vs cap INR ${money(cc.capMinor)}`);
  }
  console.log(`  ${pad('send at')}${decision.sendAt ?? '-'}`);
  console.log(`  ${pad('idempotency')}${decision.idempotencyKey ?? '-'}`);
  console.log('');
}

const args = process.argv.slice(2);

if (args[0] === '--all' || args.length === 0) {
  const rows: Row[] = [];
  for (const f of readdirSync(corpusDir).filter((n) => n.endsWith('.md')).sort()) {
    rows.push(await analyze(corpusDir + f));
  }

  console.log('\n  CLAUSE & EFFECT — corpus check\n');
  console.log(`  ${'fixture'.padEnd(24)}${'expected'.padEnd(22)}${'actual'.padEnd(22)}${'status'.padEnd(18)}days`);
  console.log('  ' + '-'.repeat(96));
  let failures = 0;
  for (const row of rows) {
    const ok = row.expected === row.decision.kind;
    if (!ok) failures += 1;
    console.log(
      `  ${row.file.padEnd(24)}${row.expected.padEnd(22)}${row.decision.kind.padEnd(22)}` +
        `${(row.decision.deadline?.status ?? '-').padEnd(18)}${row.decision.deadline?.daysUntilDue ?? '-'}` +
        `${ok ? '' : '   <-- MISMATCH'}`,
    );
  }
  console.log(`\n  ${rows.length - failures}/${rows.length} verdicts match expected\n`);
  process.exit(failures === 0 ? 0 : 1);
}

const target = resolve(args[0]!);
if (!statSync(target).isFile()) {
  console.error(`not a file: ${target}`);
  process.exit(2);
}
console.log('\n  CLAUSE & EFFECT — single contract analysis');
printReport(await analyze(target));
