/**
 * FROZEN (history): the 0020 generator of migrations/backfill/0020_captain_is_player_backfill.sql,
 * applied in production on 2026-12-09, kept so worker/__tests__/captainBackfill.test.ts can prove
 * the file is what it says. The Worker no longer uses any of this: since migration 0021 a captain is
 * only a player with players.is_captain (worker/db/captains.ts, docs/design/CAPTAIN_AS_PLAYER.md).
 *
 * "A captain is a player" (migration 0020): the SQL that links
 * captain sign-in accounts to their player rows and keeps players.is_captain in step with
 * teams.captain_user_id.
 *
 * The same statements serve the Worker (scoped to one tournament, `?1`) and the one-off backfill
 * (every tournament): migrations/backfill/0020_captain_is_player_backfill.sql is generated from
 * captainBackfillSql() and a unit test (worker/__tests__/captainBackfill.test.ts) keeps the two equal.
 *
 * Rules:
 * - Only accounts that captain a team are linked automatically. An account that captains no team
 *   (an orphan) is left alone: nothing is deleted, and the dry run lists it.
 * - The player linked to a team captain's account: same tournament, same name (case and outer
 *   spaces ignored), not linked to another account yet; one on the captain's team first, then one
 *   on no team, then one on another team; the oldest first.
 * - Linking copies the account's phone to the player only when the player has none. After that the
 *   player's number is the captain's only number.
 * - is_captain = 1 exactly when the player's account captains a team of the player's tournament.
 *   teams.captain_user_id stays the source of truth (every existing query reads it).
 * - Squads, sales, wallets and bids are never touched here. Only the backfill adds a squad row,
 *   for a player it created itself (a team captain with no player row).
 * - Referee accounts (0017 tournament_referees: kind 'captain', no tournament, no team) and player
 *   login accounts (0019 player_accounts) are never captain accounts: they are never linked, never
 *   get a player row, and the dry run does not list them as orphans.
 * - One person, one account: a player linked to a captain account has no player login of its own
 *   (0019 player_accounts). When a name link (or the backfill) gives a captain account to a player
 *   who already had a player login, that login is merged into the captain account: its links and
 *   sessions move to the captain account (they keep working and now sign in as the captain, who
 *   also has their player page), then its player_accounts row goes, and with it (the 0019 trigger)
 *   the emptied profile-less login user. A captain account itself is never deleted by that trigger
 *   (it has a profile).
 *
 * Self-contained (no imports), so Node can load it directly with type stripping.
 */

/** Normalised name: case and outer spaces ignored. */
const norm = (col: string) => `lower(trim(${col}))`;

/** The CHECK of players.phone (0011): '+' and 8-15 digits. */
const validPhone = (col: string) => `(${col} GLOB '+[1-9]*' AND length(${col}) BETWEEN 9 AND 16 AND substr(${col}, 2) NOT GLOB '*[^0-9]*')`;

/**
 * Preference key of a candidate player for the team `t`: on that team first ('0'), then on no team
 * ('1'), then on another team ('2'); then the oldest; the id makes it unique. The smallest key wins.
 * (A key and MIN instead of ORDER BY ... LIMIT 1: SQLite refuses outer columns in a subquery's
 * ORDER BY.)
 */
const prefKey = (teamOfPlayer: string, player: string) =>
  `(CASE WHEN ${teamOfPlayer} = t.id THEN '0' WHEN ${teamOfPlayer} IS NULL THEN '1' ELSE '2' END || ${player}.created_at || '|' || ${player}.id)`;

/**
 * `account` is not a referee account (0017 tournament_referees) nor a player login (0019
 * player_accounts). Referees are kind 'captain' with no tournament and no team; neither may ever
 * become a captain-player.
 */
export const NOT_REFEREE_OR_LOGIN = (account: string) =>
  `NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = ${account}) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = ${account})`;

/** Squad team of the row `players` (NULL when on no team). */
const TEAM_OF_ROW = `(SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id)`;

/**
 * The team captain account the row `players` should be linked to, or NULL: a captain account of
 * the player's tournament with the player's name, not linked yet, for which this row is the
 * chosen player (see the rules above).
 */
