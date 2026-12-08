#!/usr/bin/env node
/**
 * End-to-end suite runner (`npm run e2e`, docs/design/MULTI_TENANT.md section 8.3).
 *
 *   npm run e2e                     # every spec in e2e/specs
 *   npm run e2e -- onboarding demo  # only specs whose file name contains a filter
 *
 * 1. Builds the SPA twice (Cloudflare backend into dist/, public demo into dist-demo/).
 * 2. Creates a local D1 in a temp dir the way production got there: 0001-0004 by hand, a
 *    production-like seed (lib/db.ts), 0005-0020 (recorded in d1_migrations, as production applied
 *    them), the admin's linked Google account and Google switched on (Google is the only organiser
 *    sign-in), what the 0019 / 0020 code added in production (lib/db.ts prod0020Sql: a squad player
 *    with a phone and a player sign-in link, a captain's account number), then
 *    `wrangler d1 migrations apply`: 0021 (captains are players only) and anything after. Every
 *    spec runs against the database 0021 produced; the seeded captain links were made before it.
 * 3. Starts the fake Google and the fake S3 (lib/fakes.ts), `wrangler dev` (SPA + API, RATE_LIMITS
 *    off, Google pointed at the fake, the storage test loopback on) and `vite preview` of the demo build.
 * 4. Runs e2e/specs/*.e2e.ts (not *.spec.ts, so vitest never picks them up) with `node --test`, one file at a time.
 * 5. Stops every server (their process groups, by PID) and removes the temp dir
 *    (kept on failure or with E2E_KEEP=1; screenshots are under <tmp>/out).
 *
 * Ports: 4871 Worker, 9371 inspector, 4873 demo, 4875 fake Google, 4876 fake S3 (see lib/env.ts). Needs Chrome and
 * playwright-core outside the repo (lib/browser.ts).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS, adminGoogleSql, applyByHand, applyRange, execFile, migrate, prod0020Sql, prodSeedSql } from './lib/db.ts';
import { startFakeGoogle, startFakeS3 } from './lib/fakes.ts';
import { FAKE_CLIENT_ID, FAKE_CLIENT_SECRET } from '../worker/__tests__/http/fakeGoogle.ts';
import { PORTS, RESERVED_PORTS, ROOT, VITE, WRANGLER, type E2EContext } from './lib/env.ts';

const t0 = Date.now();
const log = (m: string) => console.log(`[e2e ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${m}`);
const filters = process.argv.slice(2);
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };

function portBusy(port: number): boolean {
  try {
    execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { stdio: 'pipe' });
    return true; // lsof exits 0 when something listens
  } catch {
    return false;
  }
}

for (const p of Object.values(PORTS)) {
  if (RESERVED_PORTS.has(p)) throw new Error(`port ${p} is reserved; pick another with E2E_*_PORT`);
  if (portBusy(p)) throw new Error(`port ${p} is already in use; stop that server or set E2E_*_PORT`);
}

const tmp = mkdtempSync(join(tmpdir(), 'tourney-e2e-'));
const out = join(tmp, 'out');
const persist = join(tmp, 'state');
mkdirSync(out, { recursive: true });

const children: { name: string; child: ChildProcess; log: () => string }[] = [];
let closeGoogle: (() => Promise<void>) | null = null;
function start(name: string, cmd: string, args: string[], env: NodeJS.ProcessEnv = ENV): void {
  let output = '';
  const child = spawn(cmd, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const append = (b: Buffer) => {
    output = (output + b.toString()).slice(-30_000);
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  children.push({ name, child, log: () => output });
}

async function stopAll(): Promise<void> {
  await closeGoogle?.().catch(() => undefined);
  for (const { child } of children) {
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGTERM'); // the group started above (wrangler + workerd, vite)
      } catch {
        // gone
      }
    }
  }
  await new Promise(r => setTimeout(r, 800));
  for (const { child } of children) {
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
  }
}

async function waitHttp(url: string, name: string, ms = 120_000): Promise<void> {
  const end = Date.now() + ms;
  const entry = children.find(c => c.name === name)!;
  while (Date.now() < end) {
    if (entry.child.exitCode !== null) throw new Error(`${name} exited (${entry.child.exitCode}):\n${entry.log()}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`${name} did not answer ${url} within ${ms} ms:\n${entry.log()}`);
}

let failed = true;
const onSignal = () => {
  void stopAll().then(() => process.exit(130));
};
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

try {
  if (process.env.E2E_SKIP_BUILD !== '1') {
    log('building the SPA (Cloudflare backend -> dist/) and the public demo (-> dist-demo/)');
    // E2E_NO_MINIFY=1: readable stack traces in page errors.
    const minify = process.env.E2E_NO_MINIFY === '1' ? ['--minify', 'false'] : [];
    execFileSync(VITE, ['build', '--logLevel', 'error', ...minify], { cwd: ROOT, env: { ...ENV, VITE_BACKEND: 'cloudflare' }, stdio: 'inherit' });
    execFileSync(VITE, ['build', '--logLevel', 'error', '--outDir', 'dist-demo', ...minify], {
      cwd: ROOT,
      env: { ...ENV, VITE_BACKEND: 'demo', VITE_PUBLIC_DEMO: 'true' },
      stdio: 'inherit',
    });
  }

  log('local D1: 0001-0004 by hand, production-like seed, 0005-0020, production data of 0019/0020, then wrangler d1 migrations apply (0021-)');
  applyByHand(persist, tmp, '0004_fresh_start.sql');
  const { sql, seed } = await prodSeedSql();
  const seedFile = join(tmp, 'prod-seed.sql');
  writeFileSync(seedFile, sql);
  execFile(persist, seedFile);
  const last0020 = MIGRATIONS.filter(f => f < '0021').at(-1)!;
  applyRange(persist, tmp, '0005_multi_tenant.sql', last0020);
  const googleFile = join(tmp, 'admin-google.sql');
  writeFileSync(googleFile, adminGoogleSql(seed));
  execFile(persist, googleFile);
  const prodFile = join(tmp, 'prod-0020.sql');
  writeFileSync(prodFile, await prod0020Sql(seed));
  execFile(persist, prodFile);
  const applied = migrate(persist);
  if (!applied.includes('0021_players_only_captains')) throw new Error(`0021 was not applied:\n${applied}`);

  log(`starting the fake Google on ${PORTS.google} and the fake S3 on ${PORTS.s3}`);
  const google = await startFakeGoogle(PORTS.google);
  closeGoogle = async () => {
    google.server.closeAllConnections(); // the browser keeps connections alive
    await google.close();
  };
  const s3 = await startFakeS3(tmp, PORTS.s3);
  children.push({ name: 'fake-s3', child: s3.child, log: s3.log });

  log(`starting wrangler dev on ${PORTS.worker} and the demo preview on ${PORTS.demo}`);
  start('wrangler', WRANGLER, [
    'dev', '--local', '--ip', '127.0.0.1', '--port', String(PORTS.worker), '--inspector-port', String(PORTS.inspector),
    '--persist-to', persist, '--var', 'RATE_LIMITS:off', '--var', `BETTER_AUTH_SECRET:e2e-${crypto.randomUUID()}`,
    '--var', `GOOGLE_CLIENT_ID:${FAKE_CLIENT_ID}`, '--var', `GOOGLE_CLIENT_SECRET:${FAKE_CLIENT_SECRET}`,
    '--var', `GOOGLE_OAUTH_MOCK:${google.base}`, '--var', 'STORAGE_TEST_LOOPBACK:on', '--show-interactive-dev-session=false',
  ]);
  start('demo', VITE, ['preview', '--outDir', 'dist-demo', '--host', '127.0.0.1', '--port', String(PORTS.demo), '--strictPort']);
  const web = `http://127.0.0.1:${PORTS.worker}`;
  const demo = `http://127.0.0.1:${PORTS.demo}`;
  await Promise.all([waitHttp(`${web}/api/auth/me`, 'wrangler'), waitHttp(demo, 'demo')]);
  log('servers up');

  const specs = readdirSync(join(ROOT, 'e2e/specs'))
    .filter(f => f.endsWith('.e2e.ts'))
    .filter(f => !filters.length || filters.some(x => f.includes(x)))
    .sort()
    .map(f => join('e2e/specs', f));
  if (!specs.length) throw new Error(`no spec matches ${filters.join(', ')}`);

  const ctx: E2EContext = { web, demo, out, prod: seed, google: google.base, s3: { base: s3.base, port: PORTS.s3 } };
  const code = await new Promise<number>(resolve => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', ...specs], {
      cwd: ROOT,
      env: { ...process.env, E2E_CONTEXT: JSON.stringify(ctx), E2E_PERSIST: persist, E2E_TMP: tmp },
      stdio: 'inherit',
    });
    child.on('exit', c => resolve(c ?? 1));
  });
  failed = code !== 0;
  log(failed ? `FAILED (exit ${code}); servers' last output follows` : 'all specs passed');
  if (failed) for (const c of children) console.log(`---- ${c.name}\n${c.log().slice(-4000)}`);
} catch (e) {
  console.error(e);
  for (const c of children) console.log(`---- ${c.name}\n${c.log().slice(-4000)}`);
} finally {
  await stopAll();
  if (failed || process.env.E2E_KEEP === '1') log(`kept ${tmp} (screenshots in ${out})`);
  else rmSync(tmp, { recursive: true, force: true });
  log('servers stopped');
  process.exit(failed ? 1 : 0);
}
