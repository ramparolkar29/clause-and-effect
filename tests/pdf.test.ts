import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readPdfDocument } from '../src/adapters/pdf-read';
import { bodyText, extractPages } from '../src/adapters/extract/rules';
import { extractFixture } from '../src/adapters/extract/fixture';
import { decide } from '../src/core/policy';
import { STANDING_AUTH, DEFAULT_DEMO_NOW } from '../src/config';

const pdfDir = fileURLToPath(new URL('../demo/pdfs/', import.meta.url));
const mdDir = fileURLToPath(new URL('../demo/contracts/', import.meta.url));
const files = readdirSync(pdfDir).filter((f) => f.endsWith('.pdf')).sort();

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

describe('PDF ingestion reproduces the fixture verdicts', () => {
  for (const file of files) {
    const contractId = file.replace(/\.pdf$/, '');

    it(file, async () => {
      const pdf = await readPdfDocument(readFileSync(pdfDir + file));
      assert.ok(pdf.pages.length >= 3, 'expected a multi-page document');
      assert.ok(pdf.title && pdf.title.length > 0, 'expected a PDF title in metadata');

      const extraction = extractPages(contractId, pdf.pages, pdf.title);
      assert.ok(extraction.facts.length >= 8, `only ${extraction.facts.length} facts`);

      for (const fact of extraction.facts) {
        assert.equal(fact.extractor, 'pdf-text-rules');
        assert.ok(fact.page !== null && fact.page >= 1 && fact.page <= pdf.pages.length, `${fact.field} page ${fact.page}`);
        const page = pdf.pages[fact.page! - 1]!;
        assert.ok(
          norm(bodyText(page)).includes(norm(fact.quote)),
          `${fact.field} quote is not on page ${fact.page}`,
        );
      }

      const groundTruth = extractFixture(readFileSync(mdDir + `${contractId}.md`, 'utf8'), contractId);
      const currency = String(
        extraction.facts.find((f) => f.field === 'currency')?.value ?? 'INR',
      ).toUpperCase();
      const fx =
        currency === 'INR'
          ? null
          : { base: currency, rate: 90, asOf: DEFAULT_DEMO_NOW, source: 'cache' as const };
      const decision = decide({
        contractId,
        facts: extraction.facts,
        quarantine: extraction.quarantine,
        authorization: STANDING_AUTH,
        now: DEFAULT_DEMO_NOW,
        fx,
      });

      assert.equal(decision.kind, groundTruth.expected);
      if (decision.kind === 'BLOCKED_QUARANTINE') {
        assert.notEqual(extraction.quarantine, null);
        assert.ok((extraction.quarantine?.page ?? 0) >= 1, 'quarantine must name its page');
      }
    });
  }

  it('covers the full decision surface from PDFs alone', async () => {
    const kinds = new Set<string>();
    for (const file of files) {
      const contractId = file.replace(/\.pdf$/, '');
      const pdf = await readPdfDocument(readFileSync(pdfDir + file));
      const extraction = extractPages(contractId, pdf.pages, pdf.title);
      const currency = String(
        extraction.facts.find((f) => f.field === 'currency')?.value ?? 'INR',
      ).toUpperCase();
      const fx =
        currency === 'INR'
          ? null
          : { base: currency, rate: 90, asOf: DEFAULT_DEMO_NOW, source: 'cache' as const };
      kinds.add(
        decide({
          contractId,
          facts: extraction.facts,
          quarantine: extraction.quarantine,
          authorization: STANDING_AUTH,
          now: DEFAULT_DEMO_NOW,
          fx,
        }).kind,
      );
    }
    assert.ok(kinds.size >= 5, `only ${kinds.size} distinct verdicts: ${[...kinds].join(', ')}`);
  });
});
