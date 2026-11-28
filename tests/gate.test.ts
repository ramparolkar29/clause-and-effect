import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gateSend, type GateInput } from '../src/core/gate';
import type { Decision, DecisionKind } from '../src/core/types';

function decision(kind: DecisionKind, sendAt: string | null = '2026-11-18'): Decision {
  return {
    kind,
    reasons: [
      {
        code: kind === 'ARMED' ? 'OK' : 'MISSING_FACT',
        message: `${kind} reason`,
        fields: [],
      },
    ],
    deadline:
      kind === 'ARMED'
        ? {
            renewalDate: '2026-12-20',
            noticeDueDate: '2026-11-20',
            daysUntilDue: 3,
            status: 'WATCH',
            conflictingNoticeDays: [],
            computedFromFactIds: [],
          }
        : null,
    sendAt,
    idempotencyKey: 'idem_test',
  };
}

const base: GateInput = {
  decision: decision('ARMED'),
  today: '2026-11-18',
  killSwitch: false,
  alreadySent: false,
  approved: false,
  mode: 'sandbox',
  recipient: 'renewals@acmecloud.in',
  allowlist: ['renewals@acmecloud.in'],
};

describe('gateSend', () => {
  it('lets an armed, due decision through', () => {
    const r = gateSend(base);
    assert.equal(r.allowed, true);
    assert.equal(r.code, 'OK');
  });

  it('kill switch outranks everything', () => {
    const r = gateSend({ ...base, killSwitch: true });
    assert.equal(r.allowed, false);
    assert.equal(r.code, 'KILL_SWITCH');
  });

  it('refuses quarantined contracts', () => {
    const r = gateSend({ ...base, decision: decision('BLOCKED_QUARANTINE') });
    assert.equal(r.code, 'BLOCKED');
  });

  it('refuses decisions that need a human', () => {
    const r = gateSend({ ...base, decision: decision('AWAITING_APPROVAL') });
    assert.equal(r.code, 'APPROVAL_REQUIRED');
    const h = gateSend({ ...base, decision: decision('NEEDS_HUMAN') });
    assert.equal(h.code, 'NEEDS_HUMAN');
  });

  it('lets an approved proposal through even off-schedule', () => {
    const r = gateSend({
      ...base,
      decision: decision('AWAITING_APPROVAL', null),
      today: '2026-11-17',
      approved: true,
    });
    assert.equal(r.allowed, true);
  });

  it('still refuses an approved proposal when the kill switch is on', () => {
    const r = gateSend({ ...base, decision: decision('AWAITING_APPROVAL'), approved: true, killSwitch: true });
    assert.equal(r.code, 'KILL_SWITCH');
  });

  it('refuses a closed window and a NO_ACTION decision', () => {
    assert.equal(gateSend({ ...base, decision: decision('MISSED_WINDOW') }).code, 'WINDOW_CLOSED');
    assert.equal(gateSend({ ...base, decision: decision('NO_ACTION') }).code, 'NO_ACTION');
  });

  it('sends a contract term exactly once', () => {
    const r = gateSend({ ...base, alreadySent: true });
    assert.equal(r.allowed, false);
    assert.equal(r.code, 'ALREADY_SENT');
  });

  it('waits for the scheduled day', () => {
    const r = gateSend({ ...base, today: '2026-11-17' });
    assert.equal(r.allowed, false);
    assert.equal(r.code, 'NOT_DUE');
  });

  it('enforces the allowlist in live mode only', () => {
    const live = gateSend({ ...base, mode: 'live', recipient: 'attacker@evil.example', allowlist: ['renewals@acmecloud.in'] });
    assert.equal(live.code, 'RECIPIENT_NOT_ALLOWED');
    const sandbox = gateSend({ ...base, mode: 'sandbox', recipient: 'attacker@evil.example' });
    assert.equal(sandbox.allowed, true);
    const ok = gateSend({ ...base, mode: 'live' });
    assert.equal(ok.allowed, true);
  });
});
