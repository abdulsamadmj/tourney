/**
 * The captain-is-player backfill (migrations/backfill/0020_*, applied in production on 2026-12-09)
 * and the 0020 Worker's reconcile SQL (frozen in worker/__tests__/captainLink0020.ts: the Worker
 * itself no longer links accounts since 0021), on node:sqlite with migrations 0001-0020 applied and
 * a fixture shaped like production (worker/__tests__/captainFixture.ts): what gets linked, created and skipped, that the
 * dry run predicts it, that nothing else moves (sales, purses, bids, squads), and that a second run
 * changes nothing.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { FLAGS_SQL, MERGE_LOGIN_SQL, RECONCILE_SQL, STALE_FLAGS_SQL, captainBackfillSql } from './captainLink0020';
import { CUP_CAPTAINS, PHONES, captainFixtureSql, type CaptainFixture } from './captainFixture';

const ROOT = resolve(import.meta.dirname, '../..');
const BACKFILL = join(ROOT, 'migrations/backfill/0020_captain_is_player_backfill.sql');
const DRYRUN = join(ROOT, 'migrations/backfill/0020_captain_is_player_dryrun.sql');
const CHECKS = join(ROOT, 'migrations/backfill/0020_captain_is_player_checks.sql');

type Row = Record<string, unknown>;

/** Statements of a SQL file (comment lines dropped; no statement holds a ';' of its own). */
const statements = (sql: string) =>
  sql
    .split('\n')
    .filter(l => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);

function freshDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  // The schema these files ran on in production: 0001-0020 (0021 replaced the captain accounts).
  for (const f of readdirSync(join(ROOT, 'migrations')).filter(f => /^\d{4}_.*\.sql$/.test(f) && f < '0021').sort()) {
    db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
  }
  return db;
}

const CUP = 'db21484e-74c0-46f8-b38a-c2377f580d12';
const EDGE = 'e0000000-0000-4000-8000-000000000002';
const AUCTION = 'a0000000-0000-4000-8000-0000000000a1';

function seeded(o: { matchday?: boolean } = {}): { db: DatabaseSync; fx: CaptainFixture } {
  const db = freshDb();
  const at = '2026-12-05T09:00:00.000Z';
  db.exec(`
    INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${CUP}', 'SpaceBar Cup', 'spacebar-cup', '${at}', '${at}');
    INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('${EDGE}', 'Edge Cup', 'edge-cup', '${at}', '${at}');
    INSERT INTO tournament_settings (id, tournament_id, max_squad_size, created_at, updated_at) VALUES ('s1', '${CUP}', 12, '${at}', '${at}');
    INSERT INTO tournament_settings (id, tournament_id, max_squad_size, created_at, updated_at) VALUES ('s2', '${EDGE}', 12, '${at}', '${at}');
    INSERT INTO auctions (id, tournament_id, status, updated_at) VALUES ('${AUCTION}', '${CUP}', 'completed', '${at}');
  `);
  const fx = captainFixtureSql({ cupId: CUP, cupAuctionId: AUCTION, edgeId: EDGE, matchday: o.matchday });
  db.exec(fx.sql);
  return { db, fx };
}

const runFile = (db: DatabaseSync, sql: string) => {
  for (const s of statements(sql)) db.prepare(s).run();
};
const selectAll = (db: DatabaseSync, sql: string): Row[][] => statements(sql).map(s => db.prepare(s).all() as Row[]);

/** Everything the backfill must not change, as one comparable value. */
function untouched(db: DatabaseSync) {
  const all = (sql: string) => db.prepare(sql).all();
  return {
    members: all('SELECT id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at FROM team_members ORDER BY id'),
    wallets: all('SELECT * FROM team_wallets ORDER BY id'),
    ledger: all('SELECT * FROM token_transactions ORDER BY id'),
    sales: all('SELECT * FROM auction_players ORDER BY id'),
    bids: all('SELECT * FROM bids ORDER BY id'),
    teams: all('SELECT * FROM teams ORDER BY id'),
    profiles: all('SELECT * FROM profiles ORDER BY id'),
    users: all('SELECT * FROM auth_users ORDER BY id'),
    // Player columns other than the three the backfill may set.
    players: all('SELECT id, tournament_id, full_name, nickname, photo_url, position, player_number, rating, stats, notes, registration_status, created_at, updated_at FROM players ORDER BY id'),
  };
}

