#!/usr/bin/env node
/**
 * Create a captain for a team and print their private invite link, or issue a new link.
 * Also prints co-admin invite links for a tournament.
 *
 *   npm run cf:invite -- --team <slug|id> --name "Captain Name" [--tournament <slug|id>] [--remote]
 *   npm run cf:invite -- --team <slug|id> --regenerate [--remote]     # new link, old one stops working
 *   npm run cf:invite -- --team <slug|id> --revoke [--remote]         # turn the link off
 *   npm run cf:invite -- --co-admin --tournament <slug|id> [--label "Treasurer"] [--remote]
 *
 * Captain links are https://<origin>/invite#<token>. A captain is only a player (migration 0021,
 * docs/design/CAPTAIN_AS_PLAYER.md): --name picks the player of that name on the team (or on no
 * team: they join the squad), else adds one; the player is flagged players.is_captain and signs in
 * with their own account (players.user_id, made here when missing). No profile is written. Team
 * slugs are unique only inside a tournament, so pass --tournament when a slug matches teams in
 * several tournaments.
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
import { INSERT_INVITES_SQL, NO_PASSWORD, inviteJson, inviteUrl, makeInvite, placeholderEmail, randomToken, sha256Hex } from '../worker/auth/invite.ts';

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

const captainOf = (col: string) =>
  `(SELECT cp.${col} FROM team_members cm JOIN players cp ON cp.id = cm.player_id WHERE cm.team_id = tm.id AND cp.is_captain = 1)`;
const teams = d1<{ id: string; name: string; tournament_id: string; captain_player_id: string | null; captain_user_id: string | null }>(
  `SELECT tm.id, tm.name, tm.tournament_id, ${captainOf('id')} AS captain_player_id, ${captainOf('user_id')} AS captain_user_id FROM teams tm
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

/** SQL that gives player `playerId` the new sign-in account `userId` (a credential only: no profile). */
const accountSql = (userId: string, playerId: string, name: string) =>
  `INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at)
  VALUES (${q(userId)}, ${q(placeholderEmail(userId))}, ${q(NO_PASSWORD)}, ${q(name)}, ${q(iso)}, ${q(iso)});
UPDATE players SET user_id = ${q(userId)}, updated_at = ${q(iso)} WHERE id = ${q(playerId)} AND user_id IS NULL;`;

/** The invite INSERT with its JSON parameter inlined (wrangler --file takes no bindings). */
const insertSql = (invite: Awaited<ReturnType<typeof makeInvite>>) =>
  INSERT_INVITES_SQL.replace('json_each(?)', `json_each(${q(JSON.stringify([inviteJson(invite)]))})`) + ';';

if (mode === 'create') {
  if (team.captain_player_id) fail(`team "${team.name}" already has a captain; use --regenerate for a new link`);
  const name = opt('name')?.trim() || fail('--name is required');
  if (opt('email')) console.error('note: --email is ignored (a captain has no profile to keep it on).');
  // The captain's player: same name on this team, else on no team (not withdrawn), else a new one.
  const same = d1<{ id: string; full_name: string; user_id: string | null; registration_status: string; team_id: string | null }>(
    `SELECT pl.id, pl.full_name, pl.user_id, pl.registration_status, m.team_id
       FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id
      WHERE pl.tournament_id = ${q(team.tournament_id)} AND lower(trim(pl.full_name)) = lower(${q(name)})
      ORDER BY CASE WHEN m.team_id = ${q(team.id)} THEN 0 WHEN m.team_id IS NULL THEN 1 ELSE 2 END, pl.created_at, pl.id`,
  );
  const found = same.find(p => p.team_id === team.id || (!p.team_id && p.registration_status !== 'withdrawn')) ?? null;
  if (!found && same.length) fail(`a player called ${same[0].full_name} plays for another team (or is withdrawn); pick another name or fix the player first`);
  const playerId = found?.id ?? crypto.randomUUID();
  const userId = found?.user_id ?? crypto.randomUUID();
  const invite = await makeInvite(userId, now);
  const sql: string[] = [];
  if (!found) {
    sql.push(`INSERT INTO players (id, tournament_id, full_name, position, registration_status, created_at, updated_at)
  VALUES (${q(playerId)}, ${q(team.tournament_id)}, ${q(name)}, 'ALL_ROUNDER', 'pre_registered', ${q(iso)}, ${q(iso)});`);
  }
  if (!found?.user_id) sql.push(accountSql(userId, playerId, found?.full_name ?? name));
  if (!found || !found.team_id) {
    sql.push(`DELETE FROM auction_players WHERE player_id = ${q(playerId)} AND status <> 'sold';
UPDATE players SET registration_status = 'pre_registered', updated_at = ${q(iso)} WHERE id = ${q(playerId)} AND registration_status = 'auction_pool';
INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, assigned_at)
  VALUES (${q(crypto.randomUUID())}, ${q(team.tournament_id)}, ${q(team.id)}, ${q(playerId)}, 'captain', 0, ${q(iso)});`);
  }
  // After the squad row: the database refuses a captain on no squad, or a second captain.
  sql.push(`UPDATE players SET is_captain = 1, updated_at = ${q(iso)} WHERE id = ${q(playerId)};`, insertSql(invite));
  d1File(sql.join('\n'));
  console.log(`${found ? 'Made' : 'Created'} captain ${found?.full_name ?? name} of ${team.name} in ${target.slice(2)} D1 "${db}".`);
  console.log(`Invite link (shown once, valid until ${invite.expiresAt.slice(0, 10)}):\n${inviteUrl(origin, invite.token)}`);
} else {
  const playerId = team.captain_player_id ?? fail(`team "${team.name}" has no captain; create one with --name`);
  if (mode === 'revoke') {
    if (!team.captain_user_id) fail(`${team.name}'s captain has no sign-in yet; nothing to revoke`);
    d1File(revokeSql(team.captain_user_id!));
    console.log(`Revoked the invite link of ${team.name}'s captain; their link-based sessions are signed out.`);
  } else {
    const userId = team.captain_user_id ?? crypto.randomUUID();
    const invite = await makeInvite(userId, now);
    const nameRow = d1<{ full_name: string }>(`SELECT full_name FROM players WHERE id = ${q(playerId)}`)[0];
    d1File(`${team.captain_user_id ? revokeSql(userId) : accountSql(userId, playerId, nameRow?.full_name ?? 'Captain')}
${insertSql(invite)}`);
    console.log(`New invite link for ${team.name}'s captain (the old one no longer works), valid until ${invite.expiresAt.slice(0, 10)}:`);
    console.log(inviteUrl(origin, invite.token));
  }
}
