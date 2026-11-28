import { sha256 } from './ids';

export const GENESIS_HASH = '0'.repeat(64);

export interface AuditEventInput {
  actor: string;
  type: string;
  payload: unknown;
  ts: string;
}

export interface AuditEvent extends AuditEventInput {
  id: string;
  seq: number;
  prevHash: string;
  hash: string;
}

/**
 * Deterministic serialisation: identical payloads must produce identical hashes
 * regardless of key insertion order, otherwise tamper checks are meaningless.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

type HashableEvent = Omit<AuditEvent, 'hash'>;

export function hashEvent(e: HashableEvent): string {
  return sha256(
    [e.id, e.seq, e.prevHash, e.ts, e.actor, e.type, canonicalJson(e.payload)].join('|'),
  );
}

export function appendEvent(chain: AuditEvent[], input: AuditEventInput): AuditEvent {
  const prev = chain.length > 0 ? chain[chain.length - 1]! : null;
  const seq = prev ? prev.seq + 1 : 0;
  const draft: HashableEvent = {
    id: `evt_${String(seq).padStart(6, '0')}`,
    seq,
    prevHash: prev ? prev.hash : GENESIS_HASH,
    ...input,
  };
  return { ...draft, hash: hashEvent(draft) };
}

export interface ChainCheck {
  ok: boolean;
  brokenSeq: number | null;
  reason: string | null;
}

export function verifyChain(chain: AuditEvent[]): ChainCheck {
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < chain.length; i += 1) {
    const e = chain[i]!;
    if (e.seq !== i) return { ok: false, brokenSeq: i, reason: 'sequence gap' };
    if (e.prevHash !== prevHash) return { ok: false, brokenSeq: i, reason: 'broken link' };
    const { hash, ...rest } = e;
    if (hashEvent(rest) !== hash) return { ok: false, brokenSeq: i, reason: 'payload mutated' };
    prevHash = e.hash;
  }
  return { ok: true, brokenSeq: null, reason: null };
}
