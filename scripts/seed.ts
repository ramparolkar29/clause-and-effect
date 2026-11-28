import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFixture } from '../src/adapters/extract/fixture';
import { extractPages } from '../src/adapters/extract/rules';
import { readPdfDocument } from '../src/adapters/pdf-read';
import { fxForFacts } from '../src/adapters/fx';
import { decide } from '../src/core/policy';
import { sha256 } from '../src/core/ids';
import { hashEvent } from '../src/core/audit';
import { DEFAULT_DEMO_NOW, STANDING_AUTH } from '../src/config';
import { closeDb, db } from '../src/db/client';

const dir = fileURLToPath(new URL('../demo/contracts/', import.meta.url));
const pdfDir = fileURLToPath(new URL('../demo/pdfs/', import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
const now = new Date().toISOString();

for (const file of files) {
  const contractId = file.replace(/\.md$/, '');
  const pdfFile = `${pdfDir}${contractId}.pdf`;

  let title: string;
  let sourcePath: string;
  let sourceSha256: string;
  let pages: number;
  let extraction: ReturnType<typeof extractFixture>;
  let extractor: string;

  if (existsSync(pdfFile)) {
    const bytes = readFileSync(pdfFile);
    const pdf = await readPdfDocument(bytes);
    const ex = extractPages(contractId, pdf.pages, pdf.title);
    extraction = { facts: ex.facts, quarantine: ex.quarantine, expected: null };
    extractor = ex.extractor;
    title = (pdf.title ?? contractId).trim();
    sourcePath = `demo/pdfs/${contractId}.pdf`;
    sourceSha256 = createHash('sha256').update(bytes).digest('hex');
    pages = pdf.pages.length;
  } else {
    const text = readFileSync(dir + file, 'utf8');
    extraction = extractFixture(text, contractId);
    extractor = 'fixture-ground-truth';
    title = (text.match(/^#\s+(.+)$/m)?.[1] ?? basename(file, '.md')).trim();
    sourcePath = `demo/contracts/${file}`;
    sourceSha256 = sha256(text);
    pages = text.split('\n').length;
  }

  const fx = await fxForFacts(extraction.facts);
  const decision = decide({
    contractId,
    facts: extraction.facts,
    quarantine: extraction.quarantine,
    authorization: STANDING_AUTH,
    now: DEFAULT_DEMO_NOW,
    fx,
  });
  const vendor = String(extraction.facts.find((f) => f.field === 'vendor_name')?.value ?? 'unknown');

  await db().execute({
    sql: `INSERT OR REPLACE INTO contracts (id, title, vendor, source_path, source_sha256, status, created_at)
          VALUES (?, ?, ?, ?, ?, 'active', ?)`,
    args: [contractId, title, vendor, sourcePath, sourceSha256, now],
  });

  for (const f of extraction.facts) {
    await db().execute({
      sql: `INSERT OR REPLACE INTO contract_facts
            (id, contract_id, field, value_json, page, quote, confidence, extractor, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [f.id, contractId, f.field, JSON.stringify(f.value), f.page, f.quote, f.confidence, f.extractor, now],
    });
  }

  if (decision.deadline) {
    await db().execute({
      sql: `INSERT OR REPLACE INTO deadlines
            (id, contract_id, renewal_date, notice_due_date, status, days_until_due, computed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        `dl_${contractId}`,
        contractId,
        decision.deadline.renewalDate,
        decision.deadline.noticeDueDate,
        decision.deadline.status,
        decision.deadline.daysUntilDue,
        now,
      ],
    });
  }

  const runId = `run_seed_${contractId}`;
  await db().execute({
    sql: `INSERT OR REPLACE INTO runs (id, contract_id, trigger, lane, status, started_at, ended_at)
          VALUES (?, ?, 'seed', 'demo', 'completed', ?, ?)`,
    args: [runId, contractId, now, now],
  });

  const events = [
    { type: 'contract.ingested', payload: { path: sourcePath, pages, sha256: sourceSha256.slice(0, 16) } },
    { type: 'facts.extracted', payload: { count: extraction.facts.length, extractor } },
    { type: 'decision.computed', payload: { kind: decision.kind, reasons: decision.reasons.map((r) => r.code) } },
    { type: 'audit.verified', payload: { chain: 'ok' } },
  ];

  let prevHash = '0'.repeat(64);
  for (let i = 0; i < events.length; i += 1) {
    const e = events[i]!;
    const draft = {
      id: `evt_${String(i).padStart(6, '0')}`,
      seq: i,
      prevHash,
      ts: now,
      actor: 'agent',
      type: e.type,
      payload: e.payload,
    };
    const hash = hashEvent(draft);
    await db().execute({
      sql: `INSERT OR REPLACE INTO events (id, run_id, seq, ts, actor, type, payload_json, prev_hash, hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [draft.id, runId, draft.seq, draft.ts, draft.actor, draft.type, JSON.stringify(e.payload), draft.prevHash, hash],
    });
    prevHash = hash;
  }

  console.log(`${contractId.padEnd(22)} ${decision.kind}`);
}

const count = await db().execute('SELECT COUNT(*) AS n FROM contracts');
console.log(`\nseeded ${count.rows[0]?.n} contracts into ${process.env.DATABASE_URL ?? 'file:./data/app.db'}`);
await closeDb();
