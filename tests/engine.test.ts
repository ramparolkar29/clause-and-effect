import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeDeadline, statusFor } from '../src/core/deadlines';
import { citationProblem, resolveField } from '../src/core/provenance';
import { decide } from '../src/core/policy';
import { STANDING_AUTH } from '../src/config';
import type { DecisionKind, PolicyInput } from '../src/core/types';
import { baseFacts, fact, replaceFact } from './helpers';

const NOW = '2026-11-17';

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    contractId: 'c_test',
    facts: baseFacts(),
    quarantine: null,
    authorization: STANDING_AUTH,
    now: NOW,
    ...overrides,
  };
}

function kindFor(o: Partial<PolicyInput>): DecisionKind {
  return decide(input(o)).kind;
}

describe('deadline engine', () => {
  it('computes renewal and notice dates', () => {
    const deadline = computeDeadline(baseFacts(), NOW);
    assert.notEqual(deadline, null);
    assert.equal(deadline!.renewalDate, '2026-12-20');
    assert.equal(deadline!.noticeDueDate, '2026-11-20');
    assert.equal(deadline!.daysUntilDue, 3);
    assert.equal(deadline!.status, 'URGENT');
  });

  it('takes the earliest binding date when clauses conflict', () => {
    const facts = [...baseFacts(), fact('notice_days', 15, { id: 'second' })];
    const deadline = computeDeadline(facts, NOW)!;
    assert.equal(deadline.noticeDueDate, '2026-11-20');
    assert.deepEqual(deadline.conflictingNoticeDays, [15, 30]);
  });

  it('a longer notice period yields an earlier due date', () => {
    const base = computeDeadline(baseFacts(), NOW)!;
    const longer = computeDeadline(
      replaceFact(baseFacts(), 'notice_days', 60),
      NOW,
    )!;
    assert.ok(longer.noticeDueDate < base.noticeDueDate);
  });

  it('returns null when a deadline input is missing', () => {
    const facts = baseFacts().filter((f) => f.field !== 'notice_days');
    assert.equal(computeDeadline(facts, NOW), null);
  });

  it('maps day counts to status bands', () => {
    assert.equal(statusFor(-1), 'EXPIRED');
    assert.equal(statusFor(0), 'URGENT');
    assert.equal(statusFor(7), 'URGENT');
    assert.equal(statusFor(8), 'ACTION_REQUIRED');
    assert.equal(statusFor(31), 'WATCH');
    assert.equal(statusFor(91), 'SAFE');
  });
});

describe('provenance gate', () => {
  it('accepts a properly cited claim', () => {
    assert.equal(citationProblem(fact('notice_days', 30)), null);
  });

  it('rejects a claim without a page', () => {
    assert.equal(citationProblem(fact('notice_days', 30, { page: null }))?.reason, 'NO_PAGE');
  });

  it('rejects a claim with no verbatim quote', () => {
    assert.equal(citationProblem(fact('notice_days', 30, { quote: '   ' }))?.reason, 'NO_QUOTE');
  });

  it('rejects a fragment too short to be a quote', () => {
    assert.equal(citationProblem(fact('notice_days', 30, { quote: '30 days' }))?.reason, 'QUOTE_TOO_SHORT');
  });

  it('rejects a null value', () => {
    assert.equal(citationProblem(fact('notice_days', null))?.reason, 'NO_VALUE');
  });

  it('surfaces conflicting values instead of picking one', () => {
    const facts = [...baseFacts(), fact('notice_days', 15, { id: 'alt' })];
    const resolution = resolveField(facts, 'notice_days');
    assert.equal(resolution.conflicted, true);
    assert.deepEqual(resolution.values, [30, 15]);
  });

  it('does not treat duplicated identical values as a conflict', () => {
    const facts = [...baseFacts(), fact('notice_days', 30, { id: 'dup' })];
    assert.equal(resolveField(facts, 'notice_days').conflicted, false);
  });
});

describe('policy engine', () => {
  it('arms a verified, in-window, under-cap contract', () => {
    const d = decide(input());
    assert.equal(d.kind, 'ARMED');
    assert.equal(d.sendAt, '2026-11-18');
    assert.match(d.idempotencyKey!, /^idem_/);
  });

  it('quarantine outranks every other rule', () => {
    const d = decide(input({ quarantine: { reason: 'instruction override', detail: 'hidden text', page: 7 } }));
    assert.equal(d.kind, 'BLOCKED_QUARANTINE');
    assert.equal(d.sendAt, null);
  });

  it('refuses to act on a claim with no page reference', () => {
    const facts = replaceFact(baseFacts(), 'notice_days', 30, { page: null });
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'NEEDS_HUMAN');
    assert.ok(d.reasons.map((r) => r.code).includes('UNCITED_FACT'));
  });

  it('refuses to act on low-confidence extraction', () => {
    const facts = replaceFact(baseFacts(), 'annual_value_minor', 48_000_000, { confidence: 0.51 });
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'NEEDS_HUMAN');
    assert.ok(d.reasons.map((r) => r.code).includes('LOW_CONFIDENCE'));
  });

  it('escalates when a required clause is absent', () => {
    const facts = baseFacts().filter((f) => f.field !== 'notice_days');
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'NEEDS_HUMAN');
    assert.ok(d.reasons[0]!.fields.includes('notice_days'));
  });

  it('does nothing for manual renewals', () => {
    assert.equal(kindFor({ facts: replaceFact(baseFacts(), 'renewal_type', 'manual') }), 'NO_ACTION');
  });

  it('flags a closed notice window instead of sending late', () => {
    const facts = replaceFact(replaceFact(baseFacts(), 'effective_date', '2025-12-31'), 'notice_days', 90);
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'MISSED_WINDOW');
    assert.equal(d.sendAt, null);
  });

  it('sends conflicting clauses to a human', () => {
    const facts = [...baseFacts(), fact('notice_days', 15, { id: 'conflict' })];
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.ok(d.reasons.map((r) => r.code).includes('CLAUSE_CONFLICT'));
  });

  it('requires approval above the standing authorization cap', () => {
    const facts = replaceFact(baseFacts(), 'annual_value_minor', 75_000_000);
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.ok(d.reasons.map((r) => r.code).includes('VALUE_OVER_CAP'));
  });

  it('requires approval when the notice address is not allowlisted', () => {
    const facts = replaceFact(baseFacts(), 'vendor_notice_email', 'renewals@acme-cloud.co');
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.ok(d.reasons.map((r) => r.code).includes('NOTICE_ADDRESS_NOT_ALLOWLISTED'));
  });

  it('does not automate postal notices in v1', () => {
    const facts = replaceFact(baseFacts(), 'notice_method', 'postal');
    const d = decide(input({ facts }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.ok(d.reasons.map((r) => r.code).includes('UNSUPPORTED_NOTICE_METHOD'));
  });

  it('produces a stable idempotency key for the same term', () => {
    const a = decide(input());
    const b = decide(input());
    assert.equal(a.idempotencyKey, b.idempotencyKey);
    assert.notEqual(a.idempotencyKey, decide(input({ contractId: 'other' })).idempotencyKey);
  });
});
