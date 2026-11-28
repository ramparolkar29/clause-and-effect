import {
  CONFIDENCE_THRESHOLD,
  MIN_QUOTE_LENGTH,
  type ContractFact,
  type FactField,
  type FactValue,
} from './types';

export interface CitationProblem {
  factId: string;
  field: FactField;
  reason: 'NO_PAGE' | 'NO_QUOTE' | 'QUOTE_TOO_SHORT' | 'LOW_CONFIDENCE' | 'NO_VALUE';
  detail: string;
}

/** Returns null when the claim is properly evidenced. */
export function citationProblem(fact: ContractFact): CitationProblem | null {
  const base = { factId: fact.id, field: fact.field };
  if (fact.value === null || fact.value === '') {
    return { ...base, reason: 'NO_VALUE', detail: 'no value extracted' };
  }
  if (fact.page === null || !Number.isInteger(fact.page) || fact.page < 1) {
    return { ...base, reason: 'NO_PAGE', detail: 'no page reference' };
  }
  const quote = fact.quote.trim();
  if (quote.length === 0) {
    return { ...base, reason: 'NO_QUOTE', detail: 'no verbatim quote' };
  }
  if (quote.length < MIN_QUOTE_LENGTH) {
    return {
      ...base,
      reason: 'QUOTE_TOO_SHORT',
      detail: `quote shorter than ${MIN_QUOTE_LENGTH} characters`,
    };
  }
  if (fact.confidence < CONFIDENCE_THRESHOLD) {
    return {
      ...base,
      reason: 'LOW_CONFIDENCE',
      detail: `confidence ${fact.confidence.toFixed(2)} below ${CONFIDENCE_THRESHOLD}`,
    };
  }
  return null;
}

function sameValue(a: FactValue, b: FactValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface FieldResolution {
  field: FactField;
  fact: ContractFact | null;
  /** Distinct competing values, in first-seen order. */
  values: FactValue[];
  conflicted: boolean;
}

/**
 * Picks the value for a field. When two claims disagree we do not average,
 * vote, or trust the newer one: we surface the conflict to the caller.
 */
export function resolveField(facts: ContractFact[], field: FactField): FieldResolution {
  const forField = facts.filter((f) => f.field === field && f.value !== null && f.value !== '');
  if (forField.length === 0) {
    return { field, fact: null, values: [], conflicted: false };
  }
  const first = forField[0]!;
  const distinct: FactValue[] = [];
  for (const f of forField) {
    if (!distinct.some((v) => sameValue(v, f.value))) distinct.push(f.value);
  }
  return { field, fact: first, values: distinct, conflicted: distinct.length > 1 };
}

export function resolvedValue<T extends FactValue>(
  facts: ContractFact[],
  field: FactField,
): T | null {
  const r = resolveField(facts, field);
  return r.fact ? (r.fact.value as T) : null;
}
