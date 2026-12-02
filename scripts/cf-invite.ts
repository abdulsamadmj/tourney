#!/usr/bin/env node
/**
 * Create a captain for a team and print their private invite link, or issue a new link.
 * Also prints co-admin invite links for a tournament.
 *
 *   npm run cf:invite -- --team <slug|id> --name "Captain Name" [--email cap@club.com] [--tournament <slug|id>] [--remote]
 *   npm run cf:invite -- --team <slug|id> --regenerate [--remote]     # new link, old one stops working
 *   npm run cf:invite -- --team <slug|id> --revoke [--remote]         # turn the link off
 *   npm run cf:invite -- --co-admin --tournament <slug|id> [--label "Treasurer"] [--remote]
 *
 * Captain links are https://<origin>/invite#<token>; the captain is bound to the team's
 * tournament (profiles.tournament_id). Team slugs are unique only inside a tournament, so pass
 * --tournament when a slug matches teams in several tournaments.
 * Co-admin links are https://<origin>/join#<token>: single use, 7 days, accepted by a signed-in
 * organiser account.
 * The token is generated here and only its SHA-256 is written to D1, so a link is printed once:
 * keep it, or make a new one.
 *
 * Options: --local (default) | --remote, --db <name> (default tourney),
 *          --origin <url> (default $TOURNEY_ORIGIN, else https://tourney.samadmj4.workers.dev
 *          for --remote and http://localhost:8787 for --local), --persist-to <dir> (local state)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INSERT_INVITES_SQL, inviteJson, inviteUrl, makeInvite, placeholderEmail, randomToken, sha256Hex } from '../worker/auth/invite.ts';
import { NO_PASSWORD } from '../worker/auth/password.ts';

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

const remote = flag('remote');
const target = remote ? '--remote' : '--local';
const db = opt('db') ?? 'tourney';
const persistTo = opt('persist-to');
const localState = !remote && persistTo ? ['--persist-to', persistTo] : [];
const origin = (opt('origin') ?? process.env.TOURNEY_ORIGIN ?? (remote ? 'https://tourney.samadmj4.workers.dev' : 'http://localhost:8787')).replace(/\/+$/, '');
const tournamentRef = opt('tournament');
if (tournamentRef && !/^[A-Za-z0-9_-]{1,80}$/.test(tournamentRef)) fail('invalid --tournament');
const coAdmin = flag('co-admin');
const teamRef = coAdmin ? '' : (opt('team') ?? fail('--team <slug|id> is required'));
if (!coAdmin && !/^[A-Za-z0-9_-]{1,80}$/.test(teamRef)) fail('invalid --team');
const mode = flag('revoke') ? 'revoke' : flag('regenerate') ? 'regenerate' : 'create';
/** Co-admin links: same lifetime as the Worker's MEMBER_INVITE_TTL_DAYS (worker/limits.ts). */
const MEMBER_INVITE_TTL_DAYS = 7;

function d1<T>(sql: string): T[] {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', db, target, ...localState, '--json', '--command', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return (JSON.parse(out) as { results: T[] }[])[0]?.results ?? [];
}

