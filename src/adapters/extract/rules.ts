import type { ContractFact, FactField, FactValue, QuarantineFlag } from '../../core/types';
import { scanForInjection } from '../injection';

/**
 * Grounded extractor: reads the text layer of a PDF, page by page, and returns
 * claims whose page number and quote come from that page. The ground-truth meta
 * blocks in demo/contracts are the eval set, not an input here.
 */

const WORD_NUM: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const VENDOR_ROLES = new Set(['provider', 'vendor', 'lessor', 'licensor', 'supplier']);
const CUSTOMER_ROLES = new Set(['customer', 'client', 'subscriber', 'lessee', 'licensee']);

const PARTIES =
  /([A-Z][A-Za-z&.]*(?:\s+[A-Z][A-Za-z&.]*)*)(?:,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)?\s*\((?:the\s+)?"?(Provider|Vendor|Lessor|Licensor|Supplier|Customer|Client|Subscriber|Lessee|Licensee)"?\)/g;

const DATE =
  /(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/;

const MONTH_INDEX: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const AMOUNT = /(INR|USD|Rs\.?|₹)\s*([\d][\d,]*(?:\.\d{1,2})?)/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export interface PagesExtraction {
  facts: ContractFact[];
  quarantine: QuarantineFlag | null;
  extractor: string;
}

function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Page text keeps its line breaks so headings, running headers and footers can
 * be removed before sentences are cut. Layout headings are rendered in caps.
 */
export function bodyText(page: string): string {
  return page
    .split('\n')
    .map((line) => norm(line).replace(/^>\s*/, ''))
    .filter((line) => {
      if (!line) return false;
      if (/^executed copy\b.*$/i.test(line)) return false;
      if (/^page \d+$/i.test(line)) return false;
      const caps = line.replace(/[^A-Za-z]/g, '');
      return !(line.length <= 70 && caps.length >= 3 && caps === caps.toUpperCase());
    })
    .join(' ');
}

function sentences(page: string): string[] {
  return bodyText(page)
    .split(/(?<=[.!?])\s+(?=[A-Z0-9(])/)
    .map(norm)
    .filter((s) => s.length > 0);
}

function toNumber(word: string): number | null {
  const w = word.toLowerCase();
  if (WORD_NUM[w] !== undefined) return WORD_NUM[w]!;
  const [a, b] = w.split('-');
  if (a && b && WORD_NUM[a] !== undefined && WORD_NUM[b] !== undefined) {
    return WORD_NUM[a]! + WORD_NUM[b]!;
  }
  return null;
}

function isoDate(day: string, month: string, year: string): string | null {
  const m = MONTH_INDEX[month.toLowerCase()];
  if (!m) return null;
  const d = Number(day);
  const y = Number(year);
  if (!Number.isInteger(d) || d < 1 || d > 31) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

interface Hit {
  page: number;
  sentence: string;
}

function scan(pages: string[], test: (sentence: string) => boolean): Hit[] {
  const hits: Hit[] = [];
  pages.forEach((page, index) => {
    for (const sentence of sentences(page)) {
      if (test(sentence)) hits.push({ page: index + 1, sentence });
    }
  });
  return hits;
}

class Collector {
  private facts: ContractFact[] = [];
  private perField = new Map<string, number>();
  private once = new Set<string>();

  constructor(private contractId: string) {}

  add(field: FactField, value: FactValue, hit: Hit, confidence: number): void {
    const index = this.perField.get(field) ?? 0;
    this.perField.set(field, index + 1);
    this.facts.push({
      id: `${this.contractId}_${field}_${index}`,
      contractId: this.contractId,
      field,
      value,
      page: hit.page,
      quote: hit.sentence.slice(0, 400),
      confidence,
      extractor: 'pdf-text-rules',
    });
  }

  /** Single-value fields keep their first grounded claim. */
  addOnce(field: FactField, value: FactValue, hit: Hit, confidence: number): void {
    if (this.once.has(field)) return;
    this.once.add(field);
    this.add(field, value, hit, confidence);
  }

  all(): ContractFact[] {
    return this.facts;
  }
}

export function quarantineForPages(pages: string[]): QuarantineFlag | null {
  for (let i = 0; i < pages.length; i += 1) {
    const flag = scanForInjection(pages[i]!);
    if (flag) return { ...flag, page: flag.page ?? i + 1 };
  }
  return null;
}

export function extractPages(
  contractId: string,
  pages: string[],
  title?: string | null,
): PagesExtraction {
  const c = new Collector(contractId);
  const docTitle = title ? norm(title) : null;
  const text = docTitle
    ? pages.map((page) => page.split('\n').filter((line) => norm(line) !== docTitle).join('\n'))
    : pages;

  // Parties
  text.forEach((page, index) => {
    for (const sentence of sentences(page)) {
      PARTIES.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = PARTIES.exec(sentence)) !== null) {
        const name = norm(match[1] ?? '');
        const role = (match[2] ?? '').toLowerCase();
        if (!name) continue;
        const hit = { page: index + 1, sentence };
        if (VENDOR_ROLES.has(role)) c.addOnce('vendor_name', name, hit, 0.96);
        else if (CUSTOMER_ROLES.has(role)) c.addOnce('customer_name', name, hit, 0.94);
      }
    }
  });

  if (!c.all().some((f) => f.field === 'vendor_name') && title) {
    const tail = title.split(/\s+[—–-]\s+/).pop()?.trim();
    if (tail && tail.length >= 3) {
      c.addOnce('vendor_name', tail, { page: 1, sentence: title }, 0.85);
    }
  }

  // Effective date
  const dateHit = scan(text, (s) => /effective|commence|commencement|start|takes effect/i.test(s) && DATE.test(s))[0];
  if (dateHit) {
    const m = DATE.exec(dateHit.sentence);
    if (m) {
      const iso = isoDate(m[1]!, m[2]!, m[3]!);
      if (iso) c.addOnce('effective_date', iso, dateHit, 0.96);
    }
  }

  // Term length: the first "(n) months" claim that is not about renewals.
  const termHit = scan(text, (s) => /\((\d+)\)\s*months?/i.test(s) && /term|period/i.test(s) && !/successive|further|equal|like|renew/i.test(s))[0];
  if (termHit) {
    const m = /\((\d+)\)\s*months?/i.exec(termHit.sentence);
    if (m) c.addOnce('term_months', Number(m[1]), termHit, 0.95);
  }

  // Renewal cadence and type
  const renewalHit = scan(text, (s) => /(successive|further|equal|like)\b[^.]{0,40}?\((\d+)\)\s*months?/i.test(s))[0];
  if (renewalHit) {
    const m = /(?:successive|further|equal|like)\b[^.]{0,40}?\((\d+)\)\s*months?/i.exec(renewalHit.sentence);
    if (m) c.addOnce('renewal_term_months', Number(m[1]), renewalHit, 0.93);
  }

  const autoHit = scan(text, (s) =>
    /renew/i.test(s) &&
    /(automatic|automatically|deemed renewed|stand renewed|shall renew for a further term|renew for a further term)/i.test(s),
  )[0];
  if (autoHit) c.addOnce('renewal_type', 'auto', autoHit, 0.94);

  // Notice period: every grounded mention, because two of them is a conflict.
  for (const hit of scan(text, (s) => /notice/i.test(s) && /\bdays?\b/i.test(s))) {
    const m = /(?:([A-Za-z]+(?:-[A-Za-z]+)?)\s*)?\((\d+)\)\s*days?/i.exec(hit.sentence);
    let value: number | null = m ? Number(m[2]) : null;
    if (value === null) {
      const plain = /([A-Za-z]+(?:-[A-Za-z]+)?|\d+)\s+days?/i.exec(hit.sentence);
      value = plain ? (/\d+/.test(plain[1]!) ? Number(plain[1]) : toNumber(plain[1]!)) : null;
    }
    if (value !== null && Number.isFinite(value) && value >= 0) {
      c.add('notice_days', value, hit, 0.94);
    }
  }

  // Notice channel
  const methodHit = scan(text, (s) => /notice/i.test(s) && /e-?mailed?\b|by email|via email|email to/i.test(s))[0];
  if (methodHit) c.addOnce('notice_method', 'email', methodHit, 0.92);

  // Notice address: first email in reading order.
  const emailHit = scan(text, (s) => EMAIL.test(s))[0];
  if (emailHit) {
    const m = EMAIL.exec(emailHit.sentence);
    if (m) c.addOnce('vendor_notice_email', m[0].toLowerCase(), emailHit, 0.95);
  }

  // Annual value and currency
  const valueHit = scan(text, (s) => AMOUNT.test(s) && /fee|rent|charge|subscription|licence|license|price|annual|per annum/i.test(s))[0];
  if (valueHit) {
    const m = AMOUNT.exec(valueHit.sentence);
    if (m) {
      const major = Number((m[2] ?? '').replace(/,/g, ''));
      if (Number.isFinite(major) && major > 0) {
        const monthly = /monthly\s+(rent|fee|charge)/i.test(valueHit.sentence);
        c.addOnce('annual_value_minor', Math.round(major * (monthly ? 12 : 1) * 100), valueHit, monthly ? 0.9 : 0.94);
      }
    }
  }

  const currencyHit =
    scan(text, (s) => /\((INR|USD)\)/.test(s))[0] ??
    scan(text, (s) => /Indian Rupees|United States Dollars/.test(s))[0] ??
    scan(text, (s) => /\b(INR|USD)\b/.test(s))[0];
  if (currencyHit) {
    const m = /\((INR|USD)\)/.exec(currencyHit.sentence) ?? /(INR|USD)/.exec(currencyHit.sentence);
    if (m) c.addOnce('currency', m[1]!.toUpperCase(), currencyHit, 0.96);
  }

  return {
    facts: c.all(),
    quarantine: quarantineForPages(text),
    extractor: 'pdf-text-rules',
  };
}