const CAPTAIN_FOR_PLAYER = `(SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND ${norm('p.display_name')} = ${norm('players.full_name')}
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND ${NOT_REFEREE_OR_LOGIN('p.id')}
        AND ${prefKey(TEAM_OF_ROW, 'players')} = (SELECT MIN(${prefKey('m.team_id', 'pl')})
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND ${norm('pl.full_name')} = ${norm('p.display_name')})
      ORDER BY t.created_at, t.id LIMIT 1)`;

/** True when the row `players` is linked to an account that captains a team of its tournament. */
const CAPTAINS_A_TEAM = `(players.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM teams t WHERE t.captain_user_id = players.user_id AND t.tournament_id = players.tournament_id))`;

/**
 * Which tournaments a statement covers: one bound as ?1 (the Worker), every one (the backfill
 * file), or one given by id (the API test runs the backfill on its own tournament only).
 */
export type CaptainScope = 'tournament' | 'all' | { tournamentId: string };

const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** `col` restricted to the scope, as a WHERE term. */
const scopeOn = (col: string, scope: CaptainScope) =>
  scope === 'all' ? '1 = 1' : scope === 'tournament' ? `${col} = ?1` : `${col} = ${lit(scope.tournamentId)}`;
const scopeSql = (scope: CaptainScope) => scopeOn('players.tournament_id', scope);

/**
 * Links team captain accounts to their same-name player (phone copied when the player has none).
 * OR IGNORE: two accounts with the same name can never take one player (the unique index), and a
 * second run links what a tie left over.
 */
export function linkSql(scope: CaptainScope): string {
  return `UPDATE OR IGNORE players
   SET user_id = ${CAPTAIN_FOR_PLAYER},
       phone = COALESCE(players.phone, (SELECT CASE WHEN ${validPhone('a.phone')} THEN a.phone END FROM profiles a WHERE a.id = ${CAPTAIN_FOR_PLAYER}))
 WHERE players.user_id IS NULL AND ${scopeSql(scope)}
   AND ${CAPTAIN_FOR_PLAYER} IS NOT NULL`;
}

/** players.is_captain re-derived from teams.captain_user_id (only rows whose flag is wrong are written). */
export function flagsSql(scope: CaptainScope): string {
  return `UPDATE players SET is_captain = CASE WHEN is_captain = 1 THEN 0 ELSE 1 END
 WHERE ${scopeSql(scope)} AND is_captain <> ${CAPTAINS_A_TEAM}`;
}

/**
 * One person, one account (see the rules above): the player logins (0019 player_accounts) of
 * players linked to a captain account are merged into that account. Three statements, in order:
 * 1. their links (invites) move to the captain account, 2. so do their sessions, 3. the
 * player_accounts rows of linked players go. Step 3 fires the 0019 trigger, which deletes the login's
 * auth user only when it has no profile (an emptied login; never a captain account, which has one).
 * After a conversion (the login account itself became the captain account, captains.ts) steps 1-2
 * change nothing and step 3 only drops the link row.
 */
export function mergeLoginSql(scope: CaptainScope): string[] {
  const merged = `SELECT a.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id
      WHERE pl.user_id IS NOT NULL AND pl.user_id <> a.user_id AND ${scopeOn('pl.tournament_id', scope)}`;
  const captainOf = (table: string) =>
    `(SELECT pl.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE a.user_id = ${table}.user_id)`;
  return [
    `UPDATE invites SET user_id = ${captainOf('invites')}
 WHERE user_id IN (${merged})`,
    `UPDATE sessions SET user_id = ${captainOf('sessions')}
 WHERE user_id IN (${merged})`,
    `DELETE FROM player_accounts
 WHERE player_id IN (SELECT pl.id FROM players pl WHERE pl.user_id IS NOT NULL AND ${scopeOn('pl.tournament_id', scope)})`,
  ];
}

/**
 * Backfill only: a player row for every team captain account that has none (name and phone from the
 * account, pre-registered, all-rounder). Its id is the account id, so the squad statement below and
 * the rollback can recognise the rows the backfill created.
 */
const createSql = (scope: CaptainScope) => `INSERT INTO players (id, tournament_id, full_name, position, registration_status, phone, user_id, is_captain, created_at, updated_at)
SELECT p.id, t.tournament_id, trim(p.display_name), 'ALL_ROUNDER', 'pre_registered',
       CASE WHEN ${validPhone('p.phone')} THEN p.phone END, p.id, 1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
 WHERE NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id OR x.id = p.id)
   AND ${NOT_REFEREE_OR_LOGIN('p.id')}
   AND t.id = (SELECT t2.id FROM teams t2 WHERE t2.captain_user_id = p.id ORDER BY t2.created_at, t2.id LIMIT 1)
   AND ${scopeOn('t.tournament_id', scope)}`;

