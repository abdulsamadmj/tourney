#!/usr/bin/env node
/**
 * Create a captain for a team and print their private invite link, or issue a new link.
 *
 *   npm run cf:invite -- --team <slug|id> --name "Captain Name" [--email cap@club.com] [--remote]
 *   npm run cf:invite -- --team <slug|id> --regenerate [--remote]     # new link, old one stops working
 *   npm run cf:invite -- --team <slug|id> --revoke [--remote]         # turn the link off
 *
 * The link is https://<origin>/invite#<token>. The token is generated here and only its
 * SHA-256 is written to D1, so the link is printed once: keep it, or regenerate it.
 *
 * Options: --local (default) | --remote, --db <name> (default tourney),
 *          --origin <url> (default $TOURNEY_ORIGIN, else https://tourney.samadmj4.workers.dev
 *          for --remote and http://localhost:8787 for --local), --persist-to <dir> (local state)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INSERT_INVITES_SQL, inviteJson, inviteUrl, makeInvite, placeholderEmail } from '../worker/auth/invite.ts';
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
const teamRef = opt('team') ?? fail('--team <slug|id> is required');
if (!/^[A-Za-z0-9_-]{1,80}$/.test(teamRef)) fail('invalid --team');
const mode = flag('revoke') ? 'revoke' : flag('regenerate') ? 'regenerate' : 'create';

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

const teams = d1<{ id: string; name: string; captain_user_id: string | null }>(
  `SELECT id, name, captain_user_id FROM teams WHERE slug = ${q(teamRef)} OR id = ${q(teamRef)}`,
);
if (teams.length !== 1) fail(teams.length ? `--team ${teamRef} matches ${teams.length} teams; use the team id` : `no team with slug or id ${teamRef}`);
const team = teams[0];
const now = new Date();
const iso = now.toISOString();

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
INSERT INTO profiles (id, display_name, email, role, created_at, updated_at)
  VALUES (${q(userId)}, ${q(name)}, ${email ? q(email) : 'NULL'}, 'captain', ${q(iso)}, ${q(iso)});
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
    d1File(`${revokeSql(userId)}\n${insertSql(invite)}`);
    console.log(`New invite link for ${team.name}'s captain (the old one no longer works), valid until ${invite.expiresAt.slice(0, 10)}:`);
    console.log(inviteUrl(origin, invite.token));
  }
}
