import type { Decision } from './types';

export type GateCode =
  | 'KILL_SWITCH'
  | 'BLOCKED'
  | 'APPROVAL_REQUIRED'
  | 'NEEDS_HUMAN'
  | 'WINDOW_CLOSED'
  | 'NO_ACTION'
  | 'ALREADY_SENT'
  | 'NOT_DUE'
  | 'RECIPIENT_NOT_ALLOWED'
  | 'OK';

export interface GateInput {
  decision: Decision;
  today: string;
  killSwitch: boolean;
  alreadySent: boolean;
  /** A human approval exists for this exact proposal. */
  approved: boolean;
  mode: 'sandbox' | 'live';
  recipient: string;
  allowlist: string[];
}

export interface GateResult {
  allowed: boolean;
  code: GateCode;
  message: string;
}

/**
 * Final checkpoint between a decision and an irreversible action.
 * The policy engine decides *what* should happen; this decides *whether it may happen now*.
 */
export function gateSend(input: GateInput): GateResult {
  const { decision, today, killSwitch, alreadySent, approved, mode, recipient, allowlist } = input;

  if (killSwitch) {
    return { allowed: false, code: 'KILL_SWITCH', message: 'kill switch is engaged; no outbound action' };
  }

  switch (decision.kind) {
    case 'BLOCKED_QUARANTINE':
      return { allowed: false, code: 'BLOCKED', message: 'contract is quarantined (prompt injection)' };
    case 'AWAITING_APPROVAL':
      if (alreadySent) {
        return { allowed: false, code: 'ALREADY_SENT', message: 'this chore term has already been acted on once' };
      }
      if (!approved) {
        return {
          allowed: false,
          code: 'APPROVAL_REQUIRED',
          message: decision.reasons.map((r) => r.message).join('; '),
        };
      }
      break;
    case 'NEEDS_HUMAN':
      return {
        allowed: false,
        code: 'NEEDS_HUMAN',
        message: decision.reasons.map((r) => r.message).join('; '),
      };
    case 'MISSED_WINDOW':
      return { allowed: false, code: 'WINDOW_CLOSED', message: 'notice window has already closed' };
    case 'NO_ACTION':
      return { allowed: false, code: 'NO_ACTION', message: 'decision is NO_ACTION' };
    case 'ARMED':
      break;
  }

  if (alreadySent) {
    return { allowed: false, code: 'ALREADY_SENT', message: 'this contract term has already been noticed once' };
  }

  if (!approved) {
    if (!decision.sendAt) {
      return { allowed: false, code: 'NOT_DUE', message: 'no send time was computed' };
    }

    if (today < decision.sendAt) {
      return { allowed: false, code: 'NOT_DUE', message: `scheduled for ${decision.sendAt}, clock reads ${today}` };
    }

    if (mode === 'live') {
      const target = recipient.trim().toLowerCase();
      const ok = allowlist.map((e) => e.trim().toLowerCase()).includes(target);
      if (!ok) {
        return {
          allowed: false,
          code: 'RECIPIENT_NOT_ALLOWED',
          message: `${recipient || '(none)'} is not on the standing allowlist`,
        };
      }
    }
  }

  return {
    allowed: true,
    code: 'OK',
    message: approved
      ? 'human approval on record; clearing dispatch'
      : `cleared to dispatch ${mode === 'live' ? 'live' : 'to sandbox sink'}`,
  };
}
