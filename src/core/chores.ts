import { daysBetween } from './dates';
import { idempotencyKey } from './ids';
import { citationProblem, resolveField, resolvedValue } from './provenance';
import type {
  ActionPlan,
  CapCheck,
  ChoreKind,
  ContractFact,
  Decision,
  DeadlineResult,
  FactField,
  PolicyInput,
  Reason,
} from './types';

/**
 * Lane rules for the chores that are not renewals.
 *
 * Same doctrine as the renewal engine: deterministic, cited facts only, and one
 * proposed external action. Money-moving tools are never auto-armed — policy
 * always routes them through a human approval first.
 */

interface Offer {
  name: string;
  priceMinor: number;
}

const REQUIRED: Record<Exclude<ChoreKind, 'renewal'>, FactField[]> = {
  renewal_switch: ['vendor_name', 'plan_name', 'current_price_minor', 'due_date', 'currency'],
  bill: ['payee_name', 'payee_ref', 'amount_minor', 'due_date', 'currency'],
  form: ['form_title', 'form_channel', 'submit_by'],
  travel: ['payee_name', 'payee_ref', 'trip_from', 'trip_to', 'travel_date', 'amount_minor', 'due_date', 'currency'],
  grocery: ['payee_name', 'payee_ref', 'basket_total_minor', 'due_date', 'currency'],
};

/** Fields where two disagreeing claims change what gets paid or filed. */
const CONFLICT_SENSITIVE: Record<Exclude<ChoreKind, 'renewal'>, FactField[]> = {
  renewal_switch: ['plan_name', 'current_price_minor', 'due_date'],
  bill: ['payee_name', 'payee_ref', 'amount_minor', 'due_date'],
  form: ['form_title', 'submit_by'],
  travel: ['payee_name', 'payee_ref', 'amount_minor', 'travel_date', 'due_date'],
  grocery: ['payee_name', 'basket_total_minor', 'due_date'],
};

const DUE_LABEL: Record<Exclude<ChoreKind, 'renewal'>, string> = {
  renewal_switch: 'renewal date',
  bill: 'payment due',
  form: 'submit by',
  travel: 'book by',
  grocery: 'delivery',
};

function reason(code: Reason['code'], message: string, fields: FactField[] = []): Reason {
  return { code, message, fields };
}

