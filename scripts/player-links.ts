#!/usr/bin/env node
/**
 * A private sign-in link for every player of a tournament (players with a phone), written to a
 * file for tools/wa-live/send-dms.mjs: the same links the admin copies one by one from the Players
 * page (POST /api/admin/players/:id/login-link, worker/routes/players.ts): an account is made for a
 * player without one, nobody is signed out, and links beyond the newest MAX_PLAYER_LINKS retire.
 * A captain's link signs them in as captain (lineups); everyone else's opens their player page.
 *
 *   node scripts/player-links.ts --tournament <slug> --out <file.json> [--remote] [--persist-to dir]
 *
 * The output holds links and phone numbers: it is written with mode 600 and never printed. Keep it
 * outside the repository. The token is made here and only its SHA-256 is stored, so the file is the
 * only copy of each link.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { INSERT_INVITES_SQL, NO_PASSWORD, inviteJson, inviteUrl, makeInvite, placeholderEmail } from '../worker/auth/invite.ts';

const MAX_PLAYER_LINKS = 5; // worker/routes/players.ts
/** wrangler run by node directly (npx needs a shell on Windows, which splits the SQL). Run from the repo root. */
const WRANGLER = resolve('node_modules', 'wrangler', 'bin', 'wrangler.js');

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
const persistTo = opt('persist-to');
const localState = !remote && persistTo ? ['--persist-to', persistTo] : [];
const origin = (opt('origin') ?? (remote ? 'https://tourney.samadmj4.workers.dev' : 'http://localhost:8787')).replace(/\/+$/, '');
const slug = opt('tournament') ?? fail('--tournament <slug> is required');
if (!/^[A-Za-z0-9_-]{1,80}$/.test(slug)) fail('invalid --tournament');
const out = resolve(opt('out') ?? fail('--out <file.json> is required'));

function d1<T>(sql: string): T[] {
  const res = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'tourney', target, ...localState, '--json', '--command', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return (JSON.parse(res) as { results: T[] }[])[0]?.results ?? [];
}

function d1File(sql: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'tf-links-'));
  const file = join(dir, 'links.sql');
  writeFileSync(file, sql + '\n', { mode: 0o600 });
  try {
    execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'tourney', target, ...localState, '--yes', '--file', file], { stdio: ['ignore', 'ignore', 'inherit'] });
  } catch {
    fail('wrangler d1 execute failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Row = { id: string; full_name: string; phone: string | null; user_id: string | null; is_captain: number; team_name: string | null; category: string | null; tournament_name: string };
// The sport and badminton's event names (0022: tournaments.sport, teams.category; older databases have neither).
const [tour] = d1<Record<string, unknown>>(`SELECT t.*, s.extra_settings FROM tournaments t LEFT JOIN tournament_settings s ON s.tournament_id = t.id WHERE t.slug = ${q(slug)}`);
if (!tour) fail(`no tournament ${slug}`);
const sport = tour.sport === 'badminton' ? 'badminton' : 'football';
const categoryNames = new Map<string, string>();
try {
  const extra = JSON.parse(String(tour.extra_settings ?? '{}')) as { badminton?: { categories?: { id: string; name: string }[] } };
  for (const c of extra.badminton?.categories ?? []) categoryNames.set(c.id, c.name);
} catch {
  // no categories
}
const players = d1<Row>(
  `SELECT p.id, p.full_name, p.phone, p.user_id, p.is_captain, t.name AS team_name, ${sport === 'badminton' ? 't.category' : 'NULL'} AS category, tr.name AS tournament_name
     FROM players p JOIN tournaments tr ON tr.id = p.tournament_id
     LEFT JOIN team_members tm ON tm.player_id = p.id AND tm.tournament_id = p.tournament_id
     LEFT JOIN teams t ON t.id = tm.team_id
    WHERE tr.slug = ${q(slug)} AND p.registration_status <> 'withdrawn'
    ORDER BY p.is_captain DESC, t.name, p.full_name`,
);
if (!players.length) fail(`no players in ${slug}`);

const now = new Date();
const iso = now.toISOString();
const sql: string[] = [];
const links: {
  player_id: string;
  name: string;
  team: string | null;
  captain: boolean;
  phone: string | null;
  category: string | null;
  category_name: string | null;
  url: string;
  expires_at: string;
}[] = [];
for (const p of players) {
  let userId = p.user_id;
  if (!userId) {
    userId = crypto.randomUUID();
    sql.push(`INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at)
  VALUES (${q(userId)}, ${q(placeholderEmail(userId))}, ${q(NO_PASSWORD)}, ${q(p.full_name.trim().slice(0, 120))}, ${q(iso)}, ${q(iso)});`);
    sql.push(`UPDATE players SET user_id = ${q(userId)}, updated_at = ${q(iso)} WHERE id = ${q(p.id)} AND user_id IS NULL;`);
  }
  const invite = await makeInvite(userId, now);
  sql.push(INSERT_INVITES_SQL.replace('json_each(?)', `json_each(${q(JSON.stringify([inviteJson(invite)]))})`) + ';');
  sql.push(`UPDATE invites SET revoked_at = ${q(iso)}
  WHERE user_id = ${q(userId)} AND revoked_at IS NULL
    AND id NOT IN (SELECT id FROM invites WHERE user_id = ${q(userId)} AND revoked_at IS NULL AND expires_at > ${q(iso)}
                    ORDER BY created_at DESC, id DESC LIMIT ${MAX_PLAYER_LINKS});`);
  links.push({
    player_id: p.id,
    name: p.full_name,
    team: p.team_name,
    captain: p.is_captain === 1,
    phone: p.phone,
    category: p.category,
    category_name: p.category ? categoryNames.get(p.category) ?? p.category : null,
    url: inviteUrl(origin, invite.token),
    expires_at: invite.expiresAt,
  });
}
d1File(sql.join('\n'));
// A player whose account was made by someone else meanwhile kept theirs: their new link would not
// sign them in, so they are left out (run again for them).
const linked = new Map(d1<{ id: string; user_id: string | null }>(`SELECT id, user_id FROM players WHERE id IN (${players.map(p => q(p.id)).join(', ')})`).map(r => [r.id, r.user_id]));
const ok = links.filter((l, i) => linked.get(l.player_id) === (players[i].user_id ?? linked.get(l.player_id)));
writeFileSync(out, JSON.stringify({ tournament: players[0].tournament_name, slug, sport, created_at: iso, links: ok }, null, 1), { mode: 0o600 });
console.log(
  `${ok.length} links (${ok.filter(l => l.captain).length} captains, ${ok.filter(l => !l.phone).length} without a phone) written to ${out}; valid until ${links[0]?.expires_at.slice(0, 10)}.`,
);
