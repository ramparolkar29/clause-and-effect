import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPages } from '../adapters/extract/rules';
import { readPdfDocument } from '../adapters/pdf-read';
import { db } from '../db/client';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Contracts arrive as PDFs dropped into this folder; no mail credentials involved. */
export function inboxDir(): string {
  return resolve(ROOT, process.env.CE_INBOX_DIR ?? 'inbox');
}

export interface IngestResult {
  file: string;
  id: string | null;
  status: 'ingested' | 'duplicate' | 'error';
  facts?: number;
  error?: string;
}

export function slugFor(file: string): string {
  const base = basename(file)
    .replace(/\.pdf$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return base || 'contract';
}

export function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function relativeToRoot(absPath: string): string {
  return relative(ROOT, absPath).split(sep).join('/');
}

async function takenIds(): Promise<Set<string>> {
  const rows = await db().execute('SELECT id FROM contracts');
  return new Set(rows.rows.map((r) => String(r.id)));
}

async function ingestOne(absPath: string): Promise<IngestResult> {
  const file = basename(absPath);
  try {
    const bytes = readFileSync(absPath);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const dup = await db().execute({
      sql: 'SELECT id FROM contracts WHERE source_sha256 = ?',
      args: [sha],
    });
    if (dup.rows.length > 0) {
      return { file, id: String(dup.rows[0]!.id), status: 'duplicate' };
    }

    const pdf = await readPdfDocument(bytes);
    const id = uniqueId(slugFor(file), await takenIds());
    const extraction = extractPages(id, pdf.pages, pdf.title);
    const title = (pdf.title ?? id).trim();
    const vendor = String(extraction.facts.find((f) => f.field === 'vendor_name')?.value ?? 'unknown');
    const sourcePath = relativeToRoot(absPath);
    const now = new Date().toISOString();

    await db().execute({
      sql: `INSERT OR REPLACE INTO contracts (id, title, vendor, source_path, source_sha256, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      args: [id, title, vendor, sourcePath, sha, now],
    });

    for (const f of extraction.facts) {
      await db().execute({
        sql: `INSERT OR REPLACE INTO contract_facts
              (id, contract_id, field, value_json, page, quote, confidence, extractor, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [f.id, id, f.field, JSON.stringify(f.value), f.page, f.quote, f.confidence, f.extractor, now],
      });
    }

    return { file, id, status: 'ingested', facts: extraction.facts.length };
  } catch (err) {
    return { file, id: null, status: 'error', error: (err as Error).message };
  }
}

/** Scans the inbox once and ingests every PDF it hasn't seen before. */
export async function ingestInbox(): Promise<IngestResult[]> {
  const dir = inboxDir();
  mkdirSync(dir, { recursive: true });
  const files = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.pdf') && !f.startsWith('.'))
    .sort();

  const out: IngestResult[] = [];
  for (const file of files) out.push(await ingestOne(resolve(dir, file)));
  return out;
}
