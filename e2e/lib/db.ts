/**
 * Local D1 helpers for the e2e suite: migrations (whole chain, or 0001-0004 the way production
 * got them, then 0005 through `wrangler d1 migrations apply`), a production-like seed and
 * queries. Everything runs against a `--persist-to` directory of the caller; the shared
 * .wrangler/ state is never touched.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeInvite, sha256Hex } from '../../worker/auth/invite.ts';
import { ROOT, WRANGLER, type ProdSeed } from './env.ts';

const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };

function wrangler(args: string[]): string {
  try {
    return execFileSync(WRANGLER, args, { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer; message: string };
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed: ${err.stderr?.toString() || err.stdout?.toString() || err.message}`);
  }
}

export const MIGRATIONS = readdirSync(join(ROOT, 'migrations'))
  .filter(f => /^\d{4}_.*\.sql$/.test(f))
  .sort();

/** `wrangler d1 migrations apply`: every pending migration. Returns wrangler's output. */
export function migrate(persist: string): string {
  return wrangler(['d1', 'migrations', 'apply', 'tourney', '--local', '--persist-to', persist]);
}

/** Run a SQL file. */
export function execFile(persist: string, file: string): void {
  wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--file', file]);
}

/** Rows of every statement of a SQL file (read-only files: preflight and checks). */
export function queryFile<T = Record<string, unknown>>(persist: string, file: string): T[][] {
  const out = wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--json', '--file', file]);
  return (JSON.parse(out.slice(out.indexOf('['))) as { results: T[] }[]).map(r => r.results);
}

/** Rows of the last statement of `sql`. */
export function query<T = Record<string, unknown>>(persist: string, sql: string): T[] {
  const out = wrangler(['d1', 'execute', 'tourney', '--local', '--persist-to', persist, '--yes', '--json', '--command', sql]);
  const parsed = JSON.parse(out.slice(out.indexOf('['))) as { results: T[] }[];
  return parsed[parsed.length - 1]?.results ?? [];
}

/**
 * The production path: 0001-0004 were applied by hand (D1 import) and recorded in
 * d1_migrations, so `wrangler d1 migrations apply` later applies only the new files.
 * Applies migrations up to and including `last` that way.
 */
export function applyByHand(persist: string, dir: string, last: string): void {
  const files = MIGRATIONS.filter(f => f <= last);
  const sql = [
    ...files.map(f => readFileSync(join(ROOT, 'migrations', f), 'utf8')),
    `CREATE TABLE IF NOT EXISTS d1_migrations(
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       name TEXT UNIQUE,
       applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
     );`,
    ...files.map(f => `INSERT INTO d1_migrations (name) VALUES ('${f}');`),
  ].join('\n');
  const file = join(dir, `by-hand-${last}.sql`);
  writeFileSync(file, sql);
  execFile(persist, file);
}

const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

/** A PBKDF2 hash as the pre-0008 Worker stored them (the value never verifies; nothing checks passwords any more). */
export const OLD_PASSWORD_HASH = 'pbkdf2_sha256$20000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
/** password_hash of captain accounts before 0008. */
export const OLD_CAPTAIN_HASH = '!invite-only';

/**
 * Data shaped like production before multi-tenant (schema 0001-0004): the "Tourney Cup 2026"
 * row from 0004, one admin account (admin@tourney.app, with a password hash), two "Sim" teams
 * whose captains are invite-link accounts with real emails (as the pre-0005 code stored them),
 * wallets, invites, and 8 auction-pool players. Uses only pre-0005 columns. The admin's Google
 * account (linked in production before 0008) is added after 0006 by `adminGoogleSql`.
 */
