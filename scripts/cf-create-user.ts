#!/usr/bin/env node
/**
 * Create an account in D1 (first admin bootstrap, an organiser, or a captain), or give an existing
 * organiser a role in a tournament. Nobody has a password: organisers sign in with Google,
 * captains with invite links (scripts/cf-invite.ts).
 *
 *   node scripts/cf-create-user.ts --email you@gmail.com --name "Your Name" [--role admin] [--remote]
 *   node scripts/cf-create-user.ts --email you@gmail.com --name "Co Admin" --tournament <slug> [--tournament-role admin|owner]
 *   node scripts/cf-create-user.ts --email cap@club.com --name "Cap" --role captain --team <team_id>
 *   node scripts/cf-create-user.ts --email cap@club.com --name "Cap" --role captain --tournament <slug>
 *   node scripts/cf-create-user.ts --email you@gmail.com --add-membership --tournament <slug> [--tournament-role owner]
 *
 * Organisers (role admin):
 *   - are created with the address marked verified (email_verified = 1): the operator vouches for it,
 *     so the first "Continue with Google" with that address (verified by Google) links itself to
 *     this account. Use the address of the person's Google account;
 *   - become the owner of every tournament that has no owner yet (so the first admin on a fresh
 *     database owns the seeded tournament, docs/cloudflare/DEPLOY.md);
 *   - become the platform admin (platform_role 'admin', mirrored to is_platform_admin) when the
 *     database has none (abuse handling, the /platform console);
 *   - with --tournament <slug|id>, also get that role there (default admin). An owner role is
 *     only given when the tournament has no owner, otherwise the account becomes a co-admin;
 *     the script prints the role that resulted.
 * Captains are bound to one tournament (profiles.tournament_id): the --team's tournament, or
 * --tournament. One of the two is required. They sign in with invite links only.
 * A locked-out organiser (lost Google account): `node scripts/cf-platform.ts recovery-link <email>`.
 *
 * Options: --local (default) | --remote, --db <name> (default tourney), --persist-to <dir> (local state)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_PASSWORD } from '../worker/auth/invite.ts';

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
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

const email = opt('email')?.trim().toLowerCase() ?? fail('--email is required');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid --email');
const target = flag('remote') ? '--remote' : '--local';
const db = opt('db') ?? 'tourney';
const persistTo = opt('persist-to');
const localState = target === '--local' && persistTo ? ['--persist-to', persistTo] : [];
const addMembership = flag('add-membership');
const role = opt('role') ?? 'admin';
if (!['admin', 'captain'].includes(role)) fail('--role must be admin or captain');
const team = opt('team');
if (team && !ID_RE.test(team)) fail('invalid --team');
const tournamentRef = opt('tournament');
if (tournamentRef && !ID_RE.test(tournamentRef)) fail('invalid --tournament (a slug or id)');
const tournamentRole = opt('tournament-role') ?? 'admin';
if (!['admin', 'owner'].includes(tournamentRole)) fail('--tournament-role must be admin or owner');
if (addMembership && !tournamentRef) fail('--add-membership needs --tournament <slug|id>');
if (role === 'captain' && !team && !tournamentRef) fail('captains belong to one tournament: pass --team <team_id> or --tournament <slug|id>');

function d1<T>(sql: string): T[] {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', db, target, ...localState, '--json', '--command', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return (JSON.parse(out) as { results: T[] }[])[0]?.results ?? [];
}

function d1File(sql: string, what: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'tf-user-'));
  const file = join(dir, 'user.sql');
  writeFileSync(file, sql + '\n', { mode: 0o600 });
  try {
    execFileSync('npx', ['wrangler', 'd1', 'execute', db, target, ...localState, '--yes', '--file', file], { stdio: ['ignore', 'ignore', 'inherit'] });
  } catch {
    fail(`wrangler d1 execute failed (${what})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The tournament named by --tournament (slug or id), or exit. */
function findTournament(ref: string): { id: string; slug: string; name: string } {
  const rows = d1<{ id: string; slug: string; name: string }>(`SELECT id, slug, name FROM tournaments WHERE slug = ${q(ref)} OR id = ${q(ref)}`);
  if (rows.length !== 1) fail(rows.length ? `--tournament ${ref} matches ${rows.length} tournaments; use the id` : `no tournament with slug or id ${ref}`);
  return rows[0];
}

/** Membership INSERTs: the asked role, falling back to co-admin when the tournament already has an owner. */
const membershipSql = (tournamentId: string, userIdSql: string) =>
  [...new Set([tournamentRole, 'admin'])]
    .map(r => `INSERT OR IGNORE INTO tournament_members (tournament_id, user_id, role, created_at) VALUES (${q(tournamentId)}, ${userIdSql}, ${q(r)}, ${q(now)});`)
    .join('\n');

/** Role of an account in a tournament after the write, for the summary line. */
const roleIn = (userId: string, tournamentId: string) =>
  d1<{ role: string }>(`SELECT role FROM tournament_members WHERE user_id = ${q(userId)} AND tournament_id = ${q(tournamentId)}`)[0]?.role ?? null;

