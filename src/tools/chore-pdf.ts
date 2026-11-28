import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ContractFact } from '../core/types';
import { resolvedValue } from '../core/provenance';
import { winAnsi, wrap } from './pdf';
import { artifactRows, artifactTitle, partyLines, type Row } from './sandbox';
import type { ChoreArtifactInput } from './sandbox';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const CONTENT_W = A4[0] - MARGIN * 2;

interface Ctx {
  page: PDFPage;
  y: number;
}

export interface ChorePdfResult {
  bytes: Uint8Array;
  pages: number;
}

const ink = rgb(0.09, 0.09, 0.1);
const dim = rgb(0.38, 0.4, 0.44);
const accent = rgb(0.68, 0.42, 0.03);
const rule = rgb(0.82, 0.8, 0.75);
const greenInk = rgb(0.16, 0.45, 0.3);

/** Paper for the non-renewal lanes: same letterhead, different instrument. */
export async function renderChorePdf(input: ChoreArtifactInput): Promise<ChorePdfResult> {
  const doc = await PDFDocument.create();
  const title = artifactTitle(input.plan.tool);
  doc.setTitle(`${title.heading} — ${input.title}`);
  doc.setAuthor('Clause & Effect');
  doc.setSubject('Deterministic life-admin action');

  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);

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
    for (const l of wrap(winAnsi(value), font, size, CONTENT_W - (x - MARGIN))) {
      ensure(lead);
      ctx.page.drawText(l, { x, y: ctx.y, size, font, color: opts.color ?? ink });
      ctx.y -= lead;
    }
  };
  const gap = (n: number) => {
    ctx.y -= n;
  };

  page.drawRectangle({ x: MARGIN, y: ctx.y - 2, width: CONTENT_W, height: 1, color: rule });
  gap(16);
  text('CLAUSE & EFFECT', { font: sansBold, size: 8, color: dim, lead: 12 });
  text('Deterministic contract-notice agent', { font: sans, size: 7.5, color: dim, lead: 12 });
  gap(18);

  const banner = input.receipt
    ? input.sandbox
      ? 'SANDBOX — this action was simulated. No vendor was contacted and no money moved.'
      : 'DISPATCHED — action executed under recorded human approval.'
    : 'DRY RUN — rehearsal copy. No action was taken, nothing was sent or paid.';
  ensure(26);
  page.drawRectangle({
    x: MARGIN,
    y: ctx.y - 16,
    width: CONTENT_W,
    height: 18,
    color: input.receipt && !input.sandbox ? rgb(0.9, 0.96, 0.92) : rgb(0.99, 0.95, 0.85),
  });
  page.drawText(winAnsi(banner), {
    x: MARGIN + 8,
    y: ctx.y - 11,
    size: 7.5,
    font: sans,
    color: input.receipt && !input.sandbox ? greenInk : accent,
  });
  gap(44);

  text(title.heading, { font: serifBold, size: 24, lead: 30 });
  gap(2);
  text(title.kicker, { font: sans, size: 9, color: dim, lead: 13 });
  gap(6);
  text(`Reference: ${input.contractId}`, { font: sans, size: 8.5, color: dim, lead: 13 });
  text(`Prepared: ${input.today}`, { font: sans, size: 8.5, color: dim, lead: 13 });
  gap(16);

  const { payee, customer } = partyLines(input.facts);
  text('For', { font: sansBold, size: 7.5, color: dim, lead: 12 });
  text(payee, { font: serifBold, size: 12, lead: 16 });
  text(`On behalf of ${customer}`, { font: sans, size: 9, color: dim, lead: 15 });
  gap(16);

  text(input.plan.summary, { font: serif, size: 10.5, lead: 15 });
  gap(14);

  const table = artifactRows(input.plan);
  ensure(30);
  text(table.heading, { font: sansBold, size: 7.5, color: dim, lead: 12 });
  gap(4);
  for (const [label, value] of table.rows as Row[]) {
    ensure(18);
    const y0 = ctx.y;
    ctx.page.drawText(winAnsi(label), { x: MARGIN, y: y0, size: 9, font: sans, color: dim });
    for (const l of wrap(winAnsi(value), serif, 10, CONTENT_W - 170)) {
      ctx.page.drawText(l, { x: MARGIN + 170, y: ctx.y, size: 10, font: serif, color: ink });
      ctx.y -= 13;
    }
    ctx.y = Math.min(ctx.y, y0 - 17);
    ctx.page.drawRectangle({ x: MARGIN, y: ctx.y + 6, width: CONTENT_W, height: 0.5, color: rule });
  }
  gap(14);

  if (table.body.length > 0) {
    for (const line of table.body) {
      if (!line) {
        gap(7);
        continue;
      }
      text(line, { font: sans, size: 9.5, color: ink, lead: 14 });
    }
    gap(10);
  }

  if (input.receipt) {
    ensure(64);
    const ref = input.receipt;
    page.drawRectangle({ x: MARGIN, y: ctx.y - 40, width: CONTENT_W, height: 46, color: rgb(0.97, 0.965, 0.95) });
    page.drawRectangle({ x: MARGIN, y: ctx.y - 40, width: 3, height: 46, color: accent });
    page.drawText('RECEIPT', { x: MARGIN + 14, y: ctx.y - 4, size: 7.5, font: sansBold, color: dim });
    page.drawText(winAnsi(ref.ref), { x: MARGIN + 14, y: ctx.y - 18, size: 12, font: sansBold, color: ink });
    page.drawText(winAnsi(`${ref.note} · ${ref.at}`), { x: MARGIN + 14, y: ctx.y - 32, size: 8, font: sans, color: dim });
    gap(60);
  }

  const cited = input.facts.filter((f: ContractFact) => f.page !== null && f.quote.length >= 12);
  if (cited.length > 0) {
    ensure(30);
    text('Basis for this action', { font: sansBold, size: 7.5, color: dim, lead: 12 });
    gap(4);
    for (const fact of cited) {
      ensure(30);
      const label = fact.field.replace(/_/g, ' ');
      ctx.page.drawCircle({ x: MARGIN + 2, y: ctx.y - 2.5, size: 1.6, color: accent });
      text(`${label} · page ${fact.page}`, { font: sansBold, size: 7.5, color: dim, lead: 11, x: MARGIN + 10 });
      text(`"${fact.quote}"`, { font: serif, size: 8.5, lead: 12, x: MARGIN + 10 });
      gap(4);
    }
  }

  gap(14);
  ensure(40);
  text('Signed', { font: sansBold, size: 7.5, color: dim, lead: 12 });
  text('Clause & Effect, acting under standing authorisation', { font: serif, size: 10, lead: 14 });
  text(customer, { font: serifBold, size: 10, lead: 14 });

  if (input.decision.idempotencyKey) {
    gap(8);
    text(`Idempotency key: ${input.decision.idempotencyKey}`, { font: sans, size: 7.5, color: dim, lead: 11 });
  }
  const vendorEmail = resolvedValue<string>(input.facts, 'vendor_notice_email');
  if (vendorEmail) {
    text(`Vendor on record: ${String(vendorEmail)}`, { font: sans, size: 7.5, color: dim, lead: 11 });
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawRectangle({ x: MARGIN, y: MARGIN - 14, width: CONTENT_W, height: 0.75, color: rule });
    p.drawText('Clause & Effect · deterministic policy engine · no model in the decision path', {
      x: MARGIN,
      y: MARGIN - 28,
      size: 7,
      font: sans,
      color: dim,
    });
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
