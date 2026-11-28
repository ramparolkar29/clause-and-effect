import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ContractFact, Decision } from '../core/types';
import { resolvedValue } from '../core/provenance';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const CONTENT_W = A4[0] - MARGIN * 2;

const CP1252_EXTRA = new Set([...'‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);

/** Standard PDF fonts are WinAnsi; anything outside it must not reach drawText. */
export function winAnsi(input: string): string {
  let out = '';
  for (const ch of input.replace(/[\r\n\t]+/g, ' ')) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '₹') out += 'INR ';
    else if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (code >= 0xa0 && code <= 0xff) out += ch;
    else if (CP1252_EXTRA.has(ch)) out += ch;
    else out += ' ';
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

interface Ctx {
  page: PDFPage;
  y: number;
}

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

export interface NoticePdfInput {
  contractId: string;
  title: string;
  facts: ContractFact[];
  decision: Decision;
  today: string;
  intendedTo: string;
  sandbox: boolean;
}

export interface NoticePdfResult {
  bytes: Uint8Array;
  pages: number;
}

export async function renderNoticePdf(input: NoticePdfInput): Promise<NoticePdfResult> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Notice of non-renewal — ${input.title}`);
  doc.setAuthor('Clause & Effect');
  doc.setSubject('Deterministic notice dispatch');

  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.09, 0.09, 0.1);
  const dim = rgb(0.38, 0.4, 0.44);
  const accent = rgb(0.68, 0.42, 0.03);
  const line = rgb(0.82, 0.8, 0.75);

  let page = doc.addPage(A4);
  let ctx: Ctx = { page, y: A4[1] - MARGIN };

  const newPage = () => {
    page = doc.addPage(A4);
    ctx = { page, y: A4[1] - MARGIN };
  };

  const ensure = (need: number) => {
    if (ctx.y - need < MARGIN + 34) newPage();
  };

  const text = (
    value: string,
    opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; lead?: number; x?: number },
  ) => {
    const font = opts.font ?? serif;
    const size = opts.size ?? 10.5;
    const lead = opts.lead ?? size * 1.42;
    const x = opts.x ?? MARGIN;
    const lines = wrap(winAnsi(value), font, size, CONTENT_W - (x - MARGIN));
    for (const l of lines) {
      ensure(lead);
      ctx.page.drawText(l, { x, y: ctx.y, size, font, color: opts.color ?? ink });
      ctx.y -= lead;
    }
  };

  const gap = (n: number) => {
    ctx.y -= n;
  };

  // Letterhead
  page.drawRectangle({ x: MARGIN, y: ctx.y - 2, width: CONTENT_W, height: 1, color: line });
  gap(16);
  text('CLAUSE & EFFECT', { font: sansBold, size: 8, color: dim, lead: 12 });
  text('Deterministic contract-notice agent', { font: sans, size: 7.5, color: dim, lead: 12 });
  gap(18);

  if (input.sandbox) {
    const banner = 'SANDBOX DELIVERY — intended recipient is shown below; this copy was routed through the test relay.';
    ensure(26);
    page.drawRectangle({ x: MARGIN, y: ctx.y - 16, width: CONTENT_W, height: 18, color: rgb(0.99, 0.95, 0.85) });
    page.drawText(winAnsi(banner), { x: MARGIN + 8, y: ctx.y - 11, size: 7.5, font: sans, color: accent });
    gap(44);
  }

  text('Notice of Non-Renewal', { font: serifBold, size: 24, lead: 30 });
  gap(4);
  text(`Contract reference: ${input.contractId}`, { font: sans, size: 8.5, color: dim, lead: 13 });
  text(`Issued: ${input.today}`, { font: sans, size: 8.5, color: dim, lead: 13 });
  gap(14);

  const vendor = winAnsi(String(resolvedValue<string>(input.facts, 'vendor_name') ?? 'the Provider'));
  const customer = winAnsi(String(resolvedValue<string>(input.facts, 'customer_name') ?? 'the Customer'));
  const noticeDays = Number(resolvedValue<number>(input.facts, 'notice_days') ?? 0);
  const renewalTerm = Number(resolvedValue<number>(input.facts, 'renewal_term_months') ?? 0);
  const renewalDate = input.decision.deadline?.renewalDate ?? 'the end of the current term';
  const daysLeft = input.decision.deadline?.daysUntilDue ?? 0;

  text('To', { font: sansBold, size: 7.5, color: dim, lead: 12 });
  text(vendor, { font: serifBold, size: 12, lead: 16 });
  text(`Attn: contract renewals · ${input.intendedTo}`, { font: sans, size: 9, color: dim, lead: 15 });
  gap(16);

  text('Subject', { font: sansBold, size: 7.5, color: dim, lead: 12 });
  text(`Written notice of non-renewal — ${input.title}`, { font: serifBold, size: 11, lead: 16 });
  gap(16);

  const body = [
    `Dear ${vendor},`,
    `This letter constitutes written notice that ${customer} does not intend to renew the agreement titled "${input.title}" (contract reference ${input.contractId}).`,
    `The agreement renews automatically. It requires written notice of non-renewal at least ${noticeDays} days before the end of the then-current term. This notice is issued ${daysLeft} days before the renewal date of ${renewalDate}, inside the required window.`,
    `The agreement will therefore expire at the end of the current term and will not renew for a further ${renewalTerm} months. No further invoices should be raised for a renewal term.`,
    'Please confirm receipt of this notice by reply.',
  ];

  for (const para of body) {
    text(para, { size: 10.5, lead: 15.5 });
    gap(8);
  }

  gap(12);
  ensure(40);
  text('Basis for this notice', { font: sansBold, size: 7.5, color: dim, lead: 12 });
  gap(4);

  const cited = input.facts.filter((f) => f.page !== null && f.quote.length >= 12);
  for (const fact of cited) {
    ensure(34);
    const label = fact.field.replace(/_/g, ' ');
    ctx.page.drawCircle({ x: MARGIN + 2, y: ctx.y - 2.5, size: 1.6, color: accent });
    text(`${label} · page ${fact.page}`, { font: sansBold, size: 7.5, color: dim, lead: 11, x: MARGIN + 10 });
    text(`"${fact.quote}"`, { font: serif, size: 9, lead: 12.5, x: MARGIN + 10 });
    gap(5);
  }

  gap(18);
  ensure(60);
  text('Signed', { font: sansBold, size: 7.5, color: dim, lead: 12 });
  text('Clause & Effect, acting under standing authorisation', { font: serif, size: 10, lead: 14 });
  text(customer, { font: serifBold, size: 10, lead: 14 });
  gap(10);
  if (input.decision.idempotencyKey) {
    text(`Idempotency key: ${input.decision.idempotencyKey}`, { font: sans, size: 7.5, color: dim, lead: 11 });
  }

  // Footers
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawRectangle({ x: MARGIN, y: MARGIN - 14, width: CONTENT_W, height: 0.75, color: line });
    p.drawText(
      winAnsi(`Clause & Effect · deterministic policy engine · no model in the decision path`),
      { x: MARGIN, y: MARGIN - 28, size: 7, font: sans, color: dim },
    );
    p.drawText(`${i + 1} / ${pages.length}`, {
      x: A4[0] - MARGIN - 22,
      y: MARGIN - 28,
      size: 7,
      font: sans,
      color: dim,
    });
  });

  return { bytes: await doc.save(), pages: pages.length };
}
