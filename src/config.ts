import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StandingAuthorization } from './core/types';

export const DEFAULT_DEMO_NOW = '2026-11-27';

/** Rendered notices live here; tests point it at a scratch folder. */
export const OUTBOX_DIR = resolve(process.env.CE_OUTBOX ?? fileURLToPath(new URL('../.runtime/outbox', import.meta.url)));

/** Injected clock. Every decision is a pure function of this date. */
export function demoNow(): string {
  return process.env.DEMO_NOW ?? DEFAULT_DEMO_NOW;
}

export const STANDING_AUTH: StandingAuthorization = {
  capMinor: 50_000_000, // INR 5,00,000 in paise
  leadBufferDays: 2,
  allowlistedNoticeEmails: [
    'renewals@acmecloud.in',
    'contracts@globex.co.in',
    'finance@initech.in',
    'billing@umbrella.io',
    'legal@northwind.com',
    'notice@vertexlabs.in',
    'accounts@lumenmedia.in',
    'ops@scanco.in',
    'billing@meridiandesk.com',
  ],
};
