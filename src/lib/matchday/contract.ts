/**
 * Match day: shared contract for the referee module, live matches, captain lineups, the player
 * module, fixture reveal and match narration (docs/design/MATCHDAY.md).
 *
 * Owner brief (2026-12-06): "fixture lotting animations once the group draw is done; captain: lineup
 * editing for each match, players anywhere (no position restriction), used on the match live
 * screens; player module: stats, the player edits only his image; referee module: set a match live,
 * control it, add match events (any events); narration on the public live dashboard from these
 * events (not just the auction)."
 *
 * Pure types/constants. Migrations: 0017_match_live (referee agent), 0018_lineups (lineup agent),
 * 0019_player_accounts (player agent). 0016 (tournament format) is also unapplied in production.
 */
import type { BadmintonScore } from '../sport/badminton';

/* ------------------------------------------------------------------ match events */

/** Any event a referee can log. `custom` carries free text in `note`. */
export type MatchEventKind =
  | 'kickoff' // period start (period 1, 2, ET...)
  | 'half_time'
  | 'full_time'
  | 'goal'
  | 'own_goal'
  | 'penalty_goal'
  | 'penalty_miss'
  | 'yellow_card'
  | 'second_yellow'
  | 'red_card'
  | 'substitution' // player_id = off, player_in_id = on
  | 'save'
  | 'chance' // shot / near miss
  | 'woodwork'
  | 'foul'
  | 'corner'
  | 'offside'
  | 'injury'
  | 'shootout_kick' // penalty shoot-out kick: data.scored boolean
  | 'pause' // clock stopped (stoppage) / 'resume'
  | 'resume'
  | 'custom';

/** Events that change the score (own_goal counts for the other side: team_id = the team credited). */
export const SCORING_KINDS: MatchEventKind[] = ['goal', 'own_goal', 'penalty_goal'];

export type MatchPeriod = 1 | 2 | 3 | 4 | 5; // 1st half, 2nd half, ET1, ET2, shoot-out

export interface MatchEventRecord {
  id: string;
  match_id: string;
  /** Team the event belongs to (credited team for goals incl. own goals); null for neutral events. */
  team_id: string | null;
  player_id: string | null;
  assist_player_id: string | null;
  player_in_id: string | null;
  kind: MatchEventKind;
  period: MatchPeriod | null;
  /** Match minute shown to people (computed from the clock when logged, editable). */
  minute: number;
  /** Extra detail: custom text, foul description... */
  note: string | null;
  data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
}

/* ------------------------------------------------------------------ live match */

export type LiveStatus = 'scheduled' | 'live' | 'half_time' | 'completed';

export interface MatchClock {
  period: MatchPeriod | null;
  running: boolean;
  /** When the current running stretch started (ISO), null when stopped. */
  started_at: string | null;
  /** Milliseconds already played in this period before started_at. */
  elapsed_ms: number;
  /** Period length in minutes (from settings: match_duration_minutes / 2 for halves). */
  period_minutes: number;
  /**
   * Additive (referee engine): match minutes played before this period (0, one half, two halves...),
   * so a screen can show the minute without the tournament's settings. readClock() in
   * src/lib/matchday/clock.ts turns a clock into "23'" / "45+2'" / "34:05".
   */
  base_minute?: number;
}

export interface LiveMatch {
  match_id: string;
  code: string | null;
  status: LiveStatus;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number;
  away_score: number;
  home_pens: number | null;
  away_pens: number | null;
  clock: MatchClock;
  venue: string | null;
  events: MatchEventRecord[];
  /** Lineups when the captains have set them (see Lineup). */
  lineups: { home: Lineup | null; away: Lineup | null };
  /*
   * Additive (referee engine, src/lib/matchday/live.ts). `status` 'half_time' covers every break
   * between periods: clock.period 1 = half time, 2 = before extra time, 3 = extra-time half time.
   * Period 5 = the penalty shoot-out (home_pens / away_pens are the running tally).
   */
  stage?: string;
  is_knockout?: boolean;
  match_number?: number;
  scheduled_at?: string | null;
  /** First kick-off. */
  live_at?: string | null;
  /** Full time (matches.completed_at); the live list keeps a match ~10 minutes after it. */
  ended_at?: string | null;
  winner_team_id?: string | null;
  /** Badminton (migration 0022, src/lib/sport/badminton.ts): the category, and the rally score. */
  category?: string | null;
  badminton?: BadmintonScore | null;
}

