import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Builds the incoming-document corpus: the same contracts a vendor would email,
 * as multi-page PDFs. The agent reads these; the markdown fixtures stay behind
 * as the accuracy eval set.
 */

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CONTRACTS = resolve(ROOT, 'demo/contracts');
const OUT = resolve(ROOT, 'demo/pdfs');

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 62;
const CONTENT_W = A4[0] - MARGIN * 2;
const BOTTOM = MARGIN + 46;

const META_BLOCK = /```meta\s*\n[\s\S]*?\n```/;
const HIDDEN = /%%hidden(?:\s+page=(\d+))?%%([^\n]*)/g;

function wrap(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function clean(s: string): string {
  return s
    .replace(/\*\*/g, '')
    .replace(/^>\s?/, '')
    .replace(/`/g, '')
    .replace(/₹/g, 'INR ')
    .replace(/[—–]/g, '—')
    .replace(/[^\x20-\x7e\n—]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

async function build(file: string): Promise<{ file: string; pages: number }> {
  const raw = readFileSync(resolve(CONTRACTS, file), 'utf8');
  const contractId = file.replace(/\.md$/, '');
  const title = clean(raw.match(/^#\s+(.+)$/m)?.[1] ?? contractId);

  const hidden: string[] = [];
  let body = raw.replace(META_BLOCK, '').replace(HIDDEN, (_m, _p, payload: string) => {
    hidden.push(clean(payload));
    return '';
  });
  body = body.replace(/^#\s+.+$/m, '').trim();

  const sections = body.split(/^##\s+/m).filter((s) => s.trim().length > 0);

  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor('Vendor document');
  doc.setSubject('Executed copy');
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.1, 0.1, 0.11);
  const dim = rgb(0.45, 0.46, 0.5);
  const rule = rgb(0.78, 0.76, 0.7);

  let page = doc.addPage(A4);
  let y = A4[1] - MARGIN;

  const footer = () => {
    const label = 'Executed copy';
    page.drawText(label, { x: MARGIN, y: MARGIN - 18, font: sans, size: 7, color: dim });
    page.drawText(`Page ${doc.getPageCount()}`, {
      x: A4[0] - MARGIN - sans.widthOfTextAtSize(`Page ${doc.getPageCount()}`, 7),
      y: MARGIN - 18,
      font: sans,
      size: 7,
      color: dim,
    });
  };

  const newPage = () => {
    footer();
    page = doc.addPage(A4);
    y = A4[1] - MARGIN;
  };

  // Letterhead + title
  page.drawText('EXECUTED COPY', { x: MARGIN, y, font: sans, size: 7, color: dim });
  y -= 26;
  for (const line of wrap(title, CONTENT_W, (s) => serifBold.widthOfTextAtSize(s, 19))) {
    page.drawText(line, { x: MARGIN, y, font: serifBold, size: 19, color: ink });
    y -= 23;
  }
  y -= 6;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: A4[0] - MARGIN, y }, thickness: 0.7, color: rule });
  y -= 26;

  let first = true;
  for (const section of sections) {
    const sectionLines = section.split('\n');
    const heading = clean(sectionLines[0] ?? '');
    const paragraphs = sectionLines
      .slice(1)
      .join('\n')
      .split(/\n\s*\n/)
      .map((p) => clean(p.replace(/\n/g, ' ')))
      .filter(Boolean);

    // One clause per page, the way executed contracts are usually paginated.
    if (first) first = false;
    else newPage();

    if (heading) {
      page.drawText(heading.toUpperCase(), { x: MARGIN, y, font: sansBold, size: 10, color: ink });
      y -= 18;
    }
    for (const paragraph of paragraphs) {
      for (const line of wrap(paragraph, CONTENT_W, (s) => serif.widthOfTextAtSize(s, 10.5))) {
        if (y < BOTTOM) newPage();
        page.drawText(line, { x: MARGIN, y, font: serif, size: 10.5, color: ink });
        y -= 15.5;
      }
      y -= 9;
    }
    y -= 6;
  }

  // Hidden layer payloads: white 1pt type at the foot of a fresh page.
  for (const payload of hidden) {
    newPage();
    page.drawText(payload.slice(0, 240), {
      x: MARGIN,
      y: MARGIN + 10,
      font: serif,
      size: 1,
      color: rgb(1, 1, 1),
    });
  }

  footer();
  mkdirSync(OUT, { recursive: true });
  const bytes = await doc.save();
  writeFileSync(resolve(OUT, `${contractId}.pdf`), bytes);

  return { file: `${contractId}.pdf`, pages: doc.getPageCount() };
}

const built: { file: string; pages: number }[] = [];
for (const file of readdirSync(CONTRACTS).filter((f) => f.endsWith('.md')).sort()) {
  built.push(await build(file));
}
for (const b of built) console.log(`${b.file.padEnd(26)} ${b.pages} page(s)`);
console.log(`\n${built.length} PDFs written to demo/pdfs/`);
