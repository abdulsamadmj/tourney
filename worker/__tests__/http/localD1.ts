/**
 * Direct SQL on the API tests' local D1 (the `--persist-to` dir globalSetup created), for state no
 * endpoint exposes yet (platform settings before the console API, rows that must NOT exist, Google
 * tokens at rest). Same mechanism as e2e/lib/db.ts: `wrangler d1 execute --local` while wrangler dev
 * runs on the same files.
 *
 * The persist dir comes from globalSetup (`inject('apiPersist')`).
 * Slow (one wrangler process per call, ~1-2 s): batch statements into one call where possible.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { inject } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const WRANGLER = join(ROOT, 'node_modules/.bin/wrangler');
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };

/** The `--persist-to` directory of this run's Worker. */
export function persistDir(): string {
  const dir = inject('apiPersist');
  if (!dir) throw new Error('globalSetup did not provide apiPersist');
  return dir;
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

/**
 * Upserts platform settings (JSON values), e.g. { signup_mode: 'invite' }; null deletes the row
 * (default). The fixtures switch google_signin on: restore it with 'on', not null (null means off).
 */
export function setSettings(values: Record<string, string | number | null>): void {
  const stmts = Object.entries(values).map(([k, v]) =>
    v === null
      ? `DELETE FROM platform_settings WHERE key = ${lit(k)};`
      : `INSERT INTO platform_settings (key, value) VALUES (${lit(k)}, ${lit(JSON.stringify(v))}) ON CONFLICT (key) DO UPDATE SET value = excluded.value;`,
  );
  sql(stmts.join('\n'));
}

/** An organiser account with no sign-in method (a pre-0008 password account, or a lost Google account). Returns its id and email. */
export function lockedOutOrganiser(label: string): { userId: string; email: string } {
  const userId = crypto.randomUUID();
  const email = `${label}-${userId.slice(0, 8)}@locked.example`;
  const at = new Date().toISOString();
  sql(
    `INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at) VALUES (${lit(userId)}, ${lit(email)}, '!no-password', ${lit(label)}, ${lit(at)}, ${lit(at)});
     INSERT INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES (${lit(userId)}, ${lit(label)}, ${lit(email)}, 'admin', ${lit(at)}, ${lit(at)});`,
  );
  return { userId, email };
}

/**
 * Mints a recovery link token for `email` by running the SQL of `node scripts/cf-platform.ts
 * recovery-link <email>` on this D1 (the real operator path). Returns the token from the printed
 * link ('' when the script refused).
 */
export function mintRecoveryToken(email: string): string {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/cf-platform.ts'), 'recovery-link', email, 'http://127.0.0.1'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`cf-platform recovery-link failed: ${r.stderr}`);
  sql(r.stdout);
  return /\/recover#([A-Za-z0-9_-]{43})/.exec(r.stderr)?.[1] ?? '';
}
