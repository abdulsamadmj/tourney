/**
 * A captain is a player, and only a player (migration 0021, docs/design/CAPTAIN_AS_PLAYER.md).
 *
 *   players.is_captain = 1   the player captains the team of their squad (team_members). The ONLY
 *                            record of who captains a team: there is no captain table, no captain
 *                            profile and no teams.captain_user_id any more.
 *   players.user_id          the player's sign-in account (auth_users: a credential only, with its
 *                            invites and sessions). Captain or not, a player signs in with it.
 *
 * Rules (the Worker checks them first and answers 409 with a reason; the 0021 triggers refuse any
 * write that would break them): a captain is on a squad; a squad has one captain; leaving the squad
 * ends the captaincy (trigger). So "the captain of team X" and "the team account U captains" are
 * both one join of players and team_members, below.
 *
 * Self-contained (no imports), so Node can load it directly with type stripping.
 */

/** The captain player of the team row `t` (an alias of teams), or NULL. */
export const teamCaptainPlayerSql = (t: string) =>
  `(SELECT cp.id FROM team_members cm JOIN players cp ON cp.id = cm.player_id WHERE cm.team_id = ${t}.id AND cp.is_captain = 1 LIMIT 1)`;

/** The sign-in account of the captain player of the team row `t`, or NULL (no captain, or a captain with no account yet). */
export const teamCaptainUserSql = (t: string) =>
  `(SELECT cp.user_id FROM team_members cm JOIN players cp ON cp.id = cm.player_id WHERE cm.team_id = ${t}.id AND cp.is_captain = 1 LIMIT 1)`;

/**
 * The derived captain columns of a Team in API answers: `captain_player_id` (the flagged player)
 * and `captain_user_id` (that player's account; kept in the API shape for the SPA's "is this my
 * team" and link buttons). Neither is a column of teams.
 */
export const teamCaptainColumns = (t: string) => `${teamCaptainPlayerSql(t)} AS captain_player_id, ${teamCaptainUserSql(t)} AS captain_user_id`;

/** `SELECT teams.*` plus the derived captain columns; append `WHERE ...`. */
export const TEAMS_SELECT = `SELECT teams.*, ${teamCaptainColumns('teams')} FROM teams`;

/** Fields of a Team in API answers that are derived, never written (dropped from team writes). */
export const DERIVED_TEAM_FIELDS = ['captain_player_id', 'captain_user_id'] as const;

/**
 * Whether account ?1 is the captain of team ?2 (bind both): the account's player is flagged and on
 * that team's squad.
 */
export const IS_CAPTAIN_OF_TEAM_SQL = `SELECT 1 AS ok FROM players pl JOIN team_members m ON m.player_id = pl.id
  WHERE pl.user_id = ?1 AND pl.is_captain = 1 AND m.team_id = ?2`;

/**
 * Writes that make `playerId` the captain of `teamId` (the player must already be on that squad, in
 * the same batch or before), or leave the team without a captain (`playerId` null). The previous
 * captain is unflagged FIRST, in its own statement: the 0021 trigger refuses a second captain.
 */
export function setCaptainStatements(db: D1Database, teamId: string, playerId: string | null, now: string): D1PreparedStatement[] {
  const out = [
    db
      .prepare(
        `UPDATE players SET is_captain = 0, updated_at = ?3
          WHERE is_captain = 1 AND id IN (SELECT player_id FROM team_members WHERE team_id = ?1) AND id IS NOT ?2`,
      )
      .bind(teamId, playerId, now),
  ];
  if (playerId) out.push(db.prepare('UPDATE players SET is_captain = 1, updated_at = ? WHERE id = ? AND is_captain = 0').bind(now, playerId));
  return out;
}

/**
 * The person behind a sign-in account, for the session (bind ?1 = account id): their player, its
 * tournament, squad team and flag, and whether it is a referee account (0017 tournament_referees).
 * Organisers are recognised by their profile instead.
 */
export const ACCOUNT_PERSON_COLUMNS = `lp.id AS player_id, lp.tournament_id AS player_tournament_id, lp.full_name AS player_name,
            lp.is_captain AS player_is_captain,
            (SELECT m.team_id FROM team_members m WHERE m.player_id = lp.id) AS player_team_id,
            (SELECT lt.disabled_at IS NOT NULL FROM tournaments lt WHERE lt.id = lp.tournament_id) AS player_tournament_disabled,
            EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = u.id) AS is_referee,
            (SELECT r.label FROM tournament_referees r WHERE r.user_id = u.id ORDER BY r.revoked_at IS NOT NULL, r.created_at DESC LIMIT 1) AS referee_label`;

/** Join for ACCOUNT_PERSON_COLUMNS (auth_users aliased `u`). */
export const ACCOUNT_PERSON_JOIN = 'LEFT JOIN players lp ON lp.user_id = u.id';

export interface AccountPersonRow {
  player_id: string | null;
  player_tournament_id: string | null;
  player_name: string | null;
  player_is_captain: number | null;
  player_team_id: string | null;
  player_tournament_disabled: number | null;
  is_referee: number;
  referee_label: string | null;
}

/** What an account without an organiser profile is: a captain, a player, a referee, or nothing. */
export type AccountKind = 'captain' | 'player' | 'referee' | null;

/** The kind of a profile-less account from its ACCOUNT_PERSON_COLUMNS (a player link wins over a referee row). */
export function accountKind(row: Pick<AccountPersonRow, 'player_id' | 'player_is_captain' | 'player_team_id' | 'is_referee'>): AccountKind {
  if (row.player_id) return row.player_is_captain === 1 && row.player_team_id ? 'captain' : 'player';
  if (row.is_referee === 1) return 'referee';
  return null;
}