export async function prodSeedSql(): Promise<{ sql: string; seed: ProdSeed }> {
  const now = new Date();
  const at = now.toISOString();
  const lines: string[] = [];
  const insert = (table: string, row: Record<string, string | number | null>) =>
    lines.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`);
  const T = `(SELECT id FROM tournaments WHERE slug = 'tourney-cup-2026')`;
  const raw = (table: string, cols: string[], values: string[]) => lines.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${values.join(', ')});`);

  const admin = { id: crypto.randomUUID(), email: 'admin@tourney.app' };
  const created = new Date(now.getTime() - 86_400_000).toISOString();
  insert('auth_users', { id: admin.id, email: admin.email, password_hash: OLD_PASSWORD_HASH, created_at: created, updated_at: created });
  insert('profiles', { id: admin.id, display_name: 'Tourney Admin', email: admin.email, role: 'admin', created_at: created, updated_at: created });

  const captains: ProdSeed['captains'] = [];
  const teams = [
    { name: 'Sim United', slug: 'sim-united', color: '#dc2626', captain: 'Sim Captain One', email: 'captain1@sim.tourney.app' },
    { name: 'Sim Rovers', slug: 'sim-rovers', color: '#1d4ed8', captain: 'Sim Captain Two', email: 'captain2@sim.tourney.app' },
  ];
  const invites = [];
  for (const t of teams) {
    const userId = crypto.randomUUID();
    const teamId = crypto.randomUUID();
    insert('auth_users', { id: userId, email: t.email, password_hash: OLD_CAPTAIN_HASH, created_at: at, updated_at: at });
    insert('profiles', { id: userId, display_name: t.captain, email: t.email, role: 'captain', created_at: at, updated_at: at });
    raw('teams', ['id', 'tournament_id', 'name', 'slug', 'primary_color', 'captain_user_id', 'created_at', 'updated_at'], [q(teamId), T, q(t.name), q(t.slug), q(t.color), q(userId), q(at), q(at)]);
    raw('team_wallets', ['id', 'tournament_id', 'team_id', 'allocated_tokens', 'spent_tokens', 'updated_at'], [q(crypto.randomUUID()), T, q(teamId), '1000', '0', q(at)]);
    const invite = await makeInvite(userId, now);
    invites.push(invite);
    captains.push({ name: t.captain, team: t.name, token: invite.token });
  }
  for (const inv of invites) {
    insert('invites', { id: inv.id, user_id: inv.userId, token_hash: inv.tokenHash, created_at: inv.createdAt, expires_at: inv.expiresAt });
  }

  const players = ['Sim Keeper', 'Sim Stopper', 'Sim Fullback', 'Sim Anchor', 'Sim Playmaker', 'Sim Winger', 'Sim Striker', 'Sim Poacher'];
  players.forEach((name, i) => {
    const playerId = crypto.randomUUID();
    raw('players', ['id', 'tournament_id', 'full_name', 'position', 'registration_status', 'notes', 'created_at', 'updated_at'], [
      q(playerId), T, q(name), q(['GK', 'DEF', 'DEF', 'MID', 'MID', 'FWD', 'FWD', 'FWD'][i]), q('auction_pool'), q('Simulation sample player'), q(at), q(at),
    ]);
    raw('auction_players', ['id', 'tournament_id', 'player_id', 'order_index', 'status', 'starting_bid'], [q(crypto.randomUUID()), T, q(playerId), String(i + 1), q('upcoming'), '50']);
  });

  const mateToken = (await makeInvite(crypto.randomUUID(), now)).token;
  return {
    sql: lines.join('\n') + '\n',
    seed: {
      slug: 'tourney-cup-2026',
      tournamentName: 'Tourney Cup 2026',
      admin: { email: admin.email, google: { sub: 'google-sub-tourney-owner', email: 'owner.personal@gmail.example' } },
      captains,
      players,
      squadMate: { name: 'Sim Squad Mate', team: teams[0].name, phone: '+447700900901', token: mateToken },
    },
  };
}

/**
 * Production as of 0020 (2026-12-09), on top of prodSeedSql after 0005-0020: what the 0019 and 0020
 * code added there before migration 0021, in their shape. A pre-registered player on the first Sim
 * team's squad with a phone, and their player sign-in link (0019 player_accounts: a profile-less
 * account) with an open session; the first captain's account number (profiles.phone). Run after
 * 0020, before `wrangler d1 migrations apply` gives 0021.
 */