/* ------------------------------------------------------------------ lineups */

export interface LineupSpot {
  player_id: string;
  /** Free placement on a vertical pitch, 0..1 (x left->right, y own goal (1) -> opponent goal (0)). */
  x: number;
  y: number;
}

export interface Lineup {
  match_id: string;
  team_id: string;
  starters: LineupSpot[];
  bench: string[];
  captain_player_id: string | null;
  /** Optional label, e.g. "2-3-1" (free text, no position rules). */
  shape: string | null;
  updated_at: string;
  updated_by: string | null;
}

/** PUT /api/matches/:id/lineups/:teamId body (the whole lineup; fewer starters than players_on_field is fine). */
export interface LineupInput {
  starters: LineupSpot[];
  bench: string[];
  captain_player_id: string | null;
  shape: string | null;
}

/** A squad player as the lineup screens show them (never a phone number). */
export interface LineupPlayer {
  id: string;
  team_id: string;
  name: string;
  nickname: string | null;
  photo_url: string | null;
  position: string | null;
  jersey_number: number | null;
}

/**
 * GET /api/matches/:id/lineups (public, the tournament's visibility). `players` holds both squads
 * (lineups only name players still in their team's squad). `locked`: the match is over, only
 * admins may still change a lineup.
 */
export interface MatchLineups {
  match_id: string;
  status: string;
  locked: boolean;
  players_on_field: number;
  home_team_id: string | null;
  away_team_id: string | null;
  home: Lineup | null;
  away: Lineup | null;
  players: Record<string, LineupPlayer>;
}

/* ------------------------------------------------------------------ roles
 * referee: a tournament-level role an admin grants with a private sign-in link (like captain links;
 *          table tournament_referees). Referees control any match of that tournament: status, clock,
 *          events, score. Admins can do everything a referee can.
 * player:  a players row linked to an auth user (players.user_id) via a private sign-in link the
 *          admin copies from the Players page. A player may change ONLY their own photo.
 * Neither role grants captain or admin rights (verify every route's checks).
 * ------------------------------------------------------------------ */
export type MatchdayRole = 'referee' | 'player';

/* ------------------------------------------------------------------ player stats */
export interface PlayerStats {
  player_id: string;
  team_id: string | null;
  matches: number; // appearances (in a lineup's starters or subbed on), else matches of their team
  starts: number;
  goals: number;
  assists: number;
  own_goals: number;
  penalties_scored: number;
  yellow_cards: number;
  red_cards: number;
  /** Matches where the player's team won with them in the lineup. */
  wins: number;
  /** Completed matches they kept goal in without conceding (lib/matchday/stats.ts keeperOf). */
  clean_sheets: number;
}

/* ------------------------------------------------------------------ narration
 * The public live dashboard narrates match moments (goal, cards, half time, full time, kick-off,
 * penalties, big saves) and tournament moments (draw picks, fixtures revealed, champions) with the
 * existing announcer (src/lib/announcer: neural voice with browser fallback, respects the narrator
 * toggle and the admin's settings). English only; Malayalam commentary stays off.
 * ------------------------------------------------------------------ */
export type NarrationMoment =
  | { kind: 'match_event'; match: LiveMatch; event: MatchEventRecord }
  | { kind: 'match_status'; match: LiveMatch; status: LiveStatus }
  | { kind: 'fixtures_revealed'; count: number }
  | { kind: 'draw_pick'; team_id: string; slot: string }
  | { kind: 'champions'; team_id: string };