const now = new Date().toISOString();
const tournament = tournamentRef ? findTournament(tournamentRef) : null;

// ---------------------------------------------------------------- existing organiser: add a role
if (addMembership) {
  const user =
    d1<{ id: string; role: string }>(`SELECT u.id, p.role FROM auth_users u JOIN profiles p ON p.id = u.id WHERE u.email = ${q(email)}`)[0] ??
    fail(`no account with email ${email}`);
  if (user.role !== 'admin') fail(`${email} is a captain account; only organisers can manage tournaments`);
  d1File(membershipSql(tournament!.id, q(user.id)), 'adding the membership');
  const got = roleIn(user.id, tournament!.id) ?? fail('the membership was not written');
  console.log(`${email} is ${got} of ${tournament!.name} (${tournament!.slug}).`);
  if (got !== tournamentRole) console.log(`note: asked for ${tournamentRole}; the tournament already has an owner, or the account already had a role there.`);
  process.exit(0);
}

// ---------------------------------------------------------------- create
if (flag('reset-password')) fail('passwords were removed: organisers sign in with Google. A locked-out organiser: node scripts/cf-platform.ts recovery-link <email>');
let captainTournamentId: string | null = null;
if (role === 'captain') {
  if (team) {
    const t = d1<{ tournament_id: string; captain_user_id: string | null }>(`SELECT tournament_id, captain_user_id FROM teams WHERE id = ${q(team)}`)[0] ?? fail(`no team with id ${team}`);
    if (tournament && tournament.id !== t.tournament_id) fail(`team ${team} is not in tournament ${tournament.slug}`);
    if (t.captain_user_id) fail(`team ${team} already has a captain`);
    captainTournamentId = t.tournament_id;
  } else {
    captainTournamentId = tournament!.id;
  }
}

const name = opt('name')?.trim() || email;
const userId = crypto.randomUUID();
const id = q(userId);
// Organisers: email_verified = 1 (see the header), so their first Google sign-in links in.
let sql = `INSERT INTO auth_users (id, email, password_hash, name, email_verified, email_verified_at, created_at, updated_at)
  VALUES (${id}, ${q(email)}, ${q(NO_PASSWORD)}, ${q(name)}, ${role === 'admin' ? 1 : 0}, ${q(now)}, ${q(now)}, ${q(now)});
INSERT INTO profiles (id, display_name, email, role, tournament_id, created_at, updated_at)
  VALUES (${id}, ${q(name)}, ${q(email)}, ${q(role)}, ${captainTournamentId ? q(captainTournamentId) : 'NULL'}, ${q(now)}, ${q(now)});`;
if (role === 'captain' && team) {
  sql += `\nUPDATE teams SET captain_user_id = ${id}, updated_at = ${q(now)} WHERE id = ${q(team)} AND captain_user_id IS NULL;`;
}
if (role === 'admin') {
  sql += `
INSERT INTO tournament_members (tournament_id, user_id, role, created_at)
  SELECT t.id, ${id}, 'owner', ${q(now)} FROM tournaments t
   WHERE NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.tournament_id = t.id AND m.role = 'owner');
UPDATE auth_users SET platform_role = 'admin', is_platform_admin = 1
 WHERE id = ${id} AND NOT EXISTS (SELECT 1 FROM auth_users WHERE platform_role = 'admin' OR is_platform_admin = 1);`;
  if (tournament) {
    sql += `\n${membershipSql(tournament.id, id)}`;
  }
}

d1File(sql, `does ${email} already exist?`);

// Confirm the account exists.
const check = d1<{ n: number; platform: number }>(
  `SELECT COUNT(*) AS n, MAX(u.platform_role = 'admin') AS platform FROM auth_users u WHERE u.id = ${id}`,
)[0];
if (check?.n !== 1) fail(`the account ${email} was not written`);

console.log(`Created ${role} ${email} in ${target.slice(2)} D1 "${db}"${team ? `, captain of team ${team}` : ''}.`);
if (role === 'admin') {
  const owned = d1<{ slug: string; role: string }>(
    `SELECT t.slug, m.role FROM tournament_members m JOIN tournaments t ON t.id = m.tournament_id WHERE m.user_id = ${q(userId)} ORDER BY m.role DESC, t.slug`,
  );
  console.log(owned.length ? `Tournaments: ${owned.map(o => `${o.slug} (${o.role})`).join(', ')}.` : 'Tournaments: none yet (they can create one after signing in).');
  if (check.platform === 1) console.log('This account is the platform admin (acts as owner of every tournament).');
  if (tournament && roleIn(userId, tournament.id) !== tournamentRole) {
    console.log(`note: asked for ${tournamentRole} of ${tournament.slug}; it already has an owner, so the account is ${roleIn(userId, tournament.id) ?? 'not a member'} there.`);
  }
}
if (captainTournamentId) console.log(`Bound to tournament ${captainTournamentId}.`);
if (role === 'admin') console.log(`Sign in with "Continue with Google" as ${email} (the address must be that Google account's).`);
else console.log('Give the captain an invite link: node scripts/cf-invite.ts.');
