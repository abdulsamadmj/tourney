/**
 * Migration 0021 (captains are players, and only players; docs/design/CAPTAIN_AS_PLAYER.md), rehearsed
 * on node:sqlite: migrations 0001-0020, a fixture shaped like production (worker/__tests__/
 * captainFixture.ts: two 8-team cups with captains, bids by captains, open links and sessions, a
 * former captain sold to another team, a former captain on no team, a referee, player logins, plus
 * the edge cup's odd cases), the 0020 backfill as production ran it, the manual links production
 * has on top (both former captains linked to a player). Then the preflight, 0021, and the checks.
 *
 * The same files run on the local D1 (wrangler) in the API tests: worker/__tests__/http/
 * globalSetup.ts builds the API tests' database the same way, and playersOnlyCaptains.api.ts signs in
 * with the old links against the new Worker.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CUP_CAPTAINS, captainFixtureSql, type CaptainFixture } from './captainFixture';

const ROOT = resolve(import.meta.dirname, '../..');
const MIGRATION = join(ROOT, 'migrations/0021_players_only_captains.sql');
const PREFLIGHT = join(ROOT, 'migrations/backfill/0021_players_only_captains_preflight.sql');
const CHECKS = join(ROOT, 'migrations/backfill/0021_players_only_captains_checks.sql');
const BACKFILL_0020 = join(ROOT, 'migrations/backfill/0020_captain_is_player_backfill.sql');

type Row = Record<string, unknown>;

const strip = (sql: string) =>
  sql
    .split('\n')
    .filter(l => !l.trim().startsWith('--'))
    .join('\n');
/** Statements of a read-only SQL file (no statement holds a ';' of its own). */
const statements = (sql: string) =>
  strip(sql)
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);
const selectAll = (db: DatabaseSync, file: string): Row[][] => statements(readFileSync(file, 'utf8')).map(s => db.prepare(s).all() as Row[]);

const CUP = 'db21484e-74c0-46f8-b38a-c2377f580d12';
const BAR = 'b0000000-0000-4000-8000-0000000000b2';
const EDGE = 'e0000000-0000-4000-8000-000000000002';
const AUCTION = 'a0000000-0000-4000-8000-0000000000a1';
const AUCTION_B = 'a0000000-0000-4000-8000-0000000000b1';

/** Production on 2026-12-09: 0001-0020, the fixture, the 0020 backfill, both former captains linked to a player. */
function production(): { db: DatabaseSync; fx: CaptainFixture } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync(join(ROOT, 'migrations')).filter(f => /^\d{4}_.*\.sql$/.test(f) && f < '0021').sort()) {
    db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
  }
  const at = '2026-12-05T09:00:00.000Z';
  db.exec(`
    INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${CUP}', 'SpaceBar Cup', 'spacebar-cup', '${at}', '${at}');
    INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${BAR}', 'Bar Cup', 'bar-cup', '${at}', '${at}');
    INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${EDGE}', 'Edge Cup', 'edge-cup', '${at}', '${at}');
    INSERT INTO tournament_settings (id, tournament_id, max_squad_size, created_at, updated_at) VALUES ('s1', '${CUP}', 12, '${at}', '${at}');
    INSERT INTO tournament_settings (id, tournament_id, max_squad_size, created_at, updated_at) VALUES ('s2', '${BAR}', 12, '${at}', '${at}');
    INSERT INTO tournament_settings (id, tournament_id, max_squad_size, created_at, updated_at) VALUES ('s3', '${EDGE}', 12, '${at}', '${at}');
    INSERT INTO auctions (id, tournament_id, status, updated_at) VALUES ('${AUCTION}', '${CUP}', 'completed', '${at}');
    INSERT INTO auctions (id, tournament_id, status, updated_at) VALUES ('${AUCTION_B}', '${BAR}', 'completed', '${at}');
  `);
  const fx = captainFixtureSql({ cupId: CUP, cupAuctionId: AUCTION, edgeId: EDGE, matchday: true, second: { id: BAR, auctionId: AUCTION_B }, links: true });
  db.exec(fx.sql);
  db.exec(strip(readFileSync(BACKFILL_0020, 'utf8')));
  // Production linked both former captains by hand after the backfill: Rahul to his (sold) player,
  // Aiwin to a player of his own on no team.
  db.prepare("UPDATE players SET user_id = ? WHERE tournament_id = ? AND full_name = 'Rahul Raj K'").run(fx.captains['Rahul Raj K'], CUP);
  db.prepare(
    `INSERT INTO players (id, tournament_id, full_name, position, registration_status, user_id, created_at, updated_at)
     VALUES ('aiwin-player', ?, 'Aiwin Manuel Benny', 'MID', 'pre_registered', ?, '${at}', '${at}')`,
  ).run(CUP, fx.captains['Aiwin Manuel Benny']);
  return { db, fx };
}

