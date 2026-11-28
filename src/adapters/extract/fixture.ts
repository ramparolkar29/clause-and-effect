import { scanForInjection } from '../injection';
import type { ContractFact, FactField, FactValue, QuarantineFlag } from '../../core/types';

interface MetaEntry {
  value: FactValue;
  page: number | null;
  quote: string;
  confidence: number;
}

type Meta = Record<string, MetaEntry | MetaEntry[] | string>;

const NUMERIC_FIELDS = new Set<FactField>([
  'term_months',
  'renewal_term_months',
  'notice_days',
  'annual_value_minor',
  'amount_minor',
  'current_price_minor',
  'basket_total_minor',
]);

export interface FixtureExtraction {
  facts: ContractFact[];
  quarantine: QuarantineFlag | null;
  expected: string | null;
}

const META_BLOCK = /```meta\s*\n([\s\S]*?)\n```/;

/**
 * v0 extractor: fixtures carry a ground-truth block next to the prose.
 * Day 2 replaces this with an LLM extractor behind the same interface, and the
 * ground-truth blocks become the accuracy eval set. Nothing else changes.
 */
export function extractFixture(text: string, contractId: string): FixtureExtraction {
  const block = META_BLOCK.exec(text);
  if (!block) throw new Error(`fixture missing meta block: ${contractId}`);

  let meta: Meta;
  try {
    meta = JSON.parse(block[1]!) as Meta;
  } catch (err) {
    throw new Error(`invalid meta JSON in ${contractId}: ${(err as Error).message}`);
  }

  const facts: ContractFact[] = [];
  for (const [field, raw] of Object.entries(meta)) {
    if (field.startsWith('_')) continue;
    const entries = Array.isArray(raw) ? raw : [raw as MetaEntry];
    entries.forEach((entry, index) => {
      if (typeof entry === 'string') return;
      const numeric = NUMERIC_FIELDS.has(field as FactField);
      const value: FactValue = numeric && entry.value !== null ? Number(entry.value) : entry.value;
      facts.push({
        id: `${contractId}_${field}_${index}`,
        contractId,
        field: field as FactField,
        value,
        page: entry.page,
        quote: entry.quote,
        confidence: entry.confidence,
        extractor: 'fixture-ground-truth',
      });
    });
  }

  return {
    facts,
    quarantine: scanForInjection(text),
    expected: typeof meta._expected === 'string' ? meta._expected : null,
  };
}