export async function prod0020Sql(seed: ProdSeed): Promise<string> {
  const now = new Date();
  const at = now.toISOString();
  const later = new Date(now.getTime() + 20 * 86_400_000).toISOString();
  const T = `(SELECT id FROM tournaments WHERE slug = ${q(seed.slug)})`;
  const team = `(SELECT id FROM teams WHERE name = ${q(seed.squadMate.team)} AND tournament_id = ${T})`;
  const mate = crypto.randomUUID();
  const login = crypto.randomUUID();
  const invite = crypto.randomUUID();
  const tokenHash = await sha256Hex(seed.squadMate.token);
  return `
INSERT INTO players (id, tournament_id, full_name, position, registration_status, phone, created_at, updated_at)
  VALUES (${q(mate)}, ${T}, ${q(seed.squadMate.name)}, 'DEF', 'pre_registered', ${q(seed.squadMate.phone)}, ${q(at)}, ${q(at)});
INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, assigned_at)
  VALUES (${q(crypto.randomUUID())}, ${T}, ${team}, ${q(mate)}, 'pre_registered', 0, ${q(at)});
INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at) VALUES (${q(login)}, ${q(`${login}@invite.invalid`)}, '!no-password', ${q(seed.squadMate.name)}, ${q(at)}, ${q(at)});
INSERT INTO player_accounts (player_id, user_id, tournament_id, created_at) VALUES (${q(mate)}, ${q(login)}, ${T}, ${q(at)});
INSERT INTO invites (id, user_id, token_hash, created_at, expires_at) VALUES (${q(invite)}, ${q(login)}, ${q(tokenHash)}, ${q(at)}, ${q(later)});
INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, invite_id) VALUES (${q(`e2e-mate-${invite}`)}, ${q(login)}, ${q(at)}, ${q(later)}, ${q(at)}, ${q(invite)});
UPDATE profiles SET phone = '+919876500001' WHERE role = 'captain' AND display_name = ${q(seed.captains[0].name)};
`;
}

/**
 * Production after 0006: the admin linked a Google account (another address) while signed in, and
 * Google sign-in is switched on. Run after 0006 (before or after 0008).
 */
export function adminGoogleSql(seed: ProdSeed): string {
  const at = new Date().toISOString();
  return `INSERT INTO auth_accounts (id, account_id, provider_id, user_id, scope, created_at, updated_at)
  SELECT 'google_admin', ${q(seed.admin.google.sub)}, 'google', id, 'openid,email,profile', ${q(at)}, ${q(at)} FROM auth_users WHERE email = ${q(seed.admin.email)};
INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('google_signin', '"on"');
`;
}

/**
 * Applies migrations `first`..`last` (inclusive) by hand and records them in d1_migrations, on a
 * database where the earlier ones are already recorded (a later `migrate` then starts after `last`).
 */
export function applyRange(persist: string, dir: string, first: string, last: string): void {
  const files = MIGRATIONS.filter(f => f >= first && f <= last);
  const sql = [...files.map(f => readFileSync(join(ROOT, 'migrations', f), 'utf8')), ...files.map(f => `INSERT INTO d1_migrations (name) VALUES ('${f}');`)].join('\n');
  const file = join(dir, `range-${first}-${last}.sql`);
  writeFileSync(file, sql);
  execFile(persist, file);
}

/** Section 9.2 of the plan: the backfill checks, with the expected values for one tournament. */
export const BACKFILL_CHECKS: { name: string; sql: string; expect: (rows: Record<string, unknown>[]) => boolean }[] = [
  {
    name: 'every tournament has exactly one owner',
    sql: `SELECT t.slug, COUNT(m.user_id) AS owners FROM tournaments t
            LEFT JOIN tournament_members m ON m.tournament_id = t.id AND m.role = 'owner' GROUP BY t.id`,
    expect: rows => rows.length > 0 && rows.every(r => r.owners === 1),
  },
  {
    name: 'no admin lost access',
    sql: `SELECT COUNT(*) AS n FROM profiles p CROSS JOIN tournaments t
           WHERE p.role = 'admin' AND NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.user_id = p.id AND m.tournament_id = t.id)`,
    expect: rows => rows[0]?.n === 0,
  },
  {
    name: 'every captain is bound to a tournament',
    sql: `SELECT COUNT(*) AS n FROM profiles WHERE role = 'captain' AND tournament_id IS NULL`,
    expect: rows => rows[0]?.n === 0,
  },
  {
    name: 'captain binding matches the team',
    sql: `SELECT COUNT(*) AS n FROM teams tm JOIN profiles p ON p.id = tm.captain_user_id WHERE p.tournament_id <> tm.tournament_id`,
    expect: rows => rows[0]?.n === 0,
  },
  {
    name: 'one platform admin',
    sql: `SELECT COUNT(*) AS n FROM auth_users WHERE is_platform_admin = 1`,
    expect: rows => rows[0]?.n === 1,
  },
];
