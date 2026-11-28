import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db } from '../src/db/client';

const schemaPath = fileURLToPath(new URL('../src/db/schema.sql', import.meta.url));
const sql = readFileSync(schemaPath, 'utf8');

await db().executeMultiple(sql);
console.log(`schema applied to ${process.env.DATABASE_URL ?? 'file:./data/app.db'}`);
