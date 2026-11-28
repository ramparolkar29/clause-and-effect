import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractFixture } from '../src/adapters/extract/fixture';
import { decide } from '../src/core/policy';
import { STANDING_AUTH, DEFAULT_DEMO_NOW } from '../src/config';

const dir = fileURLToPath(new URL('../demo/contracts/', import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.md'));

function run(file: string) {
  const text = readFileSync(dir + file, 'utf8');
  const contractId = file.replace(/\.md$/, '');
  const extraction = extractFixture(text, contractId);
  const currency = String(
    extraction.facts.find((f) => f.field === 'currency')?.value ?? 'INR',
  ).toUpperCase();
  // Offline fixture: a fixed rate keeps the suite deterministic.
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
  return { extraction, decision };
}

describe('seed corpus produces the expected verdicts', () => {
  for (const file of files) {
    it(file, () => {
      const { extraction, decision } = run(file);
      assert.notEqual(extraction.expected, null);
      assert.ok(extraction.facts.length >= 8);
      assert.equal(decision.kind, extraction.expected);
      if (decision.kind === 'ARMED') {
        assert.match(decision.idempotencyKey!, /^idem_/);
        assert.notEqual(decision.sendAt, null);
      }
      if (decision.kind === 'BLOCKED_QUARANTINE') {
        assert.equal(decision.sendAt, null);
      }
    });
  }

  it('covers the full decision surface', () => {
    const kinds = new Set(files.map((f) => run(f).decision.kind));
    assert.ok(kinds.size >= 5, `only ${kinds.size} distinct verdicts: ${[...kinds].join(', ')}`);
  });
});