const playersOf = (db: DatabaseSync, tournamentId: string) =>
  db.prepare('SELECT id, full_name, user_id, is_captain, phone FROM players WHERE tournament_id = ? ORDER BY created_at').all(tournamentId) as {
    id: string;
    full_name: string;
    user_id: string | null;
    is_captain: number;
    phone: string | null;
  }[];

describe('backfill file', () => {
  it('is the generated SQL (worker/__tests__/captainLink0020.ts, frozen)', () => {
    expect(readFileSync(BACKFILL, 'utf8')).toBe(captainBackfillSql());
  });
});

describe('backfill on a production-shaped fixture', () => {
  let db: DatabaseSync;
  let fx: CaptainFixture;
  beforeEach(() => ({ db, fx } = seeded()));

  it('dry run: 8 links and 2 orphans in the cup; create / link / pool / other-team cases in the edge cup', () => {
    const [detail, summary] = selectAll(db, readFileSync(DRYRUN, 'utf8'));
    const cup = detail.filter(r => r.tournament === 'SpaceBar Cup');
    expect(cup.filter(r => r.action === 'link').map(r => r.captain).sort()).toEqual(CUP_CAPTAINS.map(c => c.captain).sort());
    expect(cup.filter(r => r.action === 'link').every(r => r.on_captain_team === 1 && r.player_assignment === 'pre_registered')).toBe(true);
    expect(cup.filter(r => r.action === 'skip_orphan').map(r => r.captain).sort()).toEqual(['Aiwin Manuel Benny', 'Rahul Raj K']);
    // Rahul's account is an orphan, but the dry run shows the player he probably is.
    const rahul = cup.find(r => r.captain === 'Rahul Raj K')!;
    expect([rahul.player, rahul.players_team, rahul.player_assignment]).toEqual(['Rahul Raj K', 'Switch FC', 'auction_acquired']);
    expect(cup.find(r => r.captain === 'Aiwin Manuel Benny')!.player).toBeNull();
    expect(cup.find(r => r.captain === 'Mohammed Shan')!.copies_phone).toBe(1);
    expect(cup.find(r => r.captain === 'Arun Baby')).toMatchObject({ copies_phone: 0, account_has_phone: 1, player_has_phone: 1 });

    const edge = Object.fromEntries(detail.filter(r => r.tournament === 'Edge Cup').map(r => [r.captain, r]));
    expect(edge['Nobody Player']).toMatchObject({ action: 'create', player: null, copies_phone: 1, squad_full: 0 });
    expect(edge['Dup Name']).toMatchObject({ action: 'link', on_captain_team: 1, same_name_players: 2 });
    expect(edge['Pool Guy']).toMatchObject({ action: 'link', on_captain_team: 0, players_team: '(no team)', player_status: 'auction_pool' });
    expect(edge['Other Team Guy']).toMatchObject({ action: 'link', on_captain_team: 0, players_team: 'Edge One' });

    expect(summary.find(r => r.tournament === 'SpaceBar Cup')).toMatchObject({ captain_accounts: 10, teams_with_captain: 8, players: 8 * 6 + 1 + 4, players_linked: 0 });
  });

  it('links the 8 team captains, creates the missing player, skips the orphans, and moves nothing else', () => {
    const before = untouched(db);
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    const after = untouched(db);

    // Cup: exactly the 8 captains' players are linked and flagged; no row created.
    const cup = playersOf(db, CUP);
    const linked = cup.filter(p => p.user_id);
    expect(linked.map(p => p.full_name.trim().toLowerCase()).sort()).toEqual(CUP_CAPTAINS.map(c => c.captain.toLowerCase()).sort());
    expect(linked.every(p => p.is_captain === 1 && p.user_id === fx.captains[CUP_CAPTAINS.find(c => c.player === p.full_name)!.captain])).toBe(true);
    expect(cup.filter(p => p.is_captain === 1)).toHaveLength(8);
    expect(cup.find(p => p.full_name === 'Rahul Raj K')).toMatchObject({ user_id: null, is_captain: 0 });
    expect(cup.find(p => p.full_name === 'Nobody Player')).toMatchObject({ user_id: null, is_captain: 0 });
    // Phones: copied only where the player had none.
    expect(cup.find(p => p.full_name === 'Mohammed Shan')!.phone).toBe(PHONES.shanAccount);
    expect(cup.find(p => p.full_name === 'arun baby')!.phone).toBe(PHONES.arunPlayer);
    expect(cup.find(p => p.full_name === 'Kiran')!.phone).toBeNull();

    // Edge: the created captain player (id = account id) is on its team as 'captain'.
    const nobodyId = fx.captains['Nobody Player'];
    const created = db.prepare('SELECT * FROM players WHERE id = ?').get(nobodyId) as Row;
    expect(created).toMatchObject({ tournament_id: EDGE, full_name: 'Nobody Player', user_id: nobodyId, is_captain: 1, registration_status: 'pre_registered', phone: PHONES.nobodyAccount });
    expect(db.prepare('SELECT team_id, assignment_type, acquisition_price FROM team_members WHERE player_id = ?').get(nobodyId)).toEqual({
      team_id: fx.teams['Edge One'],
      assignment_type: 'captain',
      acquisition_price: 0,
    });
    const edge = playersOf(db, EDGE);
    expect(edge.find(p => p.id === fx.dupOnTeam)).toMatchObject({ user_id: fx.captains['Dup Name'], is_captain: 1 });
    expect(edge.find(p => p.id === fx.dupInPool)).toMatchObject({ user_id: null, is_captain: 0 });
    expect(edge.find(p => p.full_name === 'Pool Guy')).toMatchObject({ user_id: fx.captains['Pool Guy'], is_captain: 1 });
    expect(edge.find(p => p.full_name === 'Other Team Guy')).toMatchObject({ user_id: fx.captains['Other Team Guy'], is_captain: 1 });

    // Nothing else moved: one new squad row (the created captain) and one new player.
    const newMember = after.members.filter(m => !before.members.some(b => (b as Row).id === (m as Row).id));
    expect(newMember).toHaveLength(1);
    expect({ ...after, members: after.members.length, players: after.players.length }).toEqual({ ...before, members: before.members.length + 1, players: before.players.length + 1 });
    expect(after.players.filter(p => (p as Row).id !== nobodyId)).toEqual(before.players);

    // Checks: no errors; the captains not on their own squad are listed as warnings; the orphans as unlinked.
    const [noPlayer, mismatch, twoCaptains, offSquad, crossLink, unlinked, twoAccounts] = selectAll(db, readFileSync(CHECKS, 'utf8'));
    expect([noPlayer, mismatch, crossLink, twoAccounts]).toEqual([[], [], [], []]);
    expect(offSquad.map(r => r.player).sort()).toEqual(['Other Team Guy', 'Pool Guy']);
    // "Other Team Guy" captains Edge Four but plays for Edge One, next to Edge One's own captain.
    expect(twoCaptains).toEqual([{ problem: 'two_flagged_on_a_squad', tournament: 'Edge Cup', team: 'Edge One', flagged: 2 }]);
    expect(unlinked.map(r => r.captain).sort()).toEqual(['Aiwin Manuel Benny', 'Rahul Raj K']);
    expect(unlinked.find(r => r.captain === 'Rahul Raj K')!.same_name_players).toBe(1);
  });

  it('is idempotent: a second run changes nothing', () => {
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    const snap = () => ({ ...untouched(db), flags: db.prepare('SELECT id, user_id, is_captain, phone FROM players ORDER BY id').all() });
    const once = snap();
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    expect(snap()).toEqual(once);
    // ...and the dry run then reports every team captain as already linked.
    const [detail] = selectAll(db, readFileSync(DRYRUN, 'utf8'));
    expect(new Set(detail.filter(r => r.action !== 'skip_orphan').map(r => r.action))).toEqual(new Set(['already_linked']));
  });

  it('a re-run does not put back a created captain an organiser has moved off the team', () => {
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    const nobodyId = fx.captains['Nobody Player'];
    db.prepare('DELETE FROM team_members WHERE player_id = ?').run(nobodyId);
    db.prepare("UPDATE players SET updated_at = '2026-12-07T00:00:00.000Z' WHERE id = ?").run(nobodyId);
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    expect(db.prepare('SELECT COUNT(*) AS n FROM team_members WHERE player_id = ?').get(nobodyId)).toEqual({ n: 0 });
  });
});

