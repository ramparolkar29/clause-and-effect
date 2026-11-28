import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPdfDocument } from '../src/adapters/pdf-read';
import { extractPages } from '../src/adapters/extract/rules';
import { extractFixture } from '../src/adapters/extract/fixture';
import { fxForFacts } from '../src/adapters/fx';
import { decide } from '../src/core/policy';
import { DEFAULT_DEMO_NOW, STANDING_AUTH } from '../src/config';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const dir = resolve(ROOT, 'demo/pdfs');
const verbose = process.argv.includes('--facts');

for (const file of readdirSync(dir).filter((f) => f.endsWith('.pdf')).sort()) {
  const id = file.replace(/\.pdf$/, '');
  const pdf = await readPdfDocument(readFileSync(resolve(dir, file)));
  const extraction = extractPages(id, pdf.pages, pdf.title);
  const fx = await fxForFacts(extraction.facts);
  const decision = decide({
    contractId: id,
    facts: extraction.facts,
    quarantine: extraction.quarantine,
    authorization: STANDING_AUTH,
    now: DEFAULT_DEMO_NOW,
    fx,
  });
  const expected = extractFixture(
    readFileSync(resolve(ROOT, 'demo/contracts', `${id}.md`), 'utf8'),
    id,
  ).expected;
  const ok = decision.kind === expected ? 'ok' : 'MISMATCH';
  console.log(
    `${id.padEnd(22)} ${String(expected).padEnd(20)} ${decision.kind.padEnd(20)} ${ok.padEnd(9)} ` +
      `${String(extraction.facts.length).padStart(2)} facts  ${extraction.quarantine ? `quarantine:${extraction.quarantine.reason} p${extraction.quarantine.page}` : ''}`,
  );
  if (verbose) {
    for (const f of extraction.facts) {
      console.log(
        `    ${f.field.padEnd(20)} ${JSON.stringify(f.value).slice(0, 32).padEnd(34)} p${f.page}  ${f.quote.slice(0, 90)}`,
      );
    }
  }
}
