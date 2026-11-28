import {
  addMonths,
  daysBetween,
  minDate,
  subDays,
} from './dates';
import { resolveField, resolvedValue } from './provenance';
import type { ContractFact, DeadlineResult, DeadlineStatus } from './types';

export function statusFor(daysUntilDue: number): DeadlineStatus {
  if (daysUntilDue < 0) return 'EXPIRED';
  if (daysUntilDue <= 7) return 'URGENT';
  if (daysUntilDue <= 30) return 'ACTION_REQUIRED';
  if (daysUntilDue <= 90) return 'WATCH';
  return 'SAFE';
}

export function computeDeadline(
  facts: ContractFact[],
  now: string,
): DeadlineResult | null {
  const effectiveDate = resolvedValue<string>(facts, 'effective_date');
  const termMonths = resolvedValue<number>(facts, 'term_months');
  const noticeDaysCandidates = resolveField(facts, 'notice_days').values.map(Number);

  if (!effectiveDate || !termMonths || noticeDaysCandidates.length === 0) return null;
  if (!Number.isFinite(termMonths) || termMonths <= 0) return null;
  if (noticeDaysCandidates.some((n) => !Number.isFinite(n) || n < 0)) return null;

  const renewalDate = addMonths(effectiveDate, termMonths);
  const candidateDueDates = noticeDaysCandidates.map((days) => subDays(renewalDate, days));
  // Conservative by construction: if the document contradicts itself, the
  // earliest binding date wins. Being early costs a renewal, being late is fatal.
  const noticeDueDate = minDate(candidateDueDates)!;

  const daysUntilDue = daysBetween(now, noticeDueDate);
  const noticeFacts = facts.filter((f) => f.field === 'notice_days' || f.field === 'effective_date' || f.field === 'term_months');

  return {
    renewalDate,
    noticeDueDate,
    daysUntilDue,
    status: statusFor(daysUntilDue),
    conflictingNoticeDays: noticeDaysCandidates.length > 1 ? noticeDaysCandidates.sort((a, b) => a - b) : [],
    computedFromFactIds: noticeFacts.map((f) => f.id),
  };
}