/** What must come through 0021 unchanged. */
function kept(db: DatabaseSync) {
  const all = (sql: string) => db.prepare(sql).all();
  return {
    bids: all('SELECT id, tournament_id, auction_id, player_id, team_id, captain_user_id, amount, created_at FROM bids ORDER BY id'),
    invites: all('SELECT id, user_id, token_hash, created_at, expires_at, revoked_at, last_used_at, use_count FROM invites ORDER BY id'),
    sessions: all('SELECT id, user_id, expires_at, invite_id FROM sessions ORDER BY id'),
    users: all('SELECT id, email, password_hash, disabled FROM auth_users ORDER BY id'),
    members: all('SELECT id, tournament_id, team_id, player_id, assignment_type, acquisition_price FROM team_members ORDER BY id'),
    wallets: all('SELECT * FROM team_wallets ORDER BY id'),
    sales: all('SELECT * FROM auction_players ORDER BY id'),
    referees: all('SELECT * FROM tournament_referees ORDER BY user_id'),
    teams: all('SELECT id, tournament_id, name, slug, primary_color, secondary_color, status, created_at FROM teams ORDER BY id'),
    players: all('SELECT id, tournament_id, full_name, phone, photo_url, position, registration_status FROM players ORDER BY id'),
  };
}

/** Team id -> the captain's account, as 0020 recorded it (teams.captain_user_id). */
const captainAccounts0020 = (db: DatabaseSync) =>
  new Map((db.prepare('SELECT id, captain_user_id FROM teams').all() as { id: string; captain_user_id: string | null }[]).map(r => [r.id, r.captain_user_id]));

/** Team id -> the captain's account, as 0021 derives it (the flagged squad player's user_id). */
const captainAccounts0021 = (db: DatabaseSync) =>
  new Map(
    (db
      .prepare(
        `SELECT t.id, (SELECT pl.user_id FROM team_members m JOIN players pl ON pl.id = m.player_id WHERE m.team_id = t.id AND pl.is_captain = 1) AS account FROM teams t`,
      )
      .all() as { id: string; account: string | null }[]).map(r => [r.id, r.account]),
  );

const migrate = (db: DatabaseSync) => db.exec(readFileSync(MIGRATION, 'utf8'));

