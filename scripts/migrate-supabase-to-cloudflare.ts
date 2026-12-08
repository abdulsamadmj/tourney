#!/usr/bin/env node
/**
 * Migrate Tourney data from Supabase to Cloudflare (D1 + R2).
 *
 *   node scripts/migrate-supabase-to-cloudflare.ts [options]
 *
 * Sources (--source):
 *   supabase  (default) PostgREST + Auth admin + Storage APIs.
 *             Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   psql      `psql` CLI against a Postgres connection string.
 *             Env: DATABASE_URL (Supabase: Project Settings > Database > Connection string),
 *             plus SUPABASE_URL to download storage objects.
 *   demo      the offline demo seed (src/lib/demo/seed.ts): no credentials needed.
 *             Used to build seed/demo.sql and to rehearse the migration.
 *
 * Output (--out, default .migration/<source>):
 *   data.sql         D1 import: every table, FKs deferred, media URLs rewritten to R2
 *   accounts.csv     email,role,sign_in for every migrated account. Nobody gets a password
 *                    (Google-only): organisers sign in with "Continue with Google" using the
 *                    same address (marked verified here, so it links itself). Captain
 *                    accounts are not migrated (0021: a captain is only a player, made again
 *                    with "Make captain" on the Players page, which also makes their link).
 *   media/<key>      storage objects downloaded from Supabase (skipped with --dry-run)
 *   report.json      counts, rewritten URLs, dangling references that were fixed
 *
 * Options:
 *   --dry-run            export and transform only: no downloads, nothing applied
 *   --apply              run `wrangler d1 execute` and `wrangler r2 object put` afterwards
 *   --local | --remote   target for --apply (default --local)
 *   --db <name>          D1 database name (default tourney)
 *   --bucket <name>      R2 bucket name (default tourney-media)
 *   --media-base <url>   prefix for rewritten URLs (default /media; must match MEDIA_PUBLIC_BASE)
 *   --persist-to <dir>   local state directory for --apply --local (rehearsals; default .wrangler/state)
 *   --wipe               delete existing rows of the imported tables first
 *   --no-users           skip auth users and profiles
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { NO_PASSWORD } from '../worker/auth/invite.ts';
import { D1_ONLY_TABLES, MEDIA_BUCKETS, TABLE_ORDER, type TableName } from '../worker/schema.ts';
import { buildSql, dropLegacyCaptains, rewriteMediaUrls, sanitizeForeignKeys, type Row, type StorageRef, type Tables, type Warning } from './lib/transform.ts';

// ------------------------------------------------------------------ args

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string, fallback?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};

if (flag('help') || flag('h')) {
  const self = new URL(import.meta.url).pathname;
  const { readFileSync } = await import('node:fs');
  console.log(readFileSync(self, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

const source = opt('source', 'supabase')!;
const dryRun = flag('dry-run');
const apply = flag('apply');
const target = flag('remote') ? '--remote' : '--local';
const dbName = opt('db', 'tourney')!;
const bucketName = opt('bucket', 'tourney-media')!;
const mediaBase = opt('media-base', '/media')!;
const outDir = resolve(opt('out', `.migration/${source}`)!);
const wipe = flag('wipe');
const persistTo = opt('persist-to');
const localState = target === '--local' && persistTo ? ['--persist-to', persistTo] : [];
const withUsers = !flag('no-users');

if (!['supabase', 'psql', 'demo'].includes(source)) fail(`Unknown --source ${source}`);
if (apply && dryRun) fail('--apply and --dry-run are mutually exclusive');

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

const log = (...a: unknown[]) => console.log(...a);

// Public tables exported from Postgres (auth users come from the Auth API separately). The
// multi-tenant tables (0005) exist only in D1: memberships are backfilled by the migration and,
// for a fresh database, by scripts/cf-create-user.ts.
const PUBLIC_TABLES = TABLE_ORDER.filter(t => t !== 'auth_users' && !D1_ONLY_TABLES.includes(t));

interface AuthUser {
  id: string;
  email: string;
  created_at?: string;
  last_sign_in_at?: string | null;
}

interface StorageObject {
  bucket: string;
  path: string;
  contentType?: string;
}

interface Export {
  tables: Tables;
  users: AuthUser[];
  objects: StorageObject[];
  supabaseUrl?: string;
}

// ------------------------------------------------------------------ sources

async function fromDemo(): Promise<Export> {
  const { demoSeedTables } = await import('../src/lib/demo/seed.ts');
  return { tables: demoSeedTables() as Tables, users: [], objects: [] };
}

function env(name: string): string {
  const v = process.env[name];
  if (!v) fail(`${name} is not set`);
  return v;
}

async function fromSupabase(): Promise<Export> {
  const url = env('SUPABASE_URL').replace(/\/+$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const headers = { apikey: key, authorization: `Bearer ${key}` };

  const tables: Tables = {};
  for (const table of PUBLIC_TABLES) {
    if (!withUsers && table === 'profiles') continue;
    const rows: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const res = await fetch(`${url}/rest/v1/${table}?select=*&order=id`, {
        headers: { ...headers, range: `${from}-${from + 999}`, 'range-unit': 'items' },
      });
      if (!res.ok) fail(`GET ${table}: ${res.status} ${await res.text()}`);
      const page = (await res.json()) as Row[];
      rows.push(...page);
      if (page.length < 1000) break;
    }
    tables[table] = rows;
    log(`  ${table}: ${rows.length}`);
  }

  const users: AuthUser[] = [];
  if (withUsers) {
    for (let page = 1; ; page++) {
      const res = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers });
      if (!res.ok) fail(`GET auth users: ${res.status} ${await res.text()}`);
      const body = (await res.json()) as { users: AuthUser[] };
      users.push(...body.users);
      if (body.users.length < 1000) break;
    }
    log(`  auth users: ${users.length}`);
  }

  const objects: StorageObject[] = [];
  for (const bucket of MEDIA_BUCKETS) {
    const walk = async (prefix: string): Promise<void> => {
      for (let offset = 0; ; offset += 1000) {
        const res = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
        });
        if (res.status === 400 || res.status === 404) return; // bucket does not exist
        if (!res.ok) fail(`list ${bucket}/${prefix}: ${res.status} ${await res.text()}`);
        const items = (await res.json()) as { name: string; id: string | null; metadata?: { mimetype?: string } | null }[];
        for (const item of items) {
          const path = prefix ? `${prefix}/${item.name}` : item.name;
          if (item.id === null) await walk(path); // folder
          else objects.push({ bucket, path, contentType: item.metadata?.mimetype });
        }
        if (items.length < 1000) return;
      }
    };
    await walk('');
  }
  log(`  storage objects: ${objects.length}`);
  return { tables, users, objects, supabaseUrl: url };
}

function psqlJson(databaseUrl: string, sql: string): Row[] {
  const out = execFileSync('psql', [databaseUrl, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
  });
  return JSON.parse(out.trim() || '[]') as Row[];
}

async function fromPsql(): Promise<Export> {
  const databaseUrl = env('DATABASE_URL');
  const tables: Tables = {};
  for (const table of PUBLIC_TABLES) {
    if (!withUsers && table === 'profiles') continue;
    tables[table] = psqlJson(databaseUrl, `SELECT COALESCE(json_agg(t ORDER BY t.id), '[]') FROM public.${table} t`);
    log(`  ${table}: ${tables[table]!.length}`);
  }
  const users = withUsers
    ? (psqlJson(databaseUrl, `SELECT COALESCE(json_agg(u), '[]') FROM (SELECT id, email, created_at, last_sign_in_at FROM auth.users) u`) as unknown as AuthUser[])
    : [];
  const objects = (
    psqlJson(
      databaseUrl,
      `SELECT COALESCE(json_agg(o), '[]') FROM (SELECT bucket_id AS bucket, name AS path, metadata->>'mimetype' AS "contentType"
         FROM storage.objects WHERE bucket_id IN (${MEDIA_BUCKETS.map(b => `'${b}'`).join(', ')})) o`,
    ) as unknown as StorageObject[]
  ).filter(o => !o.path.endsWith('.emptyFolderPlaceholder'));
  log(`  auth users: ${users.length}, storage objects: ${objects.length}`);
  return { tables, users, objects, supabaseUrl: process.env.SUPABASE_URL?.replace(/\/+$/, '') };
}

// ------------------------------------------------------------------ main

log(`Source: ${source}${dryRun ? ' (dry run)' : ''}`);
log('Exporting...');
const exp = source === 'demo' ? await fromDemo() : source === 'psql' ? await fromPsql() : await fromSupabase();

const warnings: Warning[] = [];
// No captain profiles or teams.captain_user_id in D1 since 0021 (a captain is only a player).
const tables: Tables = dropLegacyCaptains({ ...exp.tables }, warnings);

// Auth users -> auth_users without passwords (only users that have a profile). Organiser addresses
// are marked verified: Supabase Auth delivered their invites, and a verified address is what lets
// their first Google sign-in link itself to the account.
const credentials: { email: string; role: string }[] = [];
if (withUsers && exp.users.length) {
  const profiles = new Map((tables.profiles ?? []).map(p => [String(p.id), p]));
  const authRows: Row[] = [];
  for (const u of exp.users) {
    const profile = profiles.get(u.id);
    if (!profile) {
      warnings.push({ table: 'auth_users', id: u.id, message: `${u.email}: no profile row, account not migrated` });
      continue;
    }
    if (!u.email) {
      warnings.push({ table: 'auth_users', id: u.id, message: 'no email, account not migrated' });
      continue;
    }
    credentials.push({ email: u.email.toLowerCase(), role: String(profile.role) });
    authRows.push({
      id: u.id,
      email: u.email.toLowerCase(),
      password_hash: NO_PASSWORD,
      email_verified: profile.role === 'admin',
      must_change_password: false,
      disabled: false,
      last_sign_in_at: u.last_sign_in_at ?? null,
      created_at: u.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  }
  tables.auth_users = authRows;
}

const clean = sanitizeForeignKeys(tables, warnings);
const { refs, rewritten } = rewriteMediaUrls(clean, exp.supabaseUrl, mediaBase);

// Objects to copy: everything in the media buckets plus anything a URL references.
const objectByKey = new Map<string, StorageObject & { key: string }>();
for (const o of exp.objects) objectByKey.set(`${o.bucket}/${o.path}`, { ...o, key: `${o.bucket}/${o.path}` });
for (const r of refs as StorageRef[]) if (!objectByKey.has(r.key)) objectByKey.set(r.key, { bucket: r.bucket, path: r.path, key: r.key });

const header = [
  `Tourney data import (source: ${source}), generated ${new Date().toISOString()}`,
  'by scripts/migrate-supabase-to-cloudflare.ts. Apply with:',
  `  npx wrangler d1 execute ${dbName} --local --file <this file>   (or --remote)`,
].join('\n');
const sql = buildSql(clean, { wipe, header });

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'data.sql'), sql);
if (credentials.length) {
  const lines = credentials.map(c => `${c.email},${c.role},${c.role === 'admin' ? 'google' : 'invite_link'}`);
  const file = join(outDir, 'accounts.csv');
  writeFileSync(file, ['email,role,sign_in', ...lines].join('\n') + '\n');
  chmodSync(file, 0o600);
}

// Download storage objects.
const downloaded: { key: string; file: string; contentType: string }[] = [];
const missing: string[] = [];
if (!dryRun && objectByKey.size) {
  if (!exp.supabaseUrl) fail('SUPABASE_URL is needed to download storage objects');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  log(`Downloading ${objectByKey.size} storage object(s)...`);
  for (const o of objectByKey.values()) {
    const path = o.path.split('/').map(encodeURIComponent).join('/');
    const url = key ? `${exp.supabaseUrl}/storage/v1/object/${o.bucket}/${path}` : `${exp.supabaseUrl}/storage/v1/object/public/${o.bucket}/${path}`;
    const res = await fetch(url, { headers: key ? { apikey: key, authorization: `Bearer ${key}` } : {} });
    if (!res.ok) {
      missing.push(o.key);
      warnings.push({ table: 'storage', id: o.key, message: `download failed: ${res.status}` });
      continue;
    }
    const file = join(outDir, 'media', o.key);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    downloaded.push({ key: o.key, file, contentType: o.contentType ?? res.headers.get('content-type') ?? 'application/octet-stream' });
  }
}

const counts = Object.fromEntries(TABLE_ORDER.filter(t => clean[t]).map(t => [t, clean[t]!.length])) as Record<TableName, number>;
const report = {
  source,
  dryRun,
  generatedAt: new Date().toISOString(),
  counts,
  accounts: credentials.length,
  mediaUrlsRewritten: rewritten,
  storageObjects: objectByKey.size,
  downloaded: downloaded.length,
  missing,
  warnings,
};
writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');

log('\nRows:');
for (const [t, n] of Object.entries(counts)) log(`  ${t.padEnd(20)} ${n}`);
log(`Accounts: ${credentials.length} (${credentials.length ? join(outDir, 'accounts.csv') : '-'}; organisers sign in with Google, captains need invite links)`);
log(`Media URLs rewritten: ${rewritten}; storage objects: ${objectByKey.size}; downloaded: ${downloaded.length}`);
if (warnings.length) {
  log(`\n${warnings.length} warning(s):`);
  for (const w of warnings.slice(0, 30)) log(`  [${w.table}${w.id ? ` ${w.id}` : ''}] ${w.message}`);
  if (warnings.length > 30) log(`  ... see report.json`);
}
log(`\nWrote ${join(outDir, 'data.sql')} (${(sql.length / 1024).toFixed(1)} KiB) and report.json`);

// ------------------------------------------------------------------ apply

function wrangler(args: string[]): void {
  log(`$ npx wrangler ${args.join(' ')}`);
  execFileSync('npx', ['wrangler', ...args], { stdio: 'inherit' });
}

if (apply) {
  log(`\nApplying to ${target.slice(2)} D1 "${dbName}" and R2 "${bucketName}"...`);
  wrangler(['d1', 'execute', dbName, target, ...localState, '--yes', '--file', join(outDir, 'data.sql')]);
  for (const d of downloaded) {
    wrangler(['r2', 'object', 'put', `${bucketName}/${d.key}`, '--file', d.file, '--content-type', d.contentType, '--cache-control', 'public, max-age=31536000, immutable', target, ...localState]);
  }
  log('Done.');
} else if (dryRun) {
  log('\nDry run: nothing downloaded or applied.');
} else {
  log(`\nNot applied. Re-run with --apply ${target} or apply by hand (docs/cloudflare/DEPLOY.md).`);
}

if (!existsSync(join(outDir, 'data.sql'))) process.exit(1);
