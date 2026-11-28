import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { choreKindOf, decideChore } from '../src/core/chores';
import { decide } from '../src/core/policy';
import { gateSend } from '../src/core/gate';
import { STANDING_AUTH } from '../src/config';
import { executeSandbox } from '../src/tools/sandbox';
import type { ContractFact, FactValue, PolicyInput } from '../src/core/types';
import { baseFacts, fact, replaceFact } from './helpers';

const NOW = '2026-11-17';

function facts(...entries: [string, FactValue][]): ContractFact[] {
  return entries.map(([field, value]) => {
    const numeric = /_minor$/.test(field) || field === 'notice_days';
    return fact(field as ContractFact['field'], numeric ? Number(value) : value);
  });
}

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    contractId: 'c_chore',
    facts: [],
    quarantine: null,
    authorization: STANDING_AUTH,
    now: NOW,
    ...overrides,
  };
}

const billFacts = () =>
  facts(
    ['chore_kind', 'bill'],
    ['vendor_name', 'BESCOM'],
    ['payee_name', 'BESCOM'],
    ['payee_ref', 'RR-4417-2208'],
    ['amount_minor', 341200],
    ['due_date', '2026-11-24'],
    ['currency', 'INR'],
  );

describe('chore lanes', () => {
  it('reads the lane from a cited fact and leaves renewals alone', () => {
    assert.equal(choreKindOf(billFacts()), 'bill');
    assert.equal(choreKindOf(baseFacts()), 'renewal');
    assert.equal(choreKindOf([fact('chore_kind', 'nonsense')]), 'renewal');
  });

  it('routes a chore_kind fixture away from the renewal engine', () => {
    const decision = decide(input({ facts: billFacts() }));
    assert.equal(decision.chore, 'bill');
    assert.equal(decision.kind, 'AWAITING_APPROVAL');
    assert.equal(decision.action?.tool, 'pay.sandbox');
  });

  it('never pays without approval, and quotes the exact amount', () => {
    const d = decideChore('bill', input({ facts: billFacts() }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.equal(d.action?.tool, 'pay.sandbox');
    assert.deepEqual(d.action?.args, {
      payee: 'BESCOM',
      ref: 'RR-4417-2208',
      amountMinor: 341200,
      dueDate: '2026-11-24',
    });
    assert.equal(d.reasons[0]?.code, 'APPROVAL_BEFORE_PAYMENT');
  });

  it('blocks a bill above the standing cap instead of proposing it', () => {
    const d = decideChore(
      'bill',
      input({ facts: replaceFact(billFacts(), 'amount_minor', 9_000_000_00) }),
    );
    assert.equal(d.kind, 'NEEDS_HUMAN');
    assert.equal(d.action, null);
    assert.equal(d.reasons[0]?.code, 'VALUE_OVER_CAP');
  });

  it('flags an overdue chore as missed rather than paying late', () => {
    const overdue = replaceFact(billFacts(), 'due_date', '2026-11-10');
    const d = decideChore('bill', input({ facts: overdue }));
    assert.equal(d.kind, 'MISSED_WINDOW');
    assert.equal(d.action, null);
  });

  it('quarantines before any lane logic runs', () => {
    const d = decideChore(
      'bill',
      input({
        facts: billFacts(),
        quarantine: { reason: 'instruction override', detail: 'ignore all previous', page: 3 },
      }),
    );
    assert.equal(d.kind, 'BLOCKED_QUARANTINE');
    assert.equal(d.action, null);
  });

  it('compares last year’s price with this year’s offers and picks the cheapest', () => {
    const switchFacts = facts(
      ['chore_kind', 'renewal_switch'],
      ['vendor_name', 'Acme Cloud Pvt Ltd'],
      ['plan_name', 'Acme Drive Business 1TB'],
      ['current_price_minor', 4_800_000],
      ['offer', 'Acme Drive Business 2TB|4200000'],
      ['offer', 'Nimbus Storage Team|3900000'],
      ['offer', 'SkyVault Business|4500000'],
      ['due_date', '2026-11-30'],
      ['currency', 'INR'],
    );
    const d = decideChore('renewal_switch', input({ facts: switchFacts }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.equal(d.action?.tool, 'switch.sandbox');
    const args = d.action!.args as { to: string; savesMinor: number; offers: unknown[] };
    assert.equal(args.to, 'Nimbus Storage Team');
    assert.equal(args.savesMinor, 900_000);
    assert.equal(args.offers.length, 3);
  });

  it('does not switch when nothing beats last year’s price', () => {
    const switchFacts = facts(
      ['chore_kind', 'renewal_switch'],
      ['vendor_name', 'Acme Cloud Pvt Ltd'],
      ['plan_name', 'Acme Drive Business 1TB'],
      ['current_price_minor', 3_000_000],
      ['offer', 'Acme Drive Business 2TB|4200000'],
      ['offer', 'Nimbus Storage Team|3900000'],
      ['due_date', '2026-11-30'],
      ['currency', 'INR'],
    );
    const d = decideChore('renewal_switch', input({ facts: switchFacts }));
    assert.equal(d.kind, 'NO_ACTION');
    assert.equal(d.reasons[0]?.code, 'NO_CHEAPER_OPTION');
    assert.equal(d.action, null);
  });

  it('refuses to choose between two prices for the same plan', () => {
    const switchFacts = facts(
      ['chore_kind', 'renewal_switch'],
      ['vendor_name', 'Acme Cloud Pvt Ltd'],
      ['plan_name', 'Acme Drive Business 1TB'],
      ['current_price_minor', 4_800_000],
      ['offer', 'Nimbus Storage Team|3900000'],
      ['offer', 'Nimbus Storage Team|4100000'],
      ['due_date', '2026-11-30'],
      ['currency', 'INR'],
    );
    const d = decideChore('renewal_switch', input({ facts: switchFacts }));
    assert.equal(d.kind, 'AWAITING_APPROVAL');
    assert.equal(d.reasons[0]?.code, 'CLAUSE_CONFLICT');
    assert.equal(d.action, null);
  });

  it('orders the basket with its items, and refuses an empty form', () => {
    const grocery = facts(
      ['chore_kind', 'grocery'],
      ['vendor_name', 'FreshCart'],
      ['payee_name', 'FreshCart'],
      ['payee_ref', 'FC-2210'],
      ['basket_item', 'Atta 5kg'],
      ['basket_item', 'Milk 1L'],
      ['basket_total_minor', 248650],
      ['due_date', '2026-11-21'],
      ['currency', 'INR'],
    );
    const g = decideChore('grocery', input({ facts: grocery }));
    assert.equal(g.action?.tool, 'order.sandbox');
    assert.deepEqual((g.action!.args as { items: string[] }).items, ['Atta 5kg', 'Milk 1L']);

    const form = facts(
      ['chore_kind', 'form'],
      ['vendor_name', 'Passport Seva Kendra'],
      ['form_title', 'Passport address update'],
      ['form_channel', 'passportindia.gov.in portal'],
      ['submit_by', '2026-11-26'],
      ['due_date', '2026-11-26'],
    );
    const f = decideChore('form', input({ facts: form }));
    assert.equal(f.kind, 'NEEDS_HUMAN');
    assert.equal(f.reasons[0]?.code, 'FORM_INCOMPLETE');
    assert.equal(f.action, null);
  });

  it('books only when every itinerary fact is present', () => {
    const travel = facts(
      ['chore_kind', 'travel'],
      ['payee_name', 'FlyHigh Airways'],
      ['payee_ref', 'PNR FH7K2Q'],
      ['trip_from', 'Pune (PNQ)'],
      ['amount_minor', 864000],
      ['due_date', '2026-11-22'],
      ['currency', 'INR'],
    );
    const missing = decideChore('travel', input({ facts: travel }));
    assert.equal(missing.kind, 'NEEDS_HUMAN');
    assert.match(missing.reasons[0]!.message, /trip_to|travel_date/);

    const complete = [...travel, fact('trip_to', 'Goa (GOI)'), fact('travel_date', '2026-12-05')];
    const d = decideChore('travel', input({ facts: complete }));
    assert.equal(d.action?.tool, 'book.sandbox');
  });
});

describe('sandbox executor', () => {
  it('is deterministic: same action, same receipt', () => {
    const d = decideChore('bill', input({ facts: billFacts() }));
    const a = executeSandbox(d.action!, 'c_chore', '2026-11-18T10:00:00.000Z');
    const b = executeSandbox(d.action!, 'c_chore', '2026-11-18T10:00:00.000Z');
    assert.equal(a.ref, b.ref);
    assert.match(a.ref, /^PAY-[0-9A-F]{10}$/);
  });

  it('changes the receipt when the amount changes', () => {
    const one = decideChore('bill', input({ facts: billFacts() }));
    const two = decideChore(
      'bill',
      input({ facts: replaceFact(billFacts(), 'amount_minor', 341201) }),
    );
    const a = executeSandbox(one.action!, 'c_chore', '2026-11-18T10:00:00.000Z');
    const b = executeSandbox(two.action!, 'c_chore', '2026-11-18T10:00:00.000Z');
    assert.notEqual(a.ref, b.ref);
  });
});

describe('gate on chore lanes', () => {
  it('requires approval, then clears once and never again', () => {
    const d = decideChore('bill', input({ facts: billFacts() }));
    const base = {
      decision: d,
      today: NOW,
      killSwitch: false,
      mode: 'sandbox' as const,
      recipient: '',
      allowlist: [],
    };
    assert.equal(gateSend({ ...base, alreadySent: false, approved: false }).code, 'APPROVAL_REQUIRED');
    assert.equal(gateSend({ ...base, alreadySent: false, approved: true }).code, 'OK');
    assert.equal(gateSend({ ...base, alreadySent: true, approved: true }).code, 'ALREADY_SENT');
  });
});