function d1File(sql: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'tf-invite-'));
  const file = join(dir, 'invite.sql');
  writeFileSync(file, sql + '\n', { mode: 0o600 });
  try {
    execFileSync('npx', ['wrangler', 'd1', 'execute', db, target, ...localState, '--yes', '--file', file], { stdio: ['ignore', 'ignore', 'inherit'] });
  } catch {
    fail('wrangler d1 execute failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const now = new Date();
const iso = now.toISOString();

if (coAdmin) {
  if (!tournamentRef) fail('--co-admin needs --tournament <slug|id>');
  const rows = d1<{ id: string; name: string; owner_id: string | null }>(
    `SELECT t.id, t.name, (SELECT user_id FROM tournament_members m WHERE m.tournament_id = t.id AND m.role = 'owner') AS owner_id
       FROM tournaments t WHERE t.slug = ${q(tournamentRef!)} OR t.id = ${q(tournamentRef!)}`,
  );
  if (rows.length !== 1) fail(rows.length ? `--tournament ${tournamentRef} matches ${rows.length} tournaments; use the id` : `no tournament with slug or id ${tournamentRef}`);
  const t = rows[0];
  const label = opt('label')?.trim().slice(0, 80) || null;
  const token = randomToken();
  const expires = new Date(now.getTime() + MEMBER_INVITE_TTL_DAYS * 86_400_000).toISOString();
  d1File(`INSERT INTO member_invites (id, tournament_id, role, token_hash, label, created_by, created_at, expires_at)
  VALUES (${q(crypto.randomUUID())}, ${q(t.id)}, 'admin', ${q(await sha256Hex(token))}, ${label ? q(label) : 'NULL'}, ${t.owner_id ? q(t.owner_id) : 'NULL'}, ${q(iso)}, ${q(expires)});`);
  console.log(`Co-admin invite for ${t.name} (single use, shown once, valid until ${expires.slice(0, 10)}):`);
  console.log(`${origin}/join#${token}`);
  process.exit(0);
}

const teams = d1<{ id: string; name: string; tournament_id: string; captain_user_id: string | null }>(
  `SELECT tm.id, tm.name, tm.tournament_id, tm.captain_user_id FROM teams tm
    WHERE (tm.slug = ${q(teamRef)} OR tm.id = ${q(teamRef)})${
      tournamentRef ? ` AND tm.tournament_id IN (SELECT id FROM tournaments WHERE slug = ${q(tournamentRef)} OR id = ${q(tournamentRef)})` : ''
    }`,
);
if (teams.length !== 1) {
  fail(
    teams.length
      ? `--team ${teamRef} matches ${teams.length} teams; add --tournament <slug> or use the team id`
      : `no team with slug or id ${teamRef}${tournamentRef ? ` in tournament ${tournamentRef}` : ''}`,
  );
}
const team = teams[0];

/** SQL that revokes a user's open links and ends the sessions they opened. */
const revokeSql = (userId: string) =>
  `UPDATE invites SET revoked_at = ${q(iso)} WHERE user_id = ${q(userId)} AND revoked_at IS NULL;
DELETE FROM sessions WHERE user_id = ${q(userId)} AND invite_id IS NOT NULL;`;

/** The invite INSERT with its JSON parameter inlined (wrangler --file takes no bindings). */
const insertSql = (invite: Awaited<ReturnType<typeof makeInvite>>) =>
  INSERT_INVITES_SQL.replace('json_each(?)', `json_each(${q(JSON.stringify([inviteJson(invite)]))})`) + ';';

if (mode === 'create') {
  if (team.captain_user_id) fail(`team "${team.name}" already has a captain; use --regenerate for a new link`);
  const name = opt('name')?.trim() || fail('--name is required');
  const email = opt('email')?.trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid --email');
  const userId = crypto.randomUUID();
  const invite = await makeInvite(userId, now);
  d1File(`INSERT INTO auth_users (id, email, password_hash, created_at, updated_at)
  VALUES (${q(userId)}, ${q(email ?? placeholderEmail(userId))}, ${q(NO_PASSWORD)}, ${q(iso)}, ${q(iso)});
INSERT INTO profiles (id, display_name, email, role, tournament_id, created_at, updated_at)
  VALUES (${q(userId)}, ${q(name)}, ${email ? q(email) : 'NULL'}, 'captain', ${q(team.tournament_id)}, ${q(iso)}, ${q(iso)});
UPDATE teams SET captain_user_id = ${q(userId)}, updated_at = ${q(iso)} WHERE id = ${q(team.id)} AND captain_user_id IS NULL;
${insertSql(invite)}`);
  console.log(`Created captain ${name} for ${team.name} in ${target.slice(2)} D1 "${db}".`);
  console.log(`Invite link (shown once, valid until ${invite.expiresAt.slice(0, 10)}):\n${inviteUrl(origin, invite.token)}`);
} else {
  const userId = team.captain_user_id ?? fail(`team "${team.name}" has no captain; create one with --name`);
  if (mode === 'revoke') {
    d1File(revokeSql(userId));
    console.log(`Revoked the invite link of ${team.name}'s captain; their link-based sessions are signed out.`);
  } else {
    const invite = await makeInvite(userId, now);
    // Also binds a captain made before multi-tenancy to the team's tournament.
    d1File(`${revokeSql(userId)}
UPDATE profiles SET tournament_id = ${q(team.tournament_id)} WHERE id = ${q(userId)} AND role = 'captain' AND tournament_id IS NULL;
${insertSql(invite)}`);
    console.log(`New invite link for ${team.name}'s captain (the old one no longer works), valid until ${invite.expiresAt.slice(0, 10)}:`);
    console.log(inviteUrl(origin, invite.token));
  }
}
