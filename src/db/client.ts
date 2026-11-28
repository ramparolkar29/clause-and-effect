import { createClient, type Client } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const DEFAULT_URL = 'file:./data/app.db';

let singleton: Client | null = null;

export function databaseUrl(): string {
  return process.env.DATABASE_URL ?? DEFAULT_URL;
}

export function db(): Client {
  if (!singleton) {
    const url = databaseUrl();
    if (url.startsWith('file:')) {
      mkdirSync(dirname(resolve(url.slice('file:'.length))), { recursive: true });
    }
    singleton = createClient({
      url,
      authToken: process.env.DATABASE_AUTH_TOKEN,
    });
  }
  return singleton;
}

export async function closeDb(): Promise<void> {
  singleton?.close();
  singleton = null;
}
