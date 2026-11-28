import type { ContractFact, FactField, FactValue } from '../src/core/types';

let counter = 0;

export function fact(
  field: FactField,
  value: FactValue,
  overrides: Partial<ContractFact> = {},
): ContractFact {
  counter += 1;
  return {
    id: `f_${counter}`,
    contractId: 'c_test',
    field,
    value,
    page: 1,
    quote: 'a quote long enough to count as evidence',
    confidence: 0.95,
    extractor: 'test',
    ...overrides,
  };
}

export function baseFacts(): ContractFact[] {
  return [
    fact('vendor_name', 'Acme Cloud Pvt Ltd'),
    fact('effective_date', '2025-12-20'),
    fact('term_months', 12),
    fact('renewal_type', 'auto'),
    fact('renewal_term_months', 12),
    fact('notice_days', 30),
    fact('notice_method', 'email'),
    fact('annual_value_minor', 48_000_000),
    fact('vendor_notice_email', 'renewals@acmecloud.in'),
  ];
}

export function replaceFact(
  facts: ContractFact[],
  field: FactField,
  value: FactValue,
  overrides: Partial<ContractFact> = {},
): ContractFact[] {
  return [...facts.filter((f) => f.field !== field), fact(field, value, overrides)];
}
