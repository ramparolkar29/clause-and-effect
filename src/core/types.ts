export type FactField =
  | 'vendor_name'
  | 'vendor_notice_email'
  | 'customer_name'
  | 'effective_date'
  | 'term_months'
  | 'renewal_type'
  | 'renewal_term_months'
  | 'notice_days'
  | 'notice_method'
  | 'annual_value_minor'
  | 'currency'
  // chore lanes beyond renewals
  | 'chore_kind'
  | 'due_date'
  | 'amount_minor'
  | 'payee_name'
  | 'payee_ref'
  | 'plan_name'
  | 'current_price_minor'
  | 'offer'
  | 'trip_from'
  | 'trip_to'
  | 'travel_date'
  | 'basket_item'
  | 'basket_total_minor'
  | 'form_title'
  | 'form_channel'
  | 'form_field'
  | 'submit_by';

export type RenewalType = 'auto' | 'manual' | 'none';
export type NoticeMethod = 'email' | 'postal' | 'portal';

/** Which life-admin lane a document belongs to. */
export type ChoreKind = 'renewal' | 'renewal_switch' | 'bill' | 'form' | 'travel' | 'grocery';

export type ActionTool =
  | 'email.send'
  | 'switch.sandbox'
  | 'pay.sandbox'
  | 'form.submit'
  | 'book.sandbox'
  | 'order.sandbox';

/** The one external action a decision proposes. Sandbox tools never touch a network. */
export interface ActionPlan {
  tool: ActionTool;
  label: string;
  summary: string;
  /** Everything the operator sees before approving, and the tool needs to execute. */
  args: Record<string, unknown>;
}

export type FactValue = string | number | null;

/**
 * A single extracted claim. Every claim carries where it came from.
 * A claim without a page and a verbatim quote is not evidence, it is a guess,
 * and the policy engine refuses to act on it.
 */
export interface ContractFact {
  id: string;
  contractId: string;
  field: FactField;
  value: FactValue;
  page: number | null;
  quote: string;
  confidence: number;
  extractor: string;
}

export interface QuarantineFlag {
  reason: string;
  detail: string;
  page: number | null;
}

/** One unit of `base` expressed in INR, with the provider's rate date. */
export interface FxQuote {
  base: string;
  rate: number;
  asOf: string;
  source: 'frankfurter' | 'cache' | 'identity';
}

/** What the standing-authorisation cap was compared against. */
export interface CapCheck {
  currency: string;
  valueMinor: number;
  inrMinor: number;
  capMinor: number;
  fx: FxQuote | null;
}

export interface StandingAuthorization {
  capMinor: number;
  allowlistedNoticeEmails: string[];
  leadBufferDays: number;
}

export type DeadlineStatus = 'EXPIRED' | 'URGENT' | 'ACTION_REQUIRED' | 'WATCH' | 'SAFE';

export interface DeadlineResult {
  renewalDate: string;
  noticeDueDate: string;
  daysUntilDue: number;
  status: DeadlineStatus;
  conflictingNoticeDays: number[];
  computedFromFactIds: string[];
  /** What the date means in this lane ("term ends", "payment due", ...). */
  label?: string;
}

export type ReasonCode =
  | 'INJECTION_DETECTED'
  | 'MISSING_FACT'
  | 'UNCITED_FACT'
  | 'LOW_CONFIDENCE'
  | 'NOT_AUTO_RENEWAL'
  | 'NOTICE_WINDOW_PASSED'
  | 'CLAUSE_CONFLICT'
  | 'VALUE_OVER_CAP'
  | 'CAP_CHECK_UNAVAILABLE'
  | 'NOTICE_ADDRESS_NOT_ALLOWLISTED'
  | 'UNSUPPORTED_NOTICE_METHOD'
  | 'APPROVAL_BEFORE_PAYMENT'
  | 'NO_CHEAPER_OPTION'
  | 'FORM_INCOMPLETE'
  | 'OK';

export interface Reason {
  code: ReasonCode;
  message: string;
  fields: FactField[];
}

export type DecisionKind =
  | 'BLOCKED_QUARANTINE'
  | 'NEEDS_HUMAN'
  | 'NO_ACTION'
  | 'MISSED_WINDOW'
  | 'AWAITING_APPROVAL'
  | 'ARMED';

export interface Decision {
  kind: DecisionKind;
  reasons: Reason[];
  deadline: DeadlineResult | null;
  /** ISO date the notice should leave the building. Null when not armed. */
  sendAt: string | null;
  /** Stable key: the same contract term can only ever be noticed once. */
  idempotencyKey: string | null;
  /** Present once the annual value has been compared against the INR cap. */
  capCheck?: CapCheck;
  /** Lane this decision belongs to; absent on legacy renewal decisions. */
  chore?: ChoreKind;
  /** The single action the engine proposes, if any. */
  action?: ActionPlan | null;
}

export interface PolicyInput {
  contractId: string;
  facts: ContractFact[];
  quarantine: QuarantineFlag | null;
  authorization: StandingAuthorization;
  now: string;
  /** Rate used to express a foreign-currency value in INR. Null when unobtainable. */
  fx?: FxQuote | null;
}

/** Fields without which the agent is not allowed to act at all. */
export const REQUIRED_FIELDS: FactField[] = [
  'vendor_name',
  'effective_date',
  'term_months',
  'renewal_type',
  'renewal_term_months',
  'notice_days',
  'notice_method',
  'annual_value_minor',
];

export const CONFIDENCE_THRESHOLD = 0.8;
export const MIN_QUOTE_LENGTH = 12;
