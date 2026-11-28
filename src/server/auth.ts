import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Operator key. When unset the API is open (local dev, tests, smoke). */
export const API_TOKEN = (process.env.CE_API_TOKEN ?? '').trim();
export const authRequired = API_TOKEN.length > 0;

export const COOKIE = 'ce_operator';

export function tokenMatches(candidate: string | null | undefined, token = API_TOKEN): boolean {
  if (!token || !candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  }
  return out;
}

export function isAuthorized(req: IncomingMessage, token = API_TOKEN): boolean {
  if (!token) return true;
  const header = req.headers['x-ce-token'];
  if (tokenMatches(typeof header === 'string' ? header : null, token)) return true;
  return tokenMatches(parseCookies(req.headers.cookie)[COOKIE], token);
}

export function sessionCookie(req: IncomingMessage, token: string): string {
  const proto = String(req.headers['x-forwarded-proto'] ?? '');
  const secure = proto.split(',')[0]!.trim() === 'https' ? '; Secure' : '';
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${secure}`;
}

export function clientIp(req: IncomingMessage): string {
  return String(req.socket.remoteAddress ?? 'unknown');
}

/** Sliding-window limiter keyed per client, for mutations and failed auth. */
export class RateWindow {
  private hits = new Map<string, number[]>();

  constructor(private readonly limit: number, private readonly windowMs: number) {}

  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 512) {
      for (const [k, v] of this.hits) {
        if (v.length === 0 || now - v[v.length - 1]! > this.windowMs) this.hits.delete(k);
      }
    }
    return true;
  }
}

export function setAuthCookie(res: ServerResponse, req: IncomingMessage, token: string): void {
  res.setHeader('set-cookie', sessionCookie(req, token));
  res.setHeader('cache-control', 'no-store');
}
