import { sha256 } from '../core/ids';
import type { ActionPlan, ActionTool, ContractFact, Decision } from '../core/types';
import { resolvedValue } from '../core/provenance';
import { actionSummary, money } from '../core/chores';

/**
 * Deterministic sandbox executor for the non-renewal lanes.
 *
 * Every tool here is a pure function of its arguments and the run date: same
 * inputs, same reference, same receipt. Nothing touches the network, so the
 * demo can show a complete action without a vendor account or a card.
 */
export interface SandboxReceipt {
  ref: string;
  tool: ActionTool;
  at: string;
  note: string;
}

const PREFIX: Record<ActionTool, string> = {
  'email.send': 'EML',
  'switch.sandbox': 'SWT',
  'pay.sandbox': 'PAY',
  'form.submit': 'FRM',
  'book.sandbox': 'BKG',
  'order.sandbox': 'ORD',
};

const NOTE: Record<ActionTool, string> = {
  'email.send': 'notice dispatched',
  'switch.sandbox': 'plan switch requested at the provider; renewal prevented',
  'pay.sandbox': 'payment accepted by the sandbox biller; no money moved',
  'form.submit': 'form accepted by the sandbox portal; acknowledgement issued',
  'book.sandbox': 'held fare converted to a sandbox booking; no money moved',
  'order.sandbox': 'basket confirmed with the sandbox store; no money moved',
};

export function executeSandbox(plan: ActionPlan, contractId: string, at: string): SandboxReceipt {
  const ref = `${PREFIX[plan.tool]}-${sha256(`${plan.tool}|${contractId}|${JSON.stringify(plan.args)}|${at}`)
    .slice(0, 10)
    .toUpperCase()}`;
  return { ref, tool: plan.tool, at, note: NOTE[plan.tool] };
}

export interface ChoreArtifactInput {
  contractId: string;
  title: string;
  facts: ContractFact[];
  decision: Decision;
  plan: ActionPlan;
  today: string;
  /** true when the recipient is hypothetical: no vendor contacted, no money moved */
  sandbox: boolean;
  /** null for a rehearsal: the artifact is stamped DRY RUN instead of a receipt */
  receipt: SandboxReceipt | null;
}

export interface ArtifactTitle {
  heading: string;
  kicker: string;
}

export function artifactTitle(tool: ActionTool): ArtifactTitle {
  switch (tool) {
    case 'pay.sandbox':
      return { heading: 'Payment confirmation', kicker: 'Bill paid under standing authorisation' };
    case 'order.sandbox':
      return { heading: 'Order confirmation', kicker: 'Weekly basket scheduled' };
    case 'book.sandbox':
      return { heading: 'Booking confirmation', kicker: 'Held fare booked' };
    case 'form.submit':
      return { heading: 'Submission copy', kicker: 'Form filed and acknowledged' };
    case 'switch.sandbox':
      return { heading: 'Plan switch instruction', kicker: 'Cheaper plan accepted, renewal prevented' };
    default:
      return { heading: 'Dispatch record', kicker: 'Outbound action' };
  }
}

export type Row = [string, string];

/** Rows are derived from the same args the action executed with — the paper trail cannot drift. */
export function artifactRows(plan: ActionPlan): { rows: Row[]; heading: string; body: string[] } {
  const a = plan.args as Record<string, unknown>;
  switch (plan.tool) {
    case 'pay.sandbox':
      return {
        heading: 'Bill details',
        rows: [
          ['Payee', String(a.payee)],
          ['Reference', String(a.ref)],
          ['Amount', `INR ${money(Number(a.amountMinor))}`],
          ['Due date', String(a.dueDate)],
          ['Paid on', String(a.paidOn ?? a.dueDate)],
        ],
        body: ['The bill has been paid in full. No further action is required for this billing period.'],
      };
    case 'order.sandbox': {
      const items = Array.isArray(a.items) ? (a.items as string[]) : [];
      return {
        heading: 'Basket',
        rows: [
          ['Store', String(a.store)],
          ['Customer', String(a.ref)],
          ['Deliver by', String(a.deliverBy)],
          ['Items', `${items.length}`],
          ['Order total', `INR ${money(Number(a.totalMinor))}`],
        ],
        body: items.length ? items.map((i) => `• ${i}`) : ['No items were read from the basket.'],
      };
    }
    case 'book.sandbox':
      return {
        heading: 'Itinerary',
        rows: [
          ['Operator', String(a.operator)],
          ['Booking ref', String(a.ref)],
          ['From', String(a.from)],
          ['To', String(a.to)],
          ['Travel date', String(a.date)],
          ['Fare', `INR ${money(Number(a.fareMinor))}`],
          ['Booked by', String(a.bookBy)],
        ],
        body: ['The fare is confirmed under the sandbox operator. Baggage and cancellation terms are unchanged from the quote.'],
      };
    case 'form.submit': {
      const fields = Array.isArray(a.fields) ? (a.fields as string[]) : [];
      return {
        heading: 'Filed fields',
        rows: [
          ['Form', String(a.form)],
          ['Channel', String(a.channel)],
          ['Submit by', String(a.submitBy)],
          ['Fields filed', `${fields.length}`],
        ],
        body: fields.length ? fields.map((f) => `• ${f}`) : ['No fields were extracted; the form was not filed.'],
      };
    }
    case 'switch.sandbox': {
      const offers = Array.isArray(a.offers) ? (a.offers as { name: string; priceMinor: number }[]) : [];
      return {
        heading: 'Comparison',
        rows: [
          ['Current plan', String(a.from)],
          ['Last year price', `INR ${money(Number(a.currentMinor))}`],
          ['New plan', String(a.to)],
          ['New price', `INR ${money(Number(a.priceMinor))}`],
          ['Saving', `INR ${money(Number(a.savesMinor))}/yr`],
          ['Renewal date', String(a.dueDate)],
        ],
        body: [
          ...offers.map((o) => `${o.name === String(a.to) ? '→' : '  '} ${o.name} — INR ${money(o.priceMinor)}/yr`),
          '',
          'The current plan will not renew at last year\u2019s price. The switch takes effect before the renewal date.',
        ],
      };
    }
    default:
      return { heading: 'Details', rows: [['Summary', actionSummary(plan)]], body: [] };
  }
}

export function partyLines(facts: ContractFact[]): { payee: string; customer: string } {
  return {
    payee: String(
      resolvedValue<string>(facts, 'payee_name') ??
        resolvedValue<string>(facts, 'vendor_name') ??
        'the Provider',
    ),
    customer: String(resolvedValue<string>(facts, 'customer_name') ?? 'the Customer'),
  };
}