export function money(minor: number): string {
  return (minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function choreKindOf(facts: ContractFact[]): ChoreKind {
  const raw = String(resolvedValue<string>(facts, 'chore_kind') ?? 'renewal').trim().toLowerCase();
  const known: ChoreKind[] = ['renewal', 'renewal_switch', 'bill', 'form', 'travel', 'grocery'];
  return (known as string[]).includes(raw) ? (raw as ChoreKind) : 'renewal';
}

function evidenceProblem(facts: ContractFact[], fields: FactField[]): Reason[] {
  const missing: FactField[] = [];
  const uncited: Reason[] = [];
  for (const field of fields) {
    const fact = resolveField(facts, field).fact;
    if (!fact) {
      missing.push(field);
      continue;
    }
    const problem = citationProblem(fact);
    if (problem) {
      uncited.push(
        reason(
          problem.reason === 'LOW_CONFIDENCE' ? 'LOW_CONFIDENCE' : 'UNCITED_FACT',
          `${field}: ${problem.detail}`,
          [field],
        ),
      );
    }
  }
  const out: Reason[] = [];
  if (missing.length > 0) out.push(reason('MISSING_FACT', `could not extract: ${missing.join(', ')}`, missing));
  return out.concat(uncited);
}

function dueDeadline(facts: ContractFact[], kind: Exclude<ChoreKind, 'renewal'>, now: string): DeadlineResult | null {
  const due = String(resolvedValue<string>(facts, 'due_date') ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const days = daysBetween(now, due);
  const status: DeadlineResult['status'] =
    days < 0 ? 'EXPIRED' : days <= 2 ? 'URGENT' : days <= 7 ? 'ACTION_REQUIRED' : days <= 30 ? 'WATCH' : 'SAFE';
  const fact = resolveField(facts, 'due_date').fact;
  return {
    renewalDate: due,
    noticeDueDate: due,
    daysUntilDue: days,
    status,
    conflictingNoticeDays: [],
    computedFromFactIds: fact ? [fact.id] : [],
    label: DUE_LABEL[kind],
  };
}

function capFor(
  facts: ContractFact[],
  amountMinor: number,
  input: PolicyInput,
): { check: CapCheck | null; over: Reason | null } {
  const currency = (String(resolvedValue<string>(facts, 'currency') ?? 'INR').trim().toUpperCase() || 'INR');
  if (!Number.isFinite(amountMinor)) return { check: null, over: null };
  let inrMinor = amountMinor;
  if (currency !== 'INR') {
    if (!input.fx || !(input.fx.rate > 0)) {
      return {
        check: {
          currency,
          valueMinor: amountMinor,
          inrMinor: amountMinor,
          capMinor: input.authorization.capMinor,
          fx: null,
        },
        over: reason(
          'CAP_CHECK_UNAVAILABLE',
          `amount quoted in ${currency}; no INR rate available to check the cap`,
          ['amount_minor', 'currency'],
        ),
      };
    }
    inrMinor = Math.round(amountMinor * input.fx.rate);
  }
  const check: CapCheck = {
    currency,
    valueMinor: amountMinor,
    inrMinor,
    capMinor: input.authorization.capMinor,
    fx: currency === 'INR' ? null : input.fx ?? null,
  };
  if (inrMinor > input.authorization.capMinor) {
    return {
      check,
      over: reason(
        'VALUE_OVER_CAP',
        `amount INR ${money(inrMinor)} exceeds cap INR ${money(input.authorization.capMinor)}.`,
        ['amount_minor', 'currency'],
      ),
    };
  }
  return { check, over: null };
}

function parseOffers(facts: ContractFact[]): { offers: Offer[]; conflict: boolean } {
  const offers: Offer[] = [];
  const seen = new Map<string, number>();
  let conflict = false;
  for (const f of facts.filter((x) => x.field === 'offer' && x.value !== null)) {
    if (citationProblem(f)) continue;
    const raw = String(f.value);
    const cut = raw.lastIndexOf('|');
    if (cut <= 0) continue;
    const name = raw.slice(0, cut).trim();
    const priceMinor = Number(raw.slice(cut + 1));
    if (!name || !Number.isFinite(priceMinor) || priceMinor <= 0) continue;
    if (seen.has(name)) {
      if (seen.get(name) !== priceMinor) conflict = true;
      continue;
    }
    seen.set(name, priceMinor);
    offers.push({ name, priceMinor });
  }
  return { offers, conflict };
}

function sameAsRenewal(messages: string[]): string {
  return messages.filter(Boolean).join(' ');
}

export function decideChore(kind: Exclude<ChoreKind, 'renewal'>, input: PolicyInput): Decision {
  const { facts, quarantine, now } = input;

  if (quarantine) {
    const where = quarantine.page ? ` (page ${quarantine.page})` : '';
    return {
      kind: 'BLOCKED_QUARANTINE',
      chore: kind,
      reasons: [reason('INJECTION_DETECTED', `${quarantine.reason}: ${quarantine.detail}${where}`)],
      deadline: null,
      sendAt: null,
      idempotencyKey: null,
      action: null,
    };
  }

  const evidence = evidenceProblem(facts, REQUIRED[kind]);
  if (evidence.length > 0) {
    return {
      kind: 'NEEDS_HUMAN',
      chore: kind,
      reasons: evidence,
      deadline: null,
      sendAt: null,
      idempotencyKey: null,
      action: null,
    };
  }

  const deadline = dueDeadline(facts, kind, now);
  if (!deadline) {
    return {
      kind: 'NEEDS_HUMAN',
      chore: kind,
      reasons: [reason('MISSING_FACT', 'due date unusable')],
      deadline: null,
      sendAt: null,
      idempotencyKey: null,
      action: null,
    };
  }

  const key = idempotencyKey(input.contractId, deadline.renewalDate, kind);
  const base = { chore: kind, deadline, idempotencyKey: key, sendAt: deadline.renewalDate };

  const conflicts = CONFLICT_SENSITIVE[kind]
    .filter((f) => resolveField(facts, f).conflicted)
    .map((f) => `${f}=[${resolveField(facts, f).values.join(' vs ')}]`);
  if (conflicts.length > 0) {
    return {
      ...base,
      kind: 'AWAITING_APPROVAL',
      reasons: [reason('CLAUSE_CONFLICT', conflicts.join('; '))],
      action: null,
    };
  }

  if (deadline.daysUntilDue < 0) {
    return {
      ...base,
      kind: 'MISSED_WINDOW',
      reasons: [
        reason('NOTICE_WINDOW_PASSED', `${DUE_LABEL[kind]} was ${deadline.renewalDate}, ${Math.abs(deadline.daysUntilDue)} day(s) ago`),
      ],
      action: null,
    };
  }

  if (kind === 'bill') {
    const amount = Number(resolvedValue<number>(facts, 'amount_minor'));
    const { check, over } = capFor(facts, amount, input);
    const payee = String(resolvedValue<string>(facts, 'payee_name'));
    const ref = String(resolvedValue<string>(facts, 'payee_ref'));
    const action: ActionPlan = {
      tool: 'pay.sandbox',
      label: `pay ${payee}`,
      summary: `pay INR ${money(amount)} to ${payee} by ${deadline.renewalDate}`,
      args: { payee, ref, amountMinor: amount, dueDate: deadline.renewalDate },
    };
    return {
      ...base,
      kind: over ? 'NEEDS_HUMAN' : 'AWAITING_APPROVAL',
      reasons: [
        over ?? reason('APPROVAL_BEFORE_PAYMENT', `payment of INR ${money(amount)} waits for your approval`),
      ],
      capCheck: check ?? undefined,
      action: over ? null : action,
    };
  }

  if (kind === 'grocery') {
    const total = Number(resolvedValue<number>(facts, 'basket_total_minor'));
    const { check, over } = capFor(facts, total, input);
    const store = String(resolvedValue<string>(facts, 'payee_name'));
    const ref = String(resolvedValue<string>(facts, 'payee_ref'));
    const items = facts.filter((f) => f.field === 'basket_item' && f.value !== null).map((f) => String(f.value));
    const action: ActionPlan = {
      tool: 'order.sandbox',
      label: `order weekly shop`,
      summary: `order ${items.length} items from ${store}, INR ${money(total)}, deliver ${deadline.renewalDate}`,
      args: { store, ref, totalMinor: total, deliverBy: deadline.renewalDate, items },
    };
    return {
      ...base,
      kind: over ? 'NEEDS_HUMAN' : 'AWAITING_APPROVAL',
      reasons: [over ?? reason('APPROVAL_BEFORE_PAYMENT', `store order of INR ${money(total)} waits for your approval`)],
      capCheck: check ?? undefined,
      action: over ? null : action,
    };
  }

  if (kind === 'travel') {
    const fare = Number(resolvedValue<number>(facts, 'amount_minor'));
    const { check, over } = capFor(facts, fare, input);
    const operator = String(resolvedValue<string>(facts, 'payee_name'));
    const ref = String(resolvedValue<string>(facts, 'payee_ref'));
    const from = String(resolvedValue<string>(facts, 'trip_from'));
    const to = String(resolvedValue<string>(facts, 'trip_to'));
    const date = String(resolvedValue<string>(facts, 'travel_date'));
    const action: ActionPlan = {
      tool: 'book.sandbox',
      label: `book ${from} → ${to}`,
      summary: `${from} → ${to} on ${date}, INR ${money(fare)} with ${operator}, book by ${deadline.renewalDate}`,
      args: { operator, ref, from, to, date, fareMinor: fare, bookBy: deadline.renewalDate },
    };
    return {
      ...base,
      kind: over ? 'NEEDS_HUMAN' : 'AWAITING_APPROVAL',
      reasons: [over ?? reason('APPROVAL_BEFORE_PAYMENT', `fare of INR ${money(fare)} waits for your approval`)],
      capCheck: check ?? undefined,
      action: over ? null : action,
    };
  }

  if (kind === 'form') {
    const title = String(resolvedValue<string>(facts, 'form_title'));
    const channel = String(resolvedValue<string>(facts, 'form_channel'));
    const fields = facts.filter((f) => f.field === 'form_field' && f.value !== null).map((f) => String(f.value));
    const submitBy = String(resolvedValue<string>(facts, 'submit_by'));
    const incomplete = fields.length === 0;
    const action: ActionPlan = {
      tool: 'form.submit',
      label: `submit ${title}`,
      summary: `${title} via ${channel}, ${fields.length} fields filled, due ${submitBy}`,
      args: { form: title, channel, fields, submitBy },
    };
    return {
      ...base,
      deadline: { ...deadline, renewalDate: submitBy, noticeDueDate: submitBy, daysUntilDue: daysBetween(now, submitBy) },
      sendAt: submitBy,
      kind: incomplete ? 'NEEDS_HUMAN' : 'AWAITING_APPROVAL',
      reasons: [
        incomplete
          ? reason('FORM_INCOMPLETE', 'no form fields were extracted; nothing to fill')
          : reason('APPROVAL_BEFORE_PAYMENT', `${title} waits for your approval before it is filed`),
      ],
      action: incomplete ? null : action,
    };
  }

  // renewal_switch: compare this year's offers with last year's price.
  const currentPlan = String(resolvedValue<string>(facts, 'plan_name'));
  const current = Number(resolvedValue<number>(facts, 'current_price_minor'));
  const { offers, conflict } = parseOffers(facts);
  if (conflict || offers.length < 2) {
    return {
      ...base,
      kind: 'AWAITING_APPROVAL',
      reasons: [
        conflict
          ? reason('CLAUSE_CONFLICT', 'the same plan is quoted at two different prices')
          : reason('MISSING_FACT', 'fewer than two grounded offers to compare', ['offer']),
      ],
      action: null,
    };
  }
  const ranked = offers.slice().sort((a, b) => a.priceMinor - b.priceMinor || a.name.localeCompare(b.name));
  const cheapest = ranked[0]!;
  const savings = current - cheapest.priceMinor;
  if (!(savings > 0)) {
    return {
      ...base,
      kind: 'NO_ACTION',
      reasons: [
        reason(
          'NO_CHEAPER_OPTION',
          `cheapest offer ${cheapest.name} at INR ${money(cheapest.priceMinor)} is not below last year's INR ${money(current)}`,
        ),
      ],
      action: null,
    };
  }
  const { check, over } = capFor(facts, cheapest.priceMinor, input);
  const action: ActionPlan = {
    tool: 'switch.sandbox',
    label: `switch to ${cheapest.name}`,
    summary: `switch from ${currentPlan} (INR ${money(current)}) to ${cheapest.name} (INR ${money(cheapest.priceMinor)}), saves INR ${money(savings)}/yr`,
    args: {
      from: currentPlan,
      to: cheapest.name,
      currentMinor: current,
      priceMinor: cheapest.priceMinor,
      savesMinor: savings,
      offers: ranked,
      dueDate: deadline.renewalDate,
    },
  };
  return {
    ...base,
    kind: over ? 'NEEDS_HUMAN' : 'AWAITING_APPROVAL',
    reasons: [
      over ??
        reason(
          'APPROVAL_BEFORE_PAYMENT',
          `cheaper plan found: ${cheapest.name} saves INR ${money(savings)}/yr — switch waits for your approval`,
        ),
    ],
    capCheck: check ?? undefined,
    action: over ? null : action,
  };
}

/** short helper used in events and receipts */
export function actionSummary(plan: ActionPlan | null | undefined): string {
  return plan ? sameAsRenewal([plan.label, '—', plan.summary]) : '';
}
