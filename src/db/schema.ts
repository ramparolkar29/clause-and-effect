import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db } from './client';

let applied = false;

export async function ensureSchema(): Promise<boolean> {
  if (applied) return true;
  try {
    const sql = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
    await db().executeMultiple(sql);
    applied = true;
    return true;
  } catch {
    return false;
  }
}