/**
 * Backfill only: the players it created join their captain's squad (assignment_type 'captain',
 * price 0; no wallet change). Only rows nobody has edited since (created_at = updated_at), so a
 * re-run never puts back a captain an organiser has moved since.
 */
const squadSql = (scope: CaptainScope) => `INSERT INTO team_members (tournament_id, team_id, player_id, assignment_type, acquisition_price, assigned_at)
SELECT pl.tournament_id, t.id, pl.id, 'captain', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM players pl JOIN teams t ON t.captain_user_id = pl.user_id AND t.tournament_id = pl.tournament_id
 WHERE pl.id = pl.user_id AND pl.created_at = pl.updated_at
   AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.tournament_id = pl.tournament_id AND m.player_id = pl.id)
   AND t.id = (SELECT t2.id FROM teams t2 WHERE t2.captain_user_id = pl.user_id ORDER BY t2.created_at, t2.id LIMIT 1)
   AND ${scopeOn('pl.tournament_id', scope)}`;

const HEADER = `-- ============================================================================
-- Backfill for 0020_captain_is_player.sql: link every team captain account to its player row.
-- GENERATED from worker/db/captainLink.ts captainBackfillSql(), do not edit by hand
-- (worker/__tests__/captainBackfill.test.ts fails when the two differ).
--
-- Run 0020_captain_is_player_dryrun.sql first (read-only) and review it. Then apply this file once:
--   wrangler d1 execute tourney --remote --file migrations/backfill/0020_captain_is_player_backfill.sql
-- Idempotent: a second run changes nothing. Never touches sales, wallets, bids or existing squad
-- rows. Captain accounts that captain no team, referee accounts and player logins are never linked.
-- The only rows it deletes: the player_accounts rows (0019) of players it links to a captain
-- account, after moving their links and sessions to that account (one person, one account; the
-- 0019 trigger then removes the emptied profile-less login user).
-- docs/design/CAPTAIN_AS_PLAYER.md has the rules, the checks and the rollback.
-- ============================================================================`;

/** The whole backfill file (every tournament; `scope` only for tests). */
export function captainBackfillSql(scope: Exclude<CaptainScope, 'tournament'> = 'all'): string {
  return [
    HEADER,
    '',
    '-- 1. Link each team captain account to its same-name player (phone copied when the player has none).',
    `${linkSql(scope)};`,
    '',
    '-- 1b. Again: links what a tie between two same-name captain accounts left over (normally changes nothing).',
    `${linkSql(scope)};`,
    '',
    "-- 1c. One person, one account: a linked player's own player login (0019) is merged into the captain",
    '--     account: its links, then its sessions, move over; then its player_accounts row goes.',
    ...mergeLoginSql(scope).map(q => `${q};`),
    '',
    '-- 2. A team captain account with no player: a player row (id = the account id), pre-registered.',
    `${createSql(scope)};`,
    '',
    "-- 3. ...on its captain's squad (assignment_type 'captain', price 0).",
    `${squadSql(scope)};`,
    '',
    '-- 4. is_captain from teams.captain_user_id.',
    `${flagsSql(scope)};`,
    '',
  ].join('\n');
}

/**
 * The Worker's statements after a captain or player change in one tournament (bind ?1 = the
 * tournament id): link team captain accounts by name, merge the player logins of the players just
 * linked, then re-derive the flags. Never creates a player or touches a squad.
 */
export const RECONCILE_SQL: readonly string[] = [linkSql('tournament'), ...mergeLoginSql('tournament'), flagsSql('tournament')];

/** Only the player-login merge (bind ?1 = the tournament id), after a captain is set on a player. */
export const MERGE_LOGIN_SQL: readonly string[] = mergeLoginSql('tournament');

/** Only the flags (bind ?1 = the tournament id). */
export const FLAGS_SQL = flagsSql('tournament');

/** Turns off flags whose account was deleted or captains nothing any more (every tournament; no bind). */
export const STALE_FLAGS_SQL = `UPDATE players SET is_captain = 0 WHERE is_captain = 1 AND NOT ${CAPTAINS_A_TEAM}`;
