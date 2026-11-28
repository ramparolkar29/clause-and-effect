import { choreKindOf, decideChore } from './chores';
import { subDays } from './dates';
import { computeDeadline } from './deadlines';
import { idempotencyKey } from './ids';
import { citationProblem, resolveField, resolvedValue } from './provenance';
import {
  REQUIRED_FIELDS,
  type CapCheck,
  type ContractFact,
  type Decision,
  type FactField,
  type PolicyInput,
  type Reason,
} from './types';

/**
 * Fields where two disagreeing claims change the legal outcome.
 * A conflict here is never silently resolved by the agent.
 */
const CONFLICT_SENSITIVE: FactField[] = [
  'effective_date',
  'term_months',
  'renewal_type',
  'renewal_term_months',
  'notice_days',
  'notice_method',
  'annual_value_minor',
  'vendor_notice_email',
];

function reason(code: Reason['code'], message: string, fields: FactField[] = []): Reason {
  return { code, message, fields };
}

/** Minor units to a human amount, Indian grouping. */
export function money(minor: number): string {
  return (minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function resolutionProblem(
  facts: ContractFact[],
  fields: FactField[],
): { missing: FactField[]; uncited: { field: FactField; code: Reason['code']; detail: string }[] } {
  const missing: FactField[] = [];
  const uncited: { field: FactField; code: Reason['code']; detail: string }[] = [];
  for (const field of fields) {
    const fact = resolveField(facts, field).fact;
    if (!fact) {
      missing.push(field);
      continue;
    }
    const problem = citationProblem(fact);
    if (problem) {
      uncited.push({
        field,
        code: problem.reason === 'LOW_CONFIDENCE' ? 'LOW_CONFIDENCE' : 'UNCITED_FACT',
        detail: problem.detail,
      });
    }
  }
  return { missing, uncited };
}

export function decide(input: PolicyInput): Decision {
  const { facts, quarantine, authorization, now } = input;

  // Life admin is not only renewals. Everything except a renewal carries a
  // chore_kind fact and is decided by its own lane rules; renewal files keep
  // the contract engine below untouched.
  const lane = choreKindOf(facts);
  if (lane !== 'renewal') return decideChore(lane, input);

  // 1. Quarantine outranks everything. Nothing downstream may run.
  if (quarantine) {
    const where = quarantine.page ? ` (page ${quarantine.page})` : '';
    return {
      kind: 'BLOCKED_QUARANTINE',
      reasons: [reason('INJECTION_DETECTED', `${quarantine.reason}: ${quarantine.detail}${where}`)],
      deadline: null,
      sendAt: null,
      idempotencyKey: null,
    };
  }

  // 2. Evidence gate: no value, no page, no quote, no confidence -> no action.
  const gate = resolutionProblem(facts, REQUIRED_FIELDS);
  if (gate.missing.length > 0 || gate.uncited.length > 0) {
    const reasons: Reason[] = [];
    if (gate.missing.length > 0) {
      reasons.push(
        reason('MISSING_FACT', `could not extract: ${gate.missing.join(', ')}`, gate.missing),
      );
    }
    for (const u of gate.uncited) {
      reasons.push(reason(u.code, `${u.field}: ${u.detail}`, [u.field]));
    }
    return { kind: 'NEEDS_HUMAN', reasons, deadline: null, sendAt: null, idempotencyKey: null };
  }

  // 3. Non-auto renewals need no notice.
  const renewalType = String(resolvedValue<string>(facts, 'renewal_type')).toLowerCase();
  if (renewalType !== 'auto') {
    return {
      kind: 'NO_ACTION',
      reasons: [reason('NOT_AUTO_RENEWAL', `renewal_type is "${renewalType}"` , ['renewal_type'])],
      deadline: null,
      sendAt: null,
      idempotencyKey: null,
    };
  }

  const deadline = computeDeadline(facts, now);
  if (!deadline) {
    return {
      kind: 'NEEDS_HUMAN',
      reasons: [reason('MISSING_FACT', 'deadline inputs unusable (date, term or notice period)')],
      deadline: null,
      sendAt: null,
      idempotencyKey: null,
    };
  }

  const key = idempotencyKey(input.contractId, deadline.renewalDate, 'notice');

  // 4. Window already closed. Still tell the human, loudly.
  if (deadline.daysUntilDue < 0) {
    return {
      kind: 'MISSED_WINDOW',
      reasons: [
        reason(
          'NOTICE_WINDOW_PASSED',
          `notice was due ${deadline.noticeDueDate}, ${Math.abs(deadline.daysUntilDue)} day(s) ago`,
        ),
      ],
      deadline,
      sendAt: null,
      idempotencyKey: key,
    };
  }

  // 5. Contract contradicts itself -> human decides which clause governs.
  const conflicts = CONFLICT_SENSITIVE.filter((f) => resolveField(facts, f).conflicted);
  if (conflicts.length > 0) {
    const detail = conflicts
      .map((f) => `${f}=[${resolveField(facts, f).values.join(' vs ')}]`)
      .join('; ');
    return {
      kind: 'AWAITING_APPROVAL',
      reasons: [reason('CLAUSE_CONFLICT', detail, conflicts)],
      deadline,
      sendAt: null,
      idempotencyKey: key,
    };
  }

  // 6. Value above standing authorization. Foreign-currency amounts are
  // expressed in INR first, at a recorded rate: a cap check that cannot be
  // performed is never allowed to pass by default.
  const currency = (
    String(resolvedValue<string>(facts, 'currency') ?? 'INR').trim().toUpperCase() || 'INR'
  );
  const value = Number(resolvedValue<number>(facts, 'annual_value_minor'));
  let capCheck: CapCheck | undefined;
  if (Number.isFinite(value)) {
    let inrMinor = value;
    if (currency !== 'INR') {
      if (!input.fx || !(input.fx.rate > 0)) {
        return {
          kind: 'AWAITING_APPROVAL',
          reasons: [
            reason(
              'CAP_CHECK_UNAVAILABLE',
              `annual value quoted in ${currency}; no INR rate available to check the cap`,
              ['annual_value_minor', 'currency'],
            ),
          ],
          deadline,
          sendAt: null,
          idempotencyKey: key,
          capCheck: {
            currency,
            valueMinor: value,
            inrMinor: value,
            capMinor: authorization.capMinor,
            fx: null,
          },
        };
      }
      inrMinor = Math.round(value * input.fx.rate);
    }
    capCheck = {
      currency,
      valueMinor: value,
      inrMinor,
      capMinor: authorization.capMinor,
      fx: currency === 'INR' ? null : input.fx ?? null,
    };
    if (inrMinor > authorization.capMinor) {
      const message =
        currency === 'INR'
          ? `annual value INR ${money(inrMinor)} exceeds cap INR ${money(authorization.capMinor)}.`
          : `annual value ${currency} ${money(value)} ≈ INR ${money(inrMinor)} at ${input.fx!.rate} (${input.fx!.asOf}) exceeds cap INR ${money(authorization.capMinor)}.`;
      return {
        kind: 'AWAITING_APPROVAL',
        reasons: [reason('VALUE_OVER_CAP', message, ['annual_value_minor', 'currency'])],
        deadline,
        sendAt: null,
        idempotencyKey: key,
        capCheck,
      };
    }
  }

  // 7. v1 dispatches by email only.
  const method = String(resolvedValue<string>(facts, 'notice_method')).toLowerCase();
  if (method !== 'email') {
    return {
      kind: 'AWAITING_APPROVAL',
      reasons: [
        reason('UNSUPPORTED_NOTICE_METHOD', `notice_method "${method}" is not automated`, [
          'notice_method',
        ]),
      ],
      deadline,
      sendAt: null,
      idempotencyKey: key,
      capCheck,
    };
  }

  // 8. Sending to an address the agent has never seen verified is spoof bait.
  const email = String(resolvedValue<string>(facts, 'vendor_notice_email') ?? '').toLowerCase();
  const allowlisted = authorization.allowlistedNoticeEmails.map((e) => e.toLowerCase());
  if (!allowlisted.includes(email)) {
    return {
      kind: 'AWAITING_APPROVAL',
      reasons: [
        reason('NOTICE_ADDRESS_NOT_ALLOWLISTED', `notice address ${email || '(none)'} unverified`, [
          'vendor_notice_email',
        ]),
      ],
      deadline,
      sendAt: null,
      idempotencyKey: key,
      capCheck,
    };
  }

  const earliest = subDays(deadline.noticeDueDate, authorization.leadBufferDays);
  const sendAt = earliest < now ? now : earliest;

  return {
    kind: 'ARMED',
    reasons: [reason('OK', `armed; notice leaves ${sendAt}, due ${deadline.noticeDueDate}`)],
    deadline,
    sendAt,
    idempotencyKey: key,
    capCheck,
  };
}
