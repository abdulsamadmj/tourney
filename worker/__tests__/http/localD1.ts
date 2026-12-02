/**
 * Direct SQL on the API tests' local D1 (the `--persist-to` dir globalSetup created), for state no
 * endpoint exposes yet (platform settings before the console API, rows that must NOT exist, Google
 * tokens at rest). Same mechanism as e2e/lib/db.ts: `wrangler d1 execute --local` while wrangler dev
 * runs on the same files.
 *
 * globalSetup does not provide the persist dir, so it is found by content: the temp dir whose
 * fixtures.sql holds this run's fixture ids (unique UUIDs; other sessions' runs have their own).
 * Slow (one wrangler process per call, ~1-2 s): batch statements into one call where possible.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixtures } from './harness';

const ROOT = resolve(import.meta.dirname, '../../..');
const WRANGLER = join(ROOT, 'node_modules/.bin/wrangler');
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };

let persist: string | null = null;

/** The `--persist-to` directory of this run's Worker. */
export function persistDir(): string {
  if (persist) return persist;
  const base = tmpdir();
  for (const d of readdirSync(base)) {
    if (!d.startsWith('tourney-api-')) continue;
    try {
      if (readFileSync(join(base, d, 'fixtures.sql'), 'utf8').includes(fixtures.A.userId)) return (persist = join(base, d, 'state'));
    } catch {
      // not ours or already removed
    }
  }
  throw new Error(`no ${base}/tourney-api-*/fixtures.sql with this run's fixtures`);
}

/** Runs `command` (one or more statements); rows of the last statement. */
export function sql<T = Record<string, unknown>>(command: string): T[] {
  const out = execFileSync(WRANGLER, ['d1', 'execute', 'tourney', '--local', '--persist-to', persistDir(), '--yes', '--json', '--command', command], {
    cwd: ROOT,
    env: ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  }).toString();
  const parsed = JSON.parse(out.slice(out.indexOf('['))) as { results: T[] }[];
  return parsed[parsed.length - 1]?.results ?? [];
}

/** SQL string literal. */
export const lit = (v: string | number | null): string => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

/** Upserts platform settings (JSON values), e.g. { google_signin: 'on' }; null deletes the row (default). */
export function setSettings(values: Record<string, string | number | null>): void {
  const stmts = Object.entries(values).map(([k, v]) =>
    v === null
      ? `DELETE FROM platform_settings WHERE key = ${lit(k)};`
      : `INSERT INTO platform_settings (key, value) VALUES (${lit(k)}, ${lit(JSON.stringify(v))}) ON CONFLICT (key) DO UPDATE SET value = excluded.value;`,
  );
  sql(stmts.join('\n'));
}
