/**
 * Date math is intentionally pure and UTC-only.
 * Contract deadlines are legal dates, not instants, so every value in the system
 * is an ISO calendar date string ("YYYY-MM-DD"). No Date timezone drift allowed.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface Ymd {
  y: number;
  m: number; // 1-12
  d: number;
}

export function parseIso(iso: string): Ymd {
  const match = ISO_DATE.exec(iso);
  if (!match) throw new Error(`Not an ISO date (YYYY-MM-DD): ${iso}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    throw new Error(`Impossible calendar date: ${iso}`);
  }
  return { y, m, d };
}

export function toIso({ y, m, d }: Ymd): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addMonths(iso: string, months: number): string {
  const { y, m, d } = parseIso(iso);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  // Clamp: 31 Jan + 1 month is 28/29 Feb, never 3 Mar.
  const nd = Math.min(d, daysInMonth(ny, nm));
  return toIso({ y: ny, m: nm, d: nd });
}

export function addDays(iso: string, days: number): string {
  const { y, m, d } = parseIso(iso);
  const t = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(t);
  return toIso({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });
}

export function subDays(iso: string, days: number): string {
  return addDays(iso, -days);
}

/** Whole days from `a` to `b`. Negative means `b` is in the past. */
export function daysBetween(a: string, b: string): number {
  const pa = parseIso(a);
  const pb = parseIso(b);
  const ta = Date.UTC(pa.y, pa.m - 1, pa.d);
  const tb = Date.UTC(pb.y, pb.m - 1, pb.d);
  return Math.round((tb - ta) / 86_400_000);
}

/** Negative when `a` is earlier than `b`. Safe for ISO date strings. */
export function compareDates(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

export function minDate(dates: string[]): string | null {
  if (dates.length === 0) return null;
  return dates.reduce((min, cur) => (cur < min ? cur : min));
}
