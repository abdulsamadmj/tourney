/**
 * Global setup for `npm run test:api` (vitest.api.config.ts):
 *   1. builds a fresh local D1 in a temp persist dir the way production got there: 0001-0020 by
 *      hand (recorded in d1_migrations), production-shaped captain rows in the 0020 shape
 *      (fixtures.ts buildProductionFixtures, the 0020 backfill included), the 0021 preflight, then
 *      `wrangler d1 migrations apply` (0021 and anything after), then the 0021 checks: the API
 *      tests run on a database that went through 0021 (playersOnlyCaptains.api.ts asserts both);
 *   2. writes the fixture rows (fixtures.ts) with `wrangler d1 execute --file`;
 *   3. starts the fake Google (fakeGoogle.ts), the fake myinstants (fakeMyinstants.ts, MYINSTANTS_BASE),
 *      the fake Browser Run (fakeRenderer.ts, OG_RENDER_MOCK) and `wrangler dev --local` on a free port with
 *      RATE_LIMITS=off, a test BETTER_AUTH_SECRET, test Google client keys, GOOGLE_OAUTH_MOCK and
 *      STORAGE_TEST_LOOPBACK=on (tenant buckets on a local fake S3, worker/storage/loopback.ts);
 *   4. waits for GET /api/auth/me, then provides the base URL, fixtures, fake Google URL, the
 *      auth secret and the D1 persist dir (localD1.ts) to the tests;
 * and on teardown kills the wrangler process group it started, stops the fake Google and removes
 * the temp dir (and the stand-in dist/index.html when it placed one). Never touches the shared
 * .wrangler/ state. Ports: API_PORT, API_INSPECTOR_PORT and API_GOOGLE_PORT if set, else free ones.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TestProject } from 'vitest/node';
import { FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, startFakeGoogle } from './fakeGoogle';
import { startFakeMyinstants } from './fakeMyinstants';
import { startFakeRenderer } from './fakeRenderer';
import { buildFixtures, buildProductionFixtures, type Fixtures, type ProductionFixtures } from './fixtures';
import { readdirSync } from 'node:fs';

declare module 'vitest' {
  export interface ProvidedContext {
    apiBase: string;
    apiFixtures: Fixtures;
    googleBase: string;
    authSecret: string;
    /** `--persist-to` dir of the Worker's local D1 (worker/__tests__/http/localD1.ts). */
    apiPersist: string;
    /** Base URL of the fake myinstants (MYINSTANTS_BASE of the Worker). */
    myinstantsBase: string;
    /** Base URL of the fake Browser Run (OG_RENDER_MOCK of the Worker), with its /__mode and /__calls controls. */
    renderBase: string;
    /** The production-shaped rows 0021 migrated, and what its preflight and checks printed (results per statement). */
    apiProduction: ProductionFixtures;
    apiMigration0021: { preflight: Record<string, unknown>[][]; checks: Record<string, unknown>[][]; applied: string };
  }
}

const ROOT = resolve(import.meta.dirname, '../../..');
const WRANGLER = join(ROOT, 'node_modules/.bin/wrangler');
const RESERVED_PORTS = new Set([8000, 8081, 4321, 5432]);
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => (port && !RESERVED_PORTS.has(port) ? ok(port) : freePort().then(ok, fail)));
    });
  });
}

