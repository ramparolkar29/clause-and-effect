import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvedValue } from '../core/provenance';
import type { ContractFact, FxQuote } from '../core/types';

/**
 * Frankfurter (ECB reference rates, no key). The standing cap is denominated in
 * INR, so a foreign-currency contract must be converted before it is compared.
 * A rate is cached on disk for half a day; when the provider is unreachable a
 * stale cached rate is preferred to silence, and no rate at all means the cap
 * check cannot be made — which the policy treats as "needs a human".
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CACHE_DIR = resolve(ROOT, '.runtime/cache');
const TTL_MS = 12 * 60 * 60 * 1000;
const ENDPOINT = 'https://api.frankfurter.dev/v1/latest';

interface CachedRate {
  rate: number;
  asOf: string;
  fetchedAt: number;
}

function cachePath(base: string): string {
  return resolve(CACHE_DIR, `fx-${base}-INR.json`);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function readCache(base: string): CachedRate | null {
  const file = cachePath(base);
  if (!existsSync(file)) return null;
  try {
    const row = JSON.parse(readFileSync(file, 'utf8')) as Partial<CachedRate>;
    if (typeof row.rate !== 'number' || !(row.rate > 0)) return null;
    return {
      rate: row.rate,
      asOf: String(row.asOf ?? todayIso()),
      fetchedAt: Number(row.fetchedAt ?? 0),
    };
  } catch {
    return null;
  }
}

function writeCache(base: string, row: CachedRate): void {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(cachePath(base), JSON.stringify(row));
  } catch {
    /* a cache miss only costs a network call */
  }
}

export async function inrRate(currency: string): Promise<FxQuote | null> {
  const base = currency.trim().toUpperCase();
  if (!base) return null;
  if (base === 'INR') {
    return { base, rate: 1, asOf: todayIso(), source: 'identity' };
  }

  const cached = readCache(base);
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) {
    return { base, rate: cached.rate, asOf: cached.asOf, source: 'cache' };
  }

  try {
    const res = await fetch(`${ENDPOINT}?base=${encodeURIComponent(base)}&symbols=INR`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`fx http ${res.status}`);
    const body = (await res.json()) as { date?: string; rates?: Record<string, number> };
    const rate = Number(body.rates?.['INR']);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('fx rate missing in payload');
    const asOf = String(body.date ?? todayIso());
    writeCache(base, { rate, asOf, fetchedAt: Date.now() });
    return { base, rate, asOf, source: 'frankfurter' };
  } catch {
    if (cached) return { base, rate: cached.rate, asOf: cached.asOf, source: 'cache' };
    return null;
  }
}

/** Rate for the currency the contract states, or null when it cannot be quoted. */
export async function fxForFacts(facts: ContractFact[]): Promise<FxQuote | null> {
  const currency = String(resolvedValue<string>(facts, 'currency') ?? 'INR').trim().toUpperCase();
  return inrRate(currency || 'INR');
}
