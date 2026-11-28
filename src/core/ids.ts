import { createHash } from 'node:crypto';

export function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function shortHash(input: string): string {
  return sha256(input).slice(0, 12);
}

/**
 * The same contract term may be noticed exactly once.
 * Replayed webhooks, restarted workers and forced retries all collide here.
 */
export function idempotencyKey(contractId: string, renewalDate: string, kind: string): string {
  return `idem_${sha256(`${contractId}|${renewalDate}|${kind}`).slice(0, 32)}`;
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}
