/**
 * Migration chain on local D1 (docs/design/MULTI_TENANT.md 2.2 and 9.2, AUTH_PLATFORM_PLAN.md 9,
 * docs/cloudflare/DEPLOY.md "Google-only rollout" and Part L): a fresh database; one seeded like
 * production before multi-tenant (0001-0004 applied by hand, "Tourney Cup 2026", admin@tourney.app,
 * Sim teams with captains, a few media URLs) that then gets 0005-0008, with the backfill checks of
 * the plans, then the rest; production as it was before 0008 (0001-0007 applied, the admin with a
 * password AND a linked Google account and an open session, captains signed in with invite links)
 * that gets 0008 and the rest; and production as it is today (0001-0020, captain profiles linked
 * to their players, bids by captains, their links and sessions, a player login) that gets 0021
 * (captains are players only, docs/design/CAPTAIN_AS_PLAYER.md), with its preflight and checks.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  BACKFILL_CHECKS,
  MIGRATIONS,
  OLD_PASSWORD_HASH,
  adminGoogleSql,
  applyByHand,
  applyRange,
  execFile,
  migrate,
  prod0020Sql,
  prodSeedSql,
  query,
  queryFile,
} from '../lib/db.ts';

const ownBase = !process.env.E2E_TMP;
const base = process.env.E2E_TMP ?? mkdtempSync(join(tmpdir(), 'tourney-mig-'));
const dirs: string[] = ownBase ? [base] : [];
const fresh = () => {
  const d = mkdtempSync(join(base, 'mig-'));
  dirs.unshift(d);
  return d;
};
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })));

const NEW_TABLES = [
  'tournament_members', 'member_invites', 'rate_events', 'email_tokens', // 0005
  'auth_sessions', 'auth_accounts', 'auth_verifications', 'platform_audit', 'platform_settings', // 0006
  'storage_backends', 'media_objects', 'storage_audit', // 0007
];

describe('migration chain', () => {
  it('applies 0001-0008 to a fresh local D1', () => {
    const dir = fresh();
    const persist = join(dir, 'state');
    const output = migrate(persist);
    for (const m of MIGRATIONS) assert.match(output, new RegExp(m.replace('.', '\\.')), `${m} applied`);
    const applied = query<{ name: string }>(persist, 'SELECT name FROM d1_migrations ORDER BY id').map(r => r.name);
    assert.deepEqual(applied, MIGRATIONS);

    const tables = query<{ name: string }>(persist, `SELECT name FROM sqlite_master WHERE type = 'table'`).map(r => r.name);
    for (const t of NEW_TABLES) assert.ok(tables.includes(t), `table ${t}`);
    const cols = (table: string) => query<{ name: string }>(persist, `PRAGMA table_info(${table})`).map(r => r.name);
    assert.ok(cols('auth_users').includes('is_platform_admin'));
    assert.ok(cols('auth_users').includes('email_verified_at'));
    // 0021: profiles are organisers only (no captain tournament or phone); a captain is a player.
    assert.ok(!cols('profiles').includes('tournament_id'));
    assert.ok(!cols('teams').includes('captain_user_id'));
    assert.ok(cols('players').includes('is_captain') && cols('players').includes('user_id'));
    assert.ok(!tables.includes('player_accounts'));
    assert.ok(cols('tournaments').includes('media_bytes'));
    assert.ok(cols('tournaments').includes('media_count'));
    for (const c of ['name', 'email_verified', 'image', 'platform_role', 'disabled_reason', 'disabled_until']) assert.ok(cols('auth_users').includes(c), `auth_users.${c}`);
    assert.ok(cols('tournaments').includes('disabled_at'));
    assert.ok(cols('auth_accounts').includes('email'), 'auth_accounts.email (0008)');

    // 0004 seeds the one empty tournament; with no admin yet there is nobody to own it.
    assert.deepEqual(query(persist, 'SELECT slug FROM tournaments'), [{ slug: 'tourney-cup-2026' }]);
    assert.deepEqual(query(persist, 'SELECT COUNT(*) AS n FROM tournament_members'), [{ n: 0 }]);
    assert.match(migrate(persist), /No migrations to apply/i, 'a second apply is a no-op');
  });

  it('applies 0005-0008 to a D1 seeded like production before multi-tenant, with the backfill checks; then the rest', async () => {
    const dir = fresh();
    const persist = join(dir, 'state');
    applyByHand(persist, dir, '0004_fresh_start.sql');
    const { sql, seed } = await prodSeedSql();
    // Media uploaded to platform R2 before 0007 (pre-0005 columns only), and one Supabase-era URL.
    const T = `(SELECT id FROM tournaments WHERE slug = '${seed.slug}')`;
    const media = `
      UPDATE players SET photo_url = '/media/player-photos/' || ${T} || '/1700000000000-aa.webp' WHERE full_name = 'Sim Keeper';
      UPDATE players SET photo_url = 'https://abc.supabase.co/storage/v1/object/public/player-photos/x.jpg' WHERE full_name = 'Sim Striker';
      UPDATE teams SET logo_url = '/media/team-logos/' || ${T} || '/1700000000001-bb.png' WHERE slug = 'sim-united';
      UPDATE tournaments SET logo_url = '/media/tournament-assets/' || id || '/1700000000002-cc.png' WHERE slug = '${seed.slug}';
    `;
    const file = join(dir, 'seed.sql');
    writeFileSync(file, sql + media);
    execFile(persist, file);

    const counts = `SELECT (SELECT COUNT(*) FROM tournaments) t, (SELECT COUNT(*) FROM profiles WHERE role = 'admin') a,
                           (SELECT COUNT(*) FROM profiles WHERE role = 'captain') c, (SELECT COUNT(*) FROM teams) tm,
                           (SELECT COUNT(*) FROM players) p, (SELECT COUNT(*) FROM bids) b`;
    const before = query(persist, counts);
    assert.deepEqual(before, [{ t: 1, a: 1, c: 2, tm: 2, p: 8, b: 0 }]);

    // 0005-0008 as production got them (the checks below are about the schema of that time).
    applyRange(persist, dir, '0005_multi_tenant.sql', '0008_google_only.sql');
    assert.deepEqual(query(persist, counts), before, 'row counts unchanged');

    for (const check of BACKFILL_CHECKS) {
      const rows = query(persist, check.sql);
      assert.ok(check.expect(rows), `${check.name}: ${JSON.stringify(rows)}`);
    }
    // The admin owns the tournament and is the platform admin; captains keep their emails.
    assert.deepEqual(
      query(persist, `SELECT u.email, m.role, u.is_platform_admin AS pa, u.email_verified_at IS NOT NULL AS verified
                        FROM tournament_members m JOIN auth_users u ON u.id = m.user_id`),
      [{ email: seed.admin.email, role: 'owner', pa: 1, verified: 1 }],
    );
    assert.deepEqual(
      query(persist, `SELECT p.email, t.slug FROM profiles p JOIN tournaments t ON t.id = p.tournament_id WHERE p.role = 'captain' ORDER BY p.email`),
      [
        { email: 'captain1@sim.tourney.app', slug: seed.slug },
        { email: 'captain2@sim.tourney.app', slug: seed.slug },
      ],
    );

    // 0006 then 0008: the password became a credential row, which 0008 removed with the hash.
    const one = (q: string) => Object.values(query(persist, q)[0] ?? {})[0];
    assert.equal(one(`SELECT COUNT(*) FROM auth_accounts WHERE provider_id = 'credential'`), 0, 'no password sign-in left');
    assert.equal(one(`SELECT COUNT(*) FROM auth_users WHERE password_hash <> '!no-password'`), 0, 'every account has the placeholder');
    assert.equal(one(`SELECT COUNT(*) FROM auth_users WHERE must_change_password <> 0`), 0);
    assert.equal(one(`SELECT COUNT(*) FROM auth_accounts a JOIN profiles p ON p.id = a.user_id WHERE p.role = 'captain'`), 0, 'no captain got a sign-in row');
    assert.deepEqual(query(persist, `SELECT email, platform_role, is_platform_admin FROM auth_users WHERE platform_role = 'admin' OR is_platform_admin = 1`), [
      { email: seed.admin.email, platform_role: 'admin', is_platform_admin: 1 },
    ]);
    assert.equal(one(`SELECT COUNT(*) FROM auth_users u JOIN profiles p ON p.id = u.id WHERE u.name <> p.display_name`), 0, 'names filled');
    assert.deepEqual(query(persist, `SELECT SUM(email_verified) AS verified, SUM(disabled) AS disabled FROM auth_users`), [{ verified: 0, disabled: 0 }]);
    assert.deepEqual(query(persist, `SELECT COUNT(*) AS n FROM tournaments WHERE disabled_at IS NOT NULL`), [{ n: 0 }]);

    // 0007: every /media/ URL has a platform-r2 media_objects row with the same key; other URLs none.
    const objects = query<{ key: string; backend_id: string; status: string }>(persist, 'SELECT key, backend_id, status FROM media_objects ORDER BY key');
    const tid = String(one(`SELECT id FROM tournaments WHERE slug = '${seed.slug}'`));
    assert.deepEqual(objects, [
      { key: `player-photos/${tid}/1700000000000-aa.webp`, backend_id: 'platform-r2', status: 'active' },
      { key: `team-logos/${tid}/1700000000001-bb.png`, backend_id: 'platform-r2', status: 'active' },
      { key: `tournament-assets/${tid}/1700000000002-cc.png`, backend_id: 'platform-r2', status: 'active' },
    ]);
    assert.deepEqual(query(persist, 'SELECT COUNT(*) AS n FROM storage_backends'), [{ n: 0 }]);
    assert.deepEqual(query(persist, 'SELECT COUNT(*) AS n FROM media_objects WHERE tournament_id IS NULL OR tournament_id <> (SELECT id FROM tournaments LIMIT 1)'), [{ n: 0 }]);
    // 0006's repair statement finds no PBKDF2 hash any more (0008 replaced them): it adds nothing.
    const repair = join(dir, 'repair.sql');
    writeFileSync(
      repair,
      `INSERT INTO auth_accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
       SELECT 'cred_' || u.id, u.id, 'credential', u.id, u.password_hash, u.created_at, u.updated_at FROM auth_users u
        WHERE u.password_hash LIKE 'pbkdf2_sha256$%' AND NOT EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential');`,
    );
    execFile(persist, repair);
    assert.equal(one(`SELECT COUNT(*) FROM auth_accounts`), 0);

    // The rest (0009-): wrangler applies only what is not recorded. After 0021 the Sim captains are
    // players on their own squads (created from the accounts: no same-name player existed), flagged,
    // with the same accounts; their profiles are gone and their links still open.
    const output = migrate(persist);
    assert.doesNotMatch(output, /0008_google_only\.sql/, '0001-0008 were recorded');
    assert.match(output, /0021_players_only_captains\.sql/);
    assert.deepEqual(
      query(persist, `SELECT pl.full_name, pl.is_captain, t.name AS team, u.email FROM players pl JOIN team_members m ON m.player_id = pl.id
                        JOIN teams t ON t.id = m.team_id JOIN auth_users u ON u.id = pl.user_id ORDER BY pl.full_name`),
      [
        { full_name: 'Sim Captain One', is_captain: 1, team: 'Sim United', email: 'captain1@sim.tourney.app' },
        { full_name: 'Sim Captain Two', is_captain: 1, team: 'Sim Rovers', email: 'captain2@sim.tourney.app' },
      ],
    );
    assert.equal(one(`SELECT COUNT(*) FROM profiles WHERE role <> 'admin'`), 0);
    assert.equal(one(`SELECT COUNT(*) FROM invites WHERE revoked_at IS NULL`), 2, 'the captain links stay');
    assert.deepEqual(query(persist, 'PRAGMA foreign_key_check'), []);
    assert.match(migrate(persist), /No migrations to apply/i);
  });

  it('applies 0008 to production as it is today: passwords go, Google accounts and sessions stay', async () => {
    const dir = fresh();
    const persist = join(dir, 'state');
    applyByHand(persist, dir, '0004_fresh_start.sql');
    const { sql, seed } = await prodSeedSql();
    const file = join(dir, 'seed.sql');
    writeFileSync(file, sql);
    execFile(persist, file);
    applyRange(persist, dir, '0005_multi_tenant.sql', '0007_byo_storage.sql');
    // Production now: the admin has a credential row (0006 backfill) and a linked Google account,
    // an open organiser session, a captain session and a pending OAuth state.
    const now = new Date();
    const later = new Date(now.getTime() + 86_400_000).toISOString();
    const at = now.toISOString();
    const live = join(dir, 'live.sql');
    writeFileSync(
      live,
      `${adminGoogleSql(seed)}
       UPDATE auth_users SET must_change_password = 1 WHERE email = '${seed.admin.email}';
       INSERT INTO auth_sessions (id, token, user_id, expires_at, created_at, updated_at)
         SELECT 's-admin', 'tokentokentokentokentokentoken01', id, '${later}', '${at}', '${at}' FROM auth_users WHERE email = '${seed.admin.email}';
       INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at)
         SELECT 'captain-session', id, '${at}', '${later}', '${at}' FROM auth_users WHERE email = 'captain1@sim.tourney.app';
       INSERT INTO auth_verifications (id, identifier, value, expires_at, created_at, updated_at) VALUES ('v1', 'oauth:abc', '{}', '${later}', '${at}', '${at}');`,
    );
    execFile(persist, live);
    const one = (q: string) => Object.values(query(persist, q)[0] ?? {})[0];
    assert.equal(one(`SELECT COUNT(*) FROM auth_accounts WHERE provider_id = 'credential'`), 1, 'before: the admin has a password');
    assert.equal(one(`SELECT password_hash FROM auth_users WHERE email = '${seed.admin.email}'`), OLD_PASSWORD_HASH);
    const before = query(persist, `SELECT (SELECT COUNT(*) FROM auth_users) AS users, (SELECT COUNT(*) FROM profiles WHERE role = 'admin') AS profiles, (SELECT COUNT(*) FROM tournament_members) AS members`);

    const output = migrate(persist);
    assert.match(output, /0008_google_only\.sql/);
    assert.doesNotMatch(output, /0007_byo_storage\.sql/, 'only 0008 runs');
    assert.deepEqual(
      query<{ name: string }>(persist, 'SELECT name FROM d1_migrations ORDER BY id').map(r => r.name),
      MIGRATIONS,
      '0008 is recorded in d1_migrations',
    );

    // The verification queries of DEPLOY.md ("Google-only rollout"), with their expected values.
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'credential'`), 0);
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_users WHERE password_hash <> '!no-password'`), 0);
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_users WHERE must_change_password <> 0`), 0);
    assert.deepEqual(
      query(persist, `SELECT u.email, a.account_id FROM auth_accounts a JOIN auth_users u ON u.id = a.user_id WHERE a.provider_id = 'google'`),
      [{ email: seed.admin.email, account_id: seed.admin.google.sub }],
      "the admin's Google account stays",
    );
    assert.deepEqual(query(persist, `SELECT email FROM auth_accounts WHERE provider_id = 'google'`), [{ email: null }], 'its address shows after the next Google sign-in');
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_sessions`), 1, 'organiser sessions stay');
    assert.equal(one(`SELECT COUNT(*) AS n FROM sessions`), 1, 'captain sessions stay');
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_verifications`), 1);
    assert.equal(one(`SELECT COUNT(*) AS n FROM invites WHERE revoked_at IS NULL`), 2, 'captain invite links stay');
    assert.deepEqual(
      query(persist, `SELECT u.email FROM auth_users u JOIN profiles p ON p.id = u.id WHERE p.role = 'admin' AND NOT EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'google')`),
      [],
      'no organiser is left without a sign-in method',
    );
    assert.equal(one(`SELECT platform_role FROM auth_users WHERE email = '${seed.admin.email}'`), 'admin');
    // Every account stays (0021 keeps the captains' accounts; only their profiles go).
    assert.deepEqual(query(persist, `SELECT (SELECT COUNT(*) FROM auth_users) AS users, (SELECT COUNT(*) FROM profiles WHERE role = 'admin') AS profiles, (SELECT COUNT(*) FROM tournament_members) AS members`), before);
    assert.equal(one(`SELECT COUNT(*) AS n FROM pragma_table_info('auth_accounts') WHERE name = 'email'`), 1);

    // The data statements are safe to run again (the rollout may retry them).
    const data = readFileSync(join(import.meta.dirname, '../../migrations/0008_google_only.sql'), 'utf8').split('-- Password sign-in methods go.')[1];
    const again = join(dir, 'again.sql');
    writeFileSync(again, `--${data}`);
    execFile(persist, again);
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_accounts`), 1);
    assert.equal(one(`SELECT COUNT(*) AS n FROM auth_sessions`), 1);
    assert.match(migrate(persist), /No migrations to apply/i);
  });

  it('applies 0021 to production as it is today: captains become players only; links, sessions and bid history kept', async () => {
    const dir = fresh();
    const persist = join(dir, 'state');
    applyByHand(persist, dir, '0004_fresh_start.sql');
    const { sql, seed } = await prodSeedSql();
    const file = join(dir, 'seed.sql');
    writeFileSync(file, sql);
    execFile(persist, file);
    applyRange(persist, dir, '0005_multi_tenant.sql', MIGRATIONS.filter(f => f < '0021').at(-1)!);
    const extra = join(dir, 'prod-0020.sql');
    // Production on 2026-12-09: the 0019 / 0020 rows (lib/db.ts), the captains linked to their
    // players (the 0020 backfill created theirs: no same-name player existed), captain sessions, and
    // an auction with bids placed by the captains.
    const T = `(SELECT id FROM tournaments WHERE slug = '${seed.slug}')`;
    const at = new Date().toISOString();
    const later = new Date(Date.now() + 10 * 86_400_000).toISOString();
    writeFileSync(
      extra,
      `${adminGoogleSql(seed)}
       ${await prod0020Sql(seed)}
       ${readFileSync(join(import.meta.dirname, '../../migrations/backfill/0020_captain_is_player_backfill.sql'), 'utf8')}
       INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at)
         SELECT 'cap-session-' || id, id, '${at}', '${later}', '${at}' FROM profiles WHERE role = 'captain';
       INSERT OR IGNORE INTO auctions (id, tournament_id, status, updated_at) SELECT 'auction-e2e', id, 'completed', '${at}' FROM tournaments WHERE slug = '${seed.slug}';
       INSERT INTO bids (id, tournament_id, auction_id, player_id, team_id, captain_user_id, amount, created_at)
         SELECT 'bid-' || t.slug || '-' || p.full_name, t.tournament_id, (SELECT id FROM auctions WHERE tournament_id = t.tournament_id),
                p.id, t.id, t.captain_user_id, 60 + length(p.full_name), '${at}'
           FROM teams t JOIN players p ON p.tournament_id = t.tournament_id AND p.registration_status = 'auction_pool'
          WHERE t.tournament_id = ${T} AND p.full_name IN ('Sim Keeper', 'Sim Striker');`,
    );
    execFile(persist, extra);
    const one = (q: string) => Object.values(query(persist, q)[0] ?? {})[0];
    assert.equal(one(`SELECT COUNT(*) FROM players WHERE user_id IS NOT NULL AND is_captain = 1`), 2, 'before: the 0020 backfill linked both captains');
    const keep = () => ({
      bids: query(persist, 'SELECT id, team_id, player_id, captain_user_id, amount FROM bids ORDER BY id'),
      invites: query(persist, 'SELECT id, user_id, token_hash, revoked_at FROM invites ORDER BY id'),
      sessions: query(persist, 'SELECT id, user_id FROM sessions ORDER BY id'),
      users: query(persist, 'SELECT id, email FROM auth_users ORDER BY id'),
      captainOf: query(persist, `SELECT t.name, pl.user_id FROM teams t JOIN team_members m ON m.team_id = t.id JOIN players pl ON pl.id = m.player_id AND pl.is_captain = 1 ORDER BY t.name`),
    });
    const before = keep();
    assert.equal(before.bids.length, 4, 'four bids by the captains');
    const PRE = join(import.meta.dirname, '../../migrations/backfill/0021_players_only_captains_preflight.sql');
    const CHECKS = join(import.meta.dirname, '../../migrations/backfill/0021_players_only_captains_checks.sql');
    const [prePerT, preTotals, unlinked, offSquad, former, logins, bidsNoPerson] = queryFile(persist, PRE);
    assert.deepEqual([unlinked, offSquad, former, bidsNoPerson], [[], [], [], []], 'preflight: nothing unusual');
    assert.deepEqual(logins.map(r => r.will), ['3d_login_becomes_account']);

    const output = migrate(persist);
    assert.match(output, /0021_players_only_captains\.sql/);
    const after = keep();
    assert.deepEqual(after.bids, before.bids, 'bid history (who bid included) unchanged');
    assert.deepEqual(after.invites, before.invites, 'every sign-in link unchanged');
    assert.deepEqual(after.sessions, before.sessions, 'every session unchanged');
    assert.deepEqual(after.users, before.users, 'every account kept');
    assert.deepEqual(after.captainOf, before.captainOf, 'each team keeps its captain (now the flag only)');
    // The player login is the player's account now; nothing captain-shaped is left anywhere else.
    assert.equal(one(`SELECT COUNT(*) FROM players WHERE full_name = '${seed.squadMate.name}' AND user_id IS NOT NULL AND is_captain = 0`), 1);
    assert.equal(one(`SELECT COUNT(*) FROM profiles WHERE role <> 'admin'`), 0);
    assert.equal(one(`SELECT COUNT(*) FROM pragma_table_info('teams') WHERE name = 'captain_user_id'`), 0);
    assert.equal(one(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'player_accounts'`), 0);
    // The checks: same totals as the preflight, every problem list empty.
    const [perT, totals, fks, , noSquad, twoCaptains, orphans, personProfile, refPlayer, badProfile, , noAccount, noPerson, fkCheck] = queryFile(persist, CHECKS);
    const cmp = (rows: Record<string, unknown>[]) => rows.map(r => ({ ...r, players: undefined, squad_rows: undefined }));
    assert.deepEqual(cmp(perT), cmp(prePerT));
    assert.deepEqual({ ...totals[0], captain_profiles: 0, player_logins: 0 }, { ...preTotals[0], captain_profiles: 0, player_logins: 0 });
    assert.deepEqual(fks.map(r => r.refers_to), ['auth_users', 'auth_users']);
    assert.deepEqual([noSquad, twoCaptains, orphans, personProfile, refPlayer, badProfile, noAccount, noPerson, fkCheck], [[], [], [], [], [], [], [], [], []]);
    assert.match(migrate(persist), /No migrations to apply/i);
  });
});