function wrangler(args: string[]): string {
  try {
    return execFileSync(WRANGLER, args, { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer; message: string };
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed: ${err.stderr?.toString() || err.stdout?.toString() || err.message}`);
  }
}

/** Rows of every statement of a read-only SQL file. */
function queryFile(persist: string, file: string): Record<string, unknown>[][] {
  const out = wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--json', '--file', file]);
  return (JSON.parse(out.slice(out.indexOf('['))) as { results: Record<string, unknown>[] }[]).map(r => r.results);
}

async function waitForApi(base: string, child: ChildProcess, log: () => string, timeoutMs = 120_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited (${child.exitCode}):\n${log()}`);
    try {
      const res = await fetch(`${base}/api/auth/me`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`wrangler dev did not answer ${base}/api/auth/me within ${timeoutMs} ms:\n${log()}`);
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const dir = mkdtempSync(join(tmpdir(), 'tourney-api-'));
  const persist = join(dir, 'state');
  // The assets binding needs its directory to exist; an empty one is enough for API tests. The
  // page metadata tests (pages.api.ts) need an index.html shell: without a build, the source
  // index.html stands in (same <head>), removed again on teardown.
  if (!existsSync(join(ROOT, 'dist'))) mkdirSync(join(ROOT, 'dist'), { recursive: true });
  const shell = join(ROOT, 'dist/index.html');
  const shellSource = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const placedShell = !existsSync(shell);
  if (placedShell) writeFileSync(shell, shellSource);

  // Production's path: 0001-0020 applied (by hand here, recorded), its data, then 0021 by wrangler.
  const numbered = readdirSync(join(ROOT, 'migrations')).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort();
  const before0021 = numbered.filter(f => f < '0021');
  const byHand = join(dir, 'migrations-0001-0020.sql');
  writeFileSync(
    byHand,
    [
      ...before0021.map(f => readFileSync(join(ROOT, 'migrations', f), 'utf8')),
      'CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);',
      ...before0021.map(f => `INSERT INTO d1_migrations (name) VALUES ('${f}');`),
    ].join('\n'),
  );
  wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--file', byHand]);
  const production = await buildProductionFixtures(readFileSync(join(ROOT, 'migrations/backfill/0020_captain_is_player_backfill.sql'), 'utf8'));
  const prodFile = join(dir, 'production-0020.sql');
  writeFileSync(prodFile, production.sql);
  wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--file', prodFile]);
  const preflight = queryFile(persist, join(ROOT, 'migrations/backfill/0021_players_only_captains_preflight.sql'));
  const applied = wrangler(['d1', 'migrations', 'apply', 'tourney', '--local', '--persist-to', persist]);
  const checks = queryFile(persist, join(ROOT, 'migrations/backfill/0021_players_only_captains_checks.sql'));

  const { fixtures, sql } = await buildFixtures();
  const file = join(dir, 'fixtures.sql');
  writeFileSync(file, sql);
  wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--file', file]);

  // API_PORT / API_INSPECTOR_PORT pin the ports (a shared machine with an agreed range);
  // otherwise any free port.
  const port = Number(process.env.API_PORT) || (await freePort());
  const inspector = Number(process.env.API_INSPECTOR_PORT) || (await freePort());
  const google = await startFakeGoogle(Number(process.env.API_GOOGLE_PORT) || 0);
  const myinstants = await startFakeMyinstants(Number(process.env.API_MYINSTANTS_PORT) || 0);
  const renderer = await startFakeRenderer(Number(process.env.API_RENDER_PORT) || 0);
  const authSecret = `api-test-${crypto.randomUUID()}`;
  let output = '';
  const child = spawn(
    WRANGLER,
    [
      'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspector),
      '--persist-to', persist, '--var', 'RATE_LIMITS:off', '--var', `DEFAULT_TOURNAMENT_SLUG:${fixtures.TA.slug}`,
      '--var', `BETTER_AUTH_SECRET:${authSecret}`, '--var', `GOOGLE_CLIENT_ID:${FAKE_CLIENT_ID}`,
      '--var', `GOOGLE_CLIENT_SECRET:${FAKE_CLIENT_SECRET}`, '--var', `GOOGLE_OAUTH_MOCK:${google.base}`,
      '--var', 'STORAGE_TEST_LOOPBACK:on', '--var', `STORAGE_TEST_DOH_URL:${google.base}/dns-query`,
      '--var', `MYINSTANTS_BASE:${myinstants.base}`, '--var', `OG_RENDER_MOCK:${renderer.base}`,
      '--show-interactive-dev-session=false',
    ],
    { cwd: ROOT, env: ENV, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const append = (b: Buffer) => {
    output = (output + b.toString()).slice(-20_000);
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);

  const stop = async () => {
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGTERM'); // the process group started above (wrangler + workerd)
      } catch {
        // already gone
      }
      await new Promise(r => setTimeout(r, 500));
    }
    await google.close();
    await myinstants.close();
    await renderer.close();
    rmSync(dir, { recursive: true, force: true });
    // Only the stand-in shell placed above, and only if no build replaced it meanwhile.
    try {
      if (placedShell && readFileSync(shell, 'utf8') === shellSource) rmSync(shell);
    } catch {
      // gone already
    }
  };

  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForApi(base, child, () => output);
  } catch (e) {
    await stop();
    throw e;
  }
  project.provide('apiBase', base);
  project.provide('apiFixtures', fixtures);
  project.provide('googleBase', google.base);
  project.provide('authSecret', authSecret);
  project.provide('apiPersist', persist);
  project.provide('myinstantsBase', myinstants.base);
  project.provide('renderBase', renderer.base);
  project.provide('apiProduction', production.prod);
  project.provide('apiMigration0021', { preflight, checks, applied });
  return stop;
}
