#!/usr/bin/env node
/**
 * Create an account in D1 (first admin bootstrap, or a captain), or reset a password.
 *
 *   node scripts/cf-create-user.ts --email you@club.com --name "Your Name" [--role admin] [--remote]
 *   node scripts/cf-create-user.ts --email cap@club.com --name "Cap" --role captain --team <team_id>
 *   node scripts/cf-create-user.ts --email you@club.com --reset-password [--remote]
 *
 * The password comes from $TF_PASSWORD if set (keeps it out of shell history), otherwise
 * a random one is generated and printed once. It is hashed here (PBKDF2, same format as
 * the Worker) and only the hash is sent to D1.
 *
 * Options: --local (default) | --remote, --db <name> (default tourney), --persist-to <dir> (local state),
 *          --must-change (force a password change flag; default on for captains)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateTempPassword, hashPassword, passwordProblem } from '../worker/auth/password.ts';

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const fail = (m: string): never => {
  console.error(`error: ${m}`);
  process.exit(1);
};
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

const email = opt('email')?.trim().toLowerCase() ?? fail('--email is required');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid --email');
const target = flag('remote') ? '--remote' : '--local';
const db = opt('db') ?? 'tourney';
const persistTo = opt('persist-to');
const localState = target === '--local' && persistTo ? ['--persist-to', persistTo] : [];
const reset = flag('reset-password');
const role = opt('role') ?? 'admin';
if (!['admin', 'captain'].includes(role)) fail('--role must be admin or captain');
const team = opt('team');
if (team && !/^[A-Za-z0-9_-]{1,80}$/.test(team)) fail('invalid --team');

const generated = !process.env.TF_PASSWORD;
const password = process.env.TF_PASSWORD ?? generateTempPassword();
const problem = passwordProblem(password);
if (problem) fail(problem);
const hash = await hashPassword(password);
const now = new Date().toISOString();
const mustChange = flag('must-change') || (role === 'captain' && generated) ? 1 : 0;

let sql: string;
if (reset) {
  sql = `UPDATE auth_users SET password_hash = ${q(hash)}, must_change_password = ${mustChange}, disabled = 0, updated_at = ${q(now)} WHERE email = ${q(email)};
DELETE FROM sessions WHERE user_id = (SELECT id FROM auth_users WHERE email = ${q(email)});`;
} else {
  const name = opt('name')?.trim() || email;
  const id = crypto.randomUUID();
  sql = `INSERT INTO auth_users (id, email, password_hash, must_change_password, created_at, updated_at)
  VALUES (${q(id)}, ${q(email)}, ${q(hash)}, ${mustChange}, ${q(now)}, ${q(now)});
INSERT INTO profiles (id, display_name, email, role, created_at, updated_at)
  VALUES (${q(id)}, ${q(name)}, ${q(email)}, ${q(role)}, ${q(now)}, ${q(now)});`;
  if (team) sql += `\nUPDATE teams SET captain_user_id = ${q(id)}, updated_at = ${q(now)} WHERE id = ${q(team)};`;
}

const dir = mkdtempSync(join(tmpdir(), 'tf-user-'));
const file = join(dir, 'user.sql');
writeFileSync(file, sql + '\n', { mode: 0o600 });
try {
  execFileSync('npx', ['wrangler', 'd1', 'execute', db, target, ...localState, '--yes', '--file', file], { stdio: ['ignore', 'ignore', 'inherit'] });
} catch {
  fail(`wrangler d1 execute failed (does ${email} already exist? use --reset-password)`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Confirm the account exists with the new hash (an UPDATE on an unknown email is silent).
const check = execFileSync(
  'npx',
  ['wrangler', 'd1', 'execute', db, target, ...localState, '--json', '--command', `SELECT COUNT(*) AS n FROM auth_users WHERE email = ${q(email)} AND password_hash = ${q(hash)}`],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
);
const n = (JSON.parse(check) as { results: { n: number }[] }[])[0]?.results[0]?.n ?? 0;
if (n !== 1) fail(`no account with email ${email} was updated`);

console.log(`${reset ? 'Password reset' : `Created ${role}`} ${email} in ${target.slice(2)} D1 "${db}"${team ? `, captain of team ${team}` : ''}.`);
if (generated) console.log(`Password (shown once): ${password}`);