describe('0021 on a production-shaped database', () => {
  let db: DatabaseSync;
  let fx: CaptainFixture;
  beforeEach(() => ({ db, fx } = production()));

  it('preflight: nothing unusual in the two cups; the edge cup lists what 0021 will fix', () => {
    const [perTournament, totals, unlinked, offSquad, former, logins, bidsNoPerson, dropped] = selectAll(db, PREFLIGHT);
    // (tourney-cup-2026 is the empty tournament 0004 seeds.)
    expect(perTournament.map(r => [r.tournament, r.teams_with_captain, r.bids])).toEqual([
      ['bar-cup', 8, 16],
      ['edge-cup', 4, 0],
      ['spacebar-cup', 8, 17],
      ['tourney-cup-2026', 0, 0],
    ]);
    expect(totals[0]).toMatchObject({ captain_profiles: 8 + 2 + 8 + 4 + 1, player_logins: 1, referee_rows: 1, bids: 33 });
    expect(unlinked).toEqual([]);
    expect(former).toEqual([]);
    expect(offSquad.map(r => [r.will, r.team, r.player])).toEqual(
      expect.arrayContaining([
        ['3b_team_loses_captain', 'Edge Four', 'Other Team Guy'],
        ['3b_joins_squad', 'Edge Three', 'Pool Guy'],
      ]),
    );
    expect(offSquad).toHaveLength(2);
    expect(logins.map(r => [r.will, r.player])).toEqual([['3d_login_becomes_account', 'FC Barca squad 2']]);
    expect(bidsNoPerson).toEqual([]);
    expect(dropped[0]).toEqual({ captain_emails: 0, captain_phones_not_on_player: 1, referee_profiles: 1 });
  });

  it('keeps every link, session, bid, squad and purse; the flag says who captains; profiles are organisers only', () => {
    const [prePerT, preTotals] = selectAll(db, PREFLIGHT);
    const before = kept(db);
    const byTeam0020 = captainAccounts0020(db);
    migrate(db);
    const after = kept(db);

    // Links, sessions, accounts, bids (who bid included), sales, purses, referees: exactly as they were.
    for (const k of ['bids', 'invites', 'sessions', 'users', 'wallets', 'referees', 'teams'] as const) expect(after[k], k).toEqual(before[k]);
    // Squads: one new row (Pool Guy joins Edge Three as its captain); sales: Pool Guy leaves the catalogue.
    const newMembers = after.members.filter(m => !before.members.some(b => (b as Row).id === (m as Row).id)) as Row[];
    expect(newMembers.map(m => [m.team_id, m.player_id, m.assignment_type, m.acquisition_price])).toEqual([
      [fx.teams['Edge Three'], fx.players['Pool Guy'], 'captain', 0],
    ]);
    expect(after.sales).toEqual(before.sales.filter(a => (a as Row).player_id !== fx.players['Pool Guy']));
    expect(after.players).toEqual(
      before.players.map(p => ((p as Row).id === fx.players['Pool Guy'] ? { ...(p as Row), registration_status: 'pre_registered' } : p)),
    );

    // Every team keeps its captain (now the flag), except Edge Four, whose captain plays for Edge One.
    const byTeam = captainAccounts0021(db);
    for (const [team, account] of byTeam0020) expect(byTeam.get(team), team).toBe(team === fx.teams['Edge Four'] ? null : account);
    // Each team captain is a player of their own squad; 8 per cup.
    const flagged = (t: string) => (db.prepare('SELECT COUNT(*) AS n FROM players WHERE tournament_id = ? AND is_captain = 1').get(t) as { n: number }).n;
    expect([flagged(CUP), flagged(BAR), flagged(EDGE)]).toEqual([8, 8, 3]);
    // The former captains are players with their account, not captains; their links still open.
    const rahul = db.prepare("SELECT user_id, is_captain FROM players WHERE tournament_id = ? AND full_name = 'Rahul Raj K'").get(CUP);
    expect(rahul).toEqual({ user_id: fx.captains['Rahul Raj K'], is_captain: 0 });
    expect(db.prepare("SELECT user_id, is_captain FROM players WHERE id = 'aiwin-player'").get()).toEqual({ user_id: fx.captains['Aiwin Manuel Benny'], is_captain: 0 });
    // The 0019 player login is now the player's account (same account, same link and session).
    const md = fx.matchday!;
    expect(db.prepare('SELECT user_id FROM players WHERE id = ?').get(fx.players['FC Barca squad 2'])).toEqual({ user_id: md.squadLogin });
    // Kiran: the 0020 backfill had already merged his login into his captain account.
    expect(db.prepare('SELECT user_id, is_captain FROM players WHERE id = ?').get(fx.players.Kiran)).toEqual({ user_id: fx.captains.Kiran, is_captain: 1 });
    expect(db.prepare('SELECT user_id FROM sessions WHERE id = ?').get(md.kiranSession)).toEqual({ user_id: fx.captains.Kiran });
    // The referee: no profile, still a referee, no player.
    expect(db.prepare('SELECT COUNT(*) AS n FROM players WHERE user_id = ?').get(md.referee)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM auth_users WHERE id = ?').get(md.referee)).toEqual({ n: 1 });
    // Profiles: organisers only (the fixture has none).
    expect(db.prepare('SELECT COUNT(*) AS n FROM profiles').get()).toEqual({ n: 0 });

    // The checks: totals match the preflight's; every problem list is empty; Edge Four has no captain.
    const [perT, totals, fks, schema, noSquad, twoCaptains, orphans, personProfile, refPlayer, badProfile, noCaptain, noAccount, bidsNoPerson, fkCheck] =
      selectAll(db, CHECKS);
    const cmp = (rows: Row[]) => rows.map(r => ({ ...r, players: undefined, squad_rows: undefined, teams_with_captain: undefined }));
    expect(cmp(perT)).toEqual(cmp(prePerT));
    expect(perT.map(r => r.teams_with_captain)).toEqual([8, 3, 8, 0]);
    expect({ ...totals[0], captain_profiles: undefined, player_logins: undefined }).toEqual({ ...preTotals[0], captain_profiles: undefined, player_logins: undefined });
    expect(fks).toEqual([
      { table: 'bids', column: 'captain_user_id', refers_to: 'auth_users' },
      { table: 'players', column: 'user_id', refers_to: 'auth_users' },
    ]);
    expect(schema[0]).toEqual({
      teams_captain_column: 0,
      player_accounts_table: 0,
      profile_captain_columns: 0,
      triggers: 'trg_players_captain_insert trg_players_captain_update trg_players_drop_account trg_team_members_captain_left trg_team_members_captain_moved',
    });
    expect([noSquad, twoCaptains, orphans, personProfile, refPlayer, badProfile, noAccount, bidsNoPerson, fkCheck]).toEqual([[], [], [], [], [], [], [], [], []]);
    expect(noCaptain).toEqual([{ note: 'team_without_captain', tournament: 'edge-cup', team: 'Edge Four' }]);
  });

  it('every captain sign-in link still points at the same account, now the account of a captain player', () => {
    migrate(db);
    for (const row of [...CUP_CAPTAINS.map(r => r.captain), ...CUP_CAPTAINS.map(r => `${r.captain} B`)]) {
      const link = fx.captainLinks[row];
      const who = db
        .prepare(
          `SELECT pl.is_captain, (SELECT m.team_id FROM team_members m WHERE m.player_id = pl.id) AS team_id
             FROM invites i JOIN players pl ON pl.user_id = i.user_id WHERE i.id = ? AND i.revoked_at IS NULL`,
        )
        .get(link.invite) as { is_captain: number; team_id: string } | undefined;
      expect(who, row).toMatchObject({ is_captain: 1 });
      expect(db.prepare('SELECT user_id FROM sessions WHERE id = ?').get(link.session), row).toEqual({ user_id: fx.captains[row] });
    }
  });

  it('the flag rules hold in the database afterwards', () => {
    migrate(db);
    const shan = db.prepare("SELECT id FROM players WHERE tournament_id = ? AND full_name = 'Mohammed Shan'").get(CUP) as { id: string };
    const squadMate = fx.players['AJAX Thrikkakara squad 1'];
    // A second captain on a squad, or a captain on no squad: refused.
    expect(() => db.prepare('UPDATE players SET is_captain = 1 WHERE id = ?').run(squadMate)).toThrow(/team_has_captain/);
    expect(() => db.prepare("UPDATE players SET is_captain = 1 WHERE id = 'aiwin-player'").run()).toThrow(/captain_not_on_squad/);
    expect(() =>
      db
        .prepare(`INSERT INTO players (id, tournament_id, full_name, position, is_captain) VALUES ('x', ?, 'X', 'MID', 1)`)
        .run(CUP),
    ).toThrow(/captain_not_on_squad/);
    // Handing the captaincy on: unflag first, then flag.
    db.prepare('UPDATE players SET is_captain = 0 WHERE id = ?').run(shan.id);
    db.prepare('UPDATE players SET is_captain = 1 WHERE id = ?').run(squadMate);
    // Leaving the squad (or the team going) ends the captaincy.
    db.prepare('DELETE FROM team_members WHERE player_id = ?').run(squadMate);
    expect(db.prepare('SELECT is_captain FROM players WHERE id = ?').get(squadMate)).toEqual({ is_captain: 0 });
    const arun = db.prepare("SELECT id FROM players WHERE tournament_id = ? AND full_name = 'arun baby'").get(CUP) as { id: string };
    db.prepare('DELETE FROM teams WHERE id = ?').run(fx.teams['FC Barca']);
    expect(db.prepare('SELECT is_captain FROM players WHERE id = ?').get(arun.id)).toEqual({ is_captain: 0 });
    // Deleting a player deletes their sign-in account, its links and sessions (never a referee's).
    const ryyan = fx.captains['Ryyan Safar'];
    db.prepare('DELETE FROM players WHERE user_id = ?').run(ryyan);
    expect(db.prepare('SELECT COUNT(*) AS n FROM auth_users WHERE id = ?').get(ryyan)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM invites WHERE user_id = ?').get(ryyan)).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(ryyan)).toEqual({ n: 0 });
    // ...and the bids that account placed keep their rows (the bidder is gone with the person).
    expect((db.prepare('SELECT COUNT(*) AS n FROM bids WHERE team_id = ?').get(fx.teams['Makane FC']) as { n: number }).n).toBe(2);
    // A profile can only ever be an organiser's.
    expect(() =>
      db.prepare("INSERT INTO profiles (id, display_name, role) VALUES (?, 'X', 'captain')").run(fx.captains['Jasim CM']),
    ).toThrow(/CHECK constraint failed/);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('a 0019 login next to a captain account is merged into it (links and sessions kept, the emptied login goes)', () => {
    // A login made for Shan's player after the 0020 backfill (the 0020 Worker refused this; a race could not).
    const login = 'login-shan';
    const shan = db.prepare("SELECT id FROM players WHERE tournament_id = ? AND full_name = 'Mohammed Shan'").get(CUP) as { id: string };
    db.exec(`
      INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES ('${login}', '${login}@invite.invalid', '!no-password', '2026-12-08T00:00:00.000Z', '2026-12-08T00:00:00.000Z');
      INSERT INTO player_accounts (player_id, user_id, tournament_id, created_at) VALUES ('${shan.id}', '${login}', '${CUP}', '2026-12-08T00:00:00.000Z');
      INSERT INTO invites (id, user_id, token_hash, expires_at) VALUES ('inv-login-shan', '${login}', 'hash-login-shan', '2027-01-30T00:00:00.000Z');
      INSERT INTO sessions (id, user_id, expires_at, invite_id) VALUES ('ses-login-shan', '${login}', '2027-01-30T00:00:00.000Z', 'inv-login-shan');
    `);
    migrate(db);
    expect(db.prepare("SELECT user_id FROM invites WHERE id = 'inv-login-shan'").get()).toEqual({ user_id: fx.captains['Mohammed Shan'] });
    expect(db.prepare("SELECT user_id FROM sessions WHERE id = 'ses-login-shan'").get()).toEqual({ user_id: fx.captains['Mohammed Shan'] });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM auth_users WHERE id = '${login}'`).get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT user_id, is_captain FROM players WHERE id = ?').get(shan.id)).toEqual({ user_id: fx.captains['Mohammed Shan'], is_captain: 1 });
  });

  it('a database the 0020 backfill never ran on: team captains get their player, former captains too', () => {
    const fresh = new DatabaseSync(':memory:');
    fresh.exec('PRAGMA foreign_keys = ON');
    for (const f of readdirSync(join(ROOT, 'migrations')).filter(f => /^\d{4}_.*\.sql$/.test(f) && f < '0021').sort()) {
      fresh.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
    }
    const at = '2026-12-05T09:00:00.000Z';
    fresh.exec(`
      INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${CUP}', 'SpaceBar Cup', 'spacebar-cup', '${at}', '${at}');
      INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${EDGE}', 'Edge Cup', 'edge-cup', '${at}', '${at}');
      INSERT INTO tournament_settings (id, tournament_id, created_at, updated_at) VALUES ('s1', '${CUP}', '${at}', '${at}');
      INSERT INTO tournament_settings (id, tournament_id, created_at, updated_at) VALUES ('s3', '${EDGE}', '${at}', '${at}');
      INSERT INTO auctions (id, tournament_id, status, updated_at) VALUES ('${AUCTION}', '${CUP}', 'completed', '${at}');
    `);
    const f2 = captainFixtureSql({ cupId: CUP, cupAuctionId: AUCTION, edgeId: EDGE });
    fresh.exec(f2.sql);
    const before = captainAccounts0020(fresh);
    fresh.exec(readFileSync(MIGRATION, 'utf8'));
    const after = captainAccounts0021(fresh);
    // Every team keeps its captain account: same-name squad players linked (case and spaces ignored);
    // a captain with none on their squad gets a new player there (Nobody Player on Edge One, and
    // Other Team Guy on Edge Four: his namesake plays for Edge One).
    for (const [team, account] of before) expect(after.get(team), team).toBe(account);
    expect(fresh.prepare('SELECT id FROM players WHERE user_id = ?').get(f2.captains['Other Team Guy'])).toEqual({ id: f2.captains['Other Team Guy'] });
    const nobody = fresh.prepare('SELECT id, registration_status, is_captain FROM players WHERE user_id = ?').get(f2.captains['Nobody Player']);
    expect(nobody).toEqual({ id: f2.captains['Nobody Player'], registration_status: 'pre_registered', is_captain: 1 });
    // The former captains: Rahul linked to his sold player, Aiwin given a player on no team.
    expect(fresh.prepare('SELECT full_name, is_captain FROM players WHERE user_id = ?').get(f2.captains['Rahul Raj K'])).toEqual({ full_name: 'Rahul Raj K', is_captain: 0 });
    expect(fresh.prepare('SELECT id, is_captain FROM players WHERE user_id = ?').get(f2.captains['Aiwin Manuel Benny'])).toEqual({ id: f2.captains['Aiwin Manuel Benny'], is_captain: 0 });
    const [, , , , noSquad, twoCaptains, orphans, , , , , noAccount, bidsNoPerson, fkCheck] = selectAll(fresh, CHECKS);
    expect([noSquad, twoCaptains, orphans, noAccount, bidsNoPerson, fkCheck]).toEqual([[], [], [], [], [], []]);
  });
});