describe("the Worker's reconcile SQL", () => {
  it('links and flags one tournament only, never creates a player or touches a squad', () => {
    const { db, fx } = seeded();
    const before = untouched(db);
    for (const s of RECONCILE_SQL) db.prepare(s).run(EDGE);
    expect(untouched(db)).toEqual(before);
    expect(playersOf(db, CUP).filter(p => p.user_id)).toEqual([]);
    const edge = playersOf(db, EDGE);
    expect(edge.filter(p => p.is_captain === 1).map(p => p.user_id).sort()).toEqual(
      [fx.captains['Dup Name'], fx.captains['Pool Guy'], fx.captains['Other Team Guy']].sort(),
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM players WHERE id = ?').get(fx.captains['Nobody Player'])).toEqual({ n: 0 });
  });

  it('flags follow teams.captain_user_id: a new captain is flagged, the old one unflagged but keeps the account', () => {
    const { db, fx } = seeded();
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    const team = fx.teams['FC Barca'];
    const oldCaptain = fx.captains['Arun Baby'];
    const squadmate = fx.players['FC Barca squad 1'];
    // Make the squadmate captain: an account for them, the team points at it.
    db.exec(`INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES ('new-cap', 'new-cap@captain.invalid', '!', 'x', 'x');
             INSERT INTO profiles (id, display_name, role, tournament_id, created_at, updated_at) VALUES ('new-cap', 'FC Barca squad 1', 'captain', '${CUP}', 'x', 'x');`);
    db.prepare('UPDATE players SET user_id = ? WHERE id = ?').run('new-cap', squadmate);
    db.prepare('UPDATE teams SET captain_user_id = ? WHERE id = ?').run('new-cap', team);
    db.prepare(FLAGS_SQL).run(CUP);
    const flagged = db.prepare('SELECT id, user_id FROM players WHERE is_captain = 1 AND id IN (SELECT player_id FROM team_members WHERE team_id = ?)').all(team);
    expect(flagged).toEqual([{ id: squadmate, user_id: 'new-cap' }]);
    expect(db.prepare('SELECT user_id, is_captain FROM players WHERE user_id = ?').get(oldCaptain)).toEqual({ user_id: oldCaptain, is_captain: 0 });
  });

  it('deleting a captain account unlinks its player; the stale flag is cleared', () => {
    const { db, fx } = seeded();
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    const kiran = fx.captains['Kiran'];
    db.prepare('DELETE FROM auth_users WHERE id = ?').run(kiran);
    expect(db.prepare('SELECT user_id, is_captain FROM players WHERE full_name = ?').get('Kiran')).toEqual({ user_id: null, is_captain: 1 });
    db.prepare(STALE_FLAGS_SQL).run();
    expect(db.prepare('SELECT user_id, is_captain FROM players WHERE full_name = ?').get('Kiran')).toEqual({ user_id: null, is_captain: 0 });
  });

  it('one player per account (unique index)', () => {
    const { db, fx } = seeded();
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    expect(() => db.prepare('UPDATE players SET user_id = ? WHERE id = ?').run(fx.captains['Kiran'], fx.players['Pool 1'])).toThrow(/UNIQUE/);
  });
});

describe('referee accounts (0017) and player logins (0019)', () => {
  const one = (db: DatabaseSync, q: string, ...args: string[]) => db.prepare(q).get(...args) as Row | undefined;

  it('dry run: referees are not captain accounts (no row, no orphan); a captain whose player has a login says so', () => {
    const { db, fx } = seeded({ matchday: true });
    const md = fx.matchday!;
    const [detail, summary] = selectAll(db, readFileSync(DRYRUN, 'utf8'));
    // Same plan as without them: 8 links, 2 orphans, and no row for the referee (no tournament, no team).
    const cup = detail.filter(r => r.tournament === 'SpaceBar Cup');
    expect(cup.filter(r => r.action === 'link')).toHaveLength(8);
    expect(cup.filter(r => r.action === 'skip_orphan').map(r => r.captain).sort()).toEqual(['Aiwin Manuel Benny', 'Rahul Raj K']);
    expect(detail.filter(r => r.tournament === null)).toEqual([]);
    expect(detail.filter(r => r.captain === 'Pool 1')).toEqual([]);
    // Kiran's player has a login with an open link and a session: the backfill merges it.
    expect(cup.find(r => r.captain === 'Kiran')).toMatchObject({ action: 'link', player_login: 1, player_login_links: 1, player_login_sessions: 1 });
    expect(cup.filter(r => r.player_login === 1).map(r => r.captain)).toEqual(['Kiran']);
    expect(summary.find(r => r.tournament === 'SpaceBar Cup')).toMatchObject({ captain_accounts: 10, player_logins: 2, referee_accounts: 1 });
    expect(md.referee).toBeTruthy();
  });

  it('backfill: the referee is untouched; the captain gets one account (the login merged in), other logins stay', () => {
    const { db, fx } = seeded({ matchday: true });
    const md = fx.matchday!;
    const kiranCaptain = fx.captains['Kiran'];
    runFile(db, readFileSync(BACKFILL, 'utf8'));

    // Referee: still an account, still refereeing, no player linked to it, its same-name player untouched.
    expect(one(db, 'SELECT role, tournament_id FROM profiles WHERE id = ?', md.referee)).toEqual({ role: 'captain', tournament_id: null });
    expect(one(db, 'SELECT COUNT(*) AS n FROM tournament_referees WHERE user_id = ?', md.referee)).toEqual({ n: 1 });
    expect(one(db, 'SELECT COUNT(*) AS n FROM players WHERE user_id = ? OR id = ?', md.referee, md.referee)).toEqual({ n: 0 });
    expect(one(db, 'SELECT user_id, is_captain FROM players WHERE id = ?', fx.players['Pool 1'])).toEqual({ user_id: null, is_captain: 0 });

    // Kiran: one account. The login's link and session now belong to the captain account (still
    // valid, same ids), the login row and the emptied login user are gone, the captain account stays.
    expect(one(db, 'SELECT user_id, is_captain FROM players WHERE id = ?', fx.players['Kiran'])).toEqual({ user_id: kiranCaptain, is_captain: 1 });
    expect(one(db, 'SELECT user_id, revoked_at FROM invites WHERE id = ?', md.kiranInvite)).toEqual({ user_id: kiranCaptain, revoked_at: null });
    expect(one(db, 'SELECT user_id, invite_id FROM sessions WHERE id = ?', md.kiranSession)).toEqual({ user_id: kiranCaptain, invite_id: md.kiranInvite });
    expect(one(db, 'SELECT COUNT(*) AS n FROM player_accounts WHERE player_id = ?', fx.players['Kiran'])).toEqual({ n: 0 });
    expect(one(db, 'SELECT COUNT(*) AS n FROM auth_users WHERE id = ?', md.kiranLogin)).toEqual({ n: 0 });
    expect(one(db, 'SELECT role FROM profiles WHERE id = ?', kiranCaptain)).toEqual({ role: 'captain' });

    // A player who captains nothing keeps their own login.
    expect(one(db, 'SELECT user_id FROM player_accounts WHERE player_id = ?', fx.players['FC Barca squad 2'])).toEqual({ user_id: md.squadLogin });
    expect(one(db, 'SELECT user_id FROM invites WHERE id = ?', md.squadInvite)).toEqual({ user_id: md.squadLogin });
    expect(one(db, 'SELECT user_id FROM players WHERE id = ?', fx.players['FC Barca squad 2'])).toEqual({ user_id: null });

    // Checks: no errors, no two-account player, and the orphans are still only the two captains.
    const [noPlayer, mismatch, , , crossLink, unlinked, twoAccounts] = selectAll(db, readFileSync(CHECKS, 'utf8'));
    expect([noPlayer, mismatch, crossLink, twoAccounts]).toEqual([[], [], [], []]);
    expect(unlinked.map(r => r.captain).sort()).toEqual(['Aiwin Manuel Benny', 'Rahul Raj K']);

    // Idempotent with them too.
    const snap = () => db.prepare('SELECT id, user_id, is_captain FROM players ORDER BY id').all().concat(db.prepare('SELECT id, user_id FROM invites ORDER BY id').all(), db.prepare('SELECT * FROM player_accounts ORDER BY player_id').all());
    const once = snap();
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    expect(snap()).toEqual(once);
  });

  it("the Worker's reconcile merges a linked player's login the same way", () => {
    const { db, fx } = seeded({ matchday: true });
    const md = fx.matchday!;
    for (const q of RECONCILE_SQL) db.prepare(q).run(CUP);
    expect(one(db, 'SELECT user_id FROM players WHERE id = ?', fx.players['Kiran'])).toEqual({ user_id: fx.captains['Kiran'] });
    expect(one(db, 'SELECT user_id FROM invites WHERE id = ?', md.kiranInvite)).toEqual({ user_id: fx.captains['Kiran'] });
    expect(one(db, 'SELECT COUNT(*) AS n FROM player_accounts WHERE user_id = ?', md.kiranLogin)).toEqual({ n: 0 });
    expect(one(db, 'SELECT COUNT(*) AS n FROM player_accounts WHERE user_id = ?', md.squadLogin)).toEqual({ n: 1 });
    expect(one(db, 'SELECT COUNT(*) AS n FROM players WHERE user_id = ?', md.referee)).toEqual({ n: 0 });
  });

  it('a referee account that somehow captains a team is still never linked nor given a player', () => {
    const { db, fx } = seeded({ matchday: true });
    const md = fx.matchday!;
    // Not possible through the API (a team captain must be a captain of the tournament), forced here.
    db.prepare('UPDATE teams SET captain_user_id = ? WHERE id = ?').run(md.referee, fx.teams['Edge Two']);
    runFile(db, readFileSync(BACKFILL, 'utf8'));
    expect(one(db, 'SELECT COUNT(*) AS n FROM players WHERE user_id = ? OR id = ?', md.referee, md.referee)).toEqual({ n: 0 });
  });

  it('converting a login into the captain account: the 0019 trigger keeps the account (it has a profile)', () => {
    const { db, fx } = seeded({ matchday: true });
    const md = fx.matchday!;
    const squadPlayer = fx.players['FC Barca squad 2'];
    // As captains.ts does: a captain profile for the login's own user, the player points at it, the team too.
    db.exec(`INSERT INTO profiles (id, display_name, role, tournament_id, created_at, updated_at) VALUES ('${md.squadLogin}', 'FC Barca squad 2', 'captain', '${CUP}', 'x', 'x')`);
    db.prepare('UPDATE players SET user_id = ? WHERE id = ?').run(md.squadLogin, squadPlayer);
    db.prepare('UPDATE teams SET captain_user_id = ? WHERE id = ?').run(md.squadLogin, fx.teams['FC Barca']);
    for (const q of MERGE_LOGIN_SQL) db.prepare(q).run(CUP);
    db.prepare(FLAGS_SQL).run(CUP);
    expect(one(db, 'SELECT COUNT(*) AS n FROM player_accounts WHERE player_id = ?', squadPlayer)).toEqual({ n: 0 });
    expect(one(db, 'SELECT COUNT(*) AS n FROM auth_users WHERE id = ?', md.squadLogin)).toEqual({ n: 1 });
    expect(one(db, 'SELECT user_id, revoked_at FROM invites WHERE id = ?', md.squadInvite)).toEqual({ user_id: md.squadLogin, revoked_at: null });
    expect(one(db, 'SELECT is_captain FROM players WHERE id = ?', squadPlayer)).toEqual({ is_captain: 1 });
    // Deleting the player later never removes the captain account either.
    db.prepare('DELETE FROM team_members WHERE player_id = ?').run(squadPlayer);
    db.prepare('DELETE FROM players WHERE id = ?').run(squadPlayer);
    expect(one(db, 'SELECT COUNT(*) AS n FROM auth_users WHERE id = ?', md.squadLogin)).toEqual({ n: 1 });
  });
});
