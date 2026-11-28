import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../src/core/policy';
import { STANDING_AUTH } from '../src/config';
import type { ContractFact, FxQuote } from '../src/core/types';
import { baseFacts, replaceFact } from './helpers';

const NOW = '2026-11-17';

const usdFacts = (minor = 900_000): ContractFact[] =>
  replaceFact(replaceFact(baseFacts(), 'currency', 'USD'), 'annual_value_minor', minor);

const rate = (value: number): FxQuote => ({
  base: 'USD',
  rate: value,
  asOf: '2026-11-17',
  source: 'cache',
});

function run(facts: ContractFact[], fx: FxQuote | null) {
  return decide({
    contractId: 'c_test',
    facts,
    quarantine: null,
    authorization: STANDING_AUTH,
    now: NOW,
    fx,
  });
}

describe('cap check across currencies', () => {
  it('converts a foreign value before comparing it to the INR cap', () => {
    const d = run(usdFacts(), rate(93.48));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.equal(d.reasons[0]?.code, 'VALUE_OVER_CAP');
    assert.equal(d.capCheck?.inrMinor, Math.round(900_000 * 93.48));
    assert.equal(d.capCheck?.fx?.rate, 93.48);
    assert.match(d.reasons[0]!.message, /USD 9,000/);
    assert.match(d.reasons[0]!.message, /93\.48/);
  });

  it('arms the same USD value when the rate keeps it under the cap', () => {
    const d = run(usdFacts(), rate(50));
    assert.equal(d.kind, 'ARMED');
    assert.equal(d.capCheck?.inrMinor, 45_000_000);
  });

  it('never assumes a foreign value is under the cap without a rate', () => {
    const d = run(usdFacts(), null);
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.equal(d.reasons[0]?.code, 'CAP_CHECK_UNAVAILABLE');
    assert.equal(d.capCheck?.fx, null);
  });

  it('computes an INR cap check without any rate', () => {
    const d = run(baseFacts(), null);
    assert.equal(d.kind, 'ARMED');
    assert.equal(d.capCheck?.currency, 'INR');
    assert.equal(d.capCheck?.inrMinor, 48_000_000);
    assert.equal(d.capCheck?.capMinor, 50_000_000);
    assert.equal(d.capCheck?.fx, null);
  });
});
