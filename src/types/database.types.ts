import type { MatchEventKind } from '../lib/matchday/contract';


export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type TournamentStatus = 'draft' | 'registration' | 'auction' | 'ready' | 'in_progress' | 'completed';
export type UserRole = 'admin' | 'captain';
export type PlayerPosition = 'GK' | 'DEF' | 'MID' | 'FWD' | 'ALL_ROUNDER';
export type RegistrationStatus = 'pre_registered' | 'auction_pool' | 'withdrawn';
export type AuctionPlayerStatus = 'upcoming' | 'in_ring' | 'sold' | 'unsold' | 'passed';
export type MatchStatus = 'scheduled' | 'live' | 'completed' | 'postponed' | 'cancelled';
export type MatchStage = 'group' | 'quarter_final' | 'semi_final' | 'third_place' | 'final';
/** match_events.event_type: every MatchEventKind since migration 0017 (src/lib/matchday/contract.ts). */
export type MatchEventType = MatchEventKind;
export type TournamentFormat = 'round_robin' | 'group_knockout' | 'straight_knockout';

export interface Tournament {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo_url: string | null;
  banner_url: string | null;
  venue_name: string;
  venue_address: string;
  tournament_date: string;
  start_time: string;
  end_time: string;
  status: TournamentStatus;
  is_public: boolean;
  /** Upload quota counters (D1 only, migration 0005). Absent on the Supabase and demo backends. */
  media_bytes?: number;
  media_count?: number;
  /** Set when the platform admin disabled the tournament (D1 only, migration 0006). */
  disabled_at?: string | null;
  disabled_reason?: string | null;
  /** Migration 0022 (src/lib/sport/sport.ts): 'football' (default) or 'badminton'. Absent = football. */
  sport?: 'football' | 'badminton';
  created_at: string;
  updated_at: string;
}

export interface TournamentSettings {
  id: string;
  tournament_id: string;
  max_teams: number;
  initial_registered_players_per_team: number;
  min_squad_size: number;
  max_squad_size: number;
  players_on_field: number;
  allow_edit_teams_after_auction: boolean;
  token_budget_per_team: number;
  min_starting_bid: number;
  bid_increment: number;
  min_player_acquisition_price: number;
  max_players_per_team_auction: number;
  can_pass: boolean;
  nomination_by: 'admin' | 'captain';
  match_duration_minutes: number;
  half_duration_minutes: number;
  break_duration_minutes: number;
  default_time_between_matches_minutes: number;
  extra_time_enabled: boolean;
  penalties_enabled: boolean;
  format: TournamentFormat;
  num_groups: number;
  teams_advancing_per_group: number;
  points_win: number;
  points_draw: number;
  points_loss: number;
  tie_breaker_rules: string[];
  extra_settings: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  role: UserRole;
  phone: string | null;
  /**
   * Captains: the tournament of their player (a captain has no stored profile since 0021; the
   * Worker builds this one). Null for organisers and referees.
   * Optional because the Supabase backend has no such column.
   */
  tournament_id?: string | null;
  /**
   * Captains: the player this account signs in for (players.user_id). Captains have no stored
   * profile (0021): the Worker builds this profile from the player. Absent for organisers.
   */
  player_id?: string | null;
  /** Captain rows of GET /api/captains: the team they captain. */
  team_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Team {
  id: string;
  tournament_id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  primary_color: string;
  secondary_color: string;
  /**
   * Derived, never stored (migration 0021: a captain is only a player with `is_captain`): the
   * sign-in account of the team's captain player, or null (no captain, or a captain with no
   * account yet). Use `captain_player_id` to ask "does the team have a captain".
   */
  captain_user_id?: string | null;
  /** Derived, never stored: the squad player with `is_captain`, or null. Older backends omit it. */
  captain_player_id?: string | null;
  status: 'active' | 'inactive' | 'disqualified';
  /** Migration 0022: badminton, the entry's category id (src/lib/sport/badminton.ts). */
  category?: string | null;
  created_at: string;
  updated_at: string;
  captain?: Profile;
  wallet?: TeamWallet;
  members?: TeamMember[];
}

export interface TeamWallet {
  id: string;
  tournament_id: string;
  team_id: string;
  allocated_tokens: number;
  spent_tokens: number;
  updated_at: string;
}

export interface TokenTransaction {
  id: string;
  tournament_id: string;
  team_id: string;
  transaction_type: 'initial_allocation' | 'auction_spend' | 'adjustment' | 'refund';
  amount: number;
  reference_id: string | null;
  description: string | null;
  created_at: string;
}

export interface PlayerStats {
  pace?: number;
  shooting?: number;
  passing?: number;
  defense?: number;
  physical?: number;
  [key: string]: number | undefined;
}

export interface Player {
  id: string;
  tournament_id: string;
  full_name: string;
  nickname: string | null;
  photo_url: string | null;
  position: PlayerPosition;
  player_number: number | null;
  rating: number;
  stats: PlayerStats;
  notes: string | null;
  registration_status: RegistrationStatus;
  /**
   * Normalised `+<country><number>` (src/lib/phone.ts), or null. Private: the Worker sends it only to
   * the tournament's owner, co-admins and platform admins, and to the captain of the player's team
   * (their own squad); everywhere else the key is absent.
   */
  phone?: string | null;
  /**
   * Migrations 0020/0021 ("a captain is a player"): true while this player captains the team of
   * their squad. The only record of captaincy. Optional: older backends omit it.
   */
  is_captain?: boolean;
  /** The player's sign-in account (captain or not; kept when they stop being captain), or null. */
  user_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeamMember {
  id: string;
  tournament_id: string;
  team_id: string;
  player_id: string;
  assignment_type: 'pre_registered' | 'auction_acquired' | 'captain' | 'replacement';
  acquisition_price: number;
  jersey_number: number | null;
  assigned_at: string;
  player?: Player;
  team?: Team;
}

/**
 * Where the auction session is (migration 0010): the live auction, the interactive randomiser
 * round for unsold players, the squad reveal show, or done. docs/design/ROUNDS_AND_REVEAL.md.
 */
export type AuctionPhase = 'auction' | 'randomiser' | 'squad_reveal' | 'done';

/** One pack opened in the randomiser round. */
export interface RandomiserPick {
  /** 1-based, in order. */
  seq: number;
  player_id: string;
  team_id: string;
  /** ISO time the pack was opened (screens animate picks newer than what they have seen). */
  at: string;
  /** Who pressed "Open pack": the team's captain, or an admin on the team's behalf. */
  by: 'captain' | 'admin';
}

export interface RandomiserRoundState {
  kind: 'randomiser';
  /** Teams that take turns (open slots at the start), in turn order. */
  order: string[];
  /** Index into `order` of the team whose turn it is. */
  turn: number;
  /** Lap number, 1-based (all teams with open slots had a turn = one lap). */
  round: number;
  picks: RandomiserPick[];
  /** No unsold players left, or every team is full: the admin ends the round. */
  done: boolean;
  started_at: string;
}

export interface SquadRevealState {
  kind: 'squad_reveal';
  /** Teams in reveal order. */
  order: string[];
  /** Index into `order` of the team on screen. */
  index: number;
  /** ISO time the current team's reveal started (a new value replays it). */
  step_at: string;
  started_at: string;
}

export type AuctionPhaseState = RandomiserRoundState | SquadRevealState;

export interface Auction {
  id: string;
  tournament_id: string;
  status: 'pending' | 'active' | 'paused' | 'completed';
  current_player_id: string | null;
  current_bid: number;
  current_bidder_team_id: string | null;
  bid_count: number;
  /** Opening bid clock (seconds) when a player enters the ring. */
  timer_seconds: number;
  /** Clock after each new bid (seconds). 0009 migration; optional for older rows / the demo store. */
  bid_reset_seconds?: number;
  /** The room sells (or marks unsold, with no bids) when the clock runs out. */
  auto_sell?: boolean;
  /** The room draws the next player at random a few seconds after each sale / unsold. */
  auto_draw?: boolean;
  /** 0010 migration; absent on older rows = 'auction'. */
  phase?: AuctionPhase;
  /** Parsed JSON of auctions.phase_state; null outside the randomiser round / squad reveal. */
  phase_state?: AuctionPhaseState | null;
  timer_started_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  updated_at: string;
  current_player?: Player;
  current_bidder_team?: Team;
}

export interface AuctionPlayer {
  id: string;
  tournament_id: string;
  player_id: string;
  order_index: number;
  status: AuctionPlayerStatus;
  starting_bid: number;
  final_price: number | null;
  winning_team_id: string | null;
  auctioned_at: string | null;
  /** 'random': placed in winning_team_id by the randomiser (free, no bids), not sold at auction. */
  allocation?: 'random' | null;
  player?: Player;
  winning_team?: Team;
}

export interface Bid {
  id: string;
  tournament_id: string;
  auction_id: string;
  player_id: string;
  team_id: string;
  captain_user_id: string | null;
  amount: number;
  created_at: string;
  team?: Team;
  captain?: Profile;
}

export interface TournamentGroup {
  id: string;
  tournament_id: string;
  name: string;
  order_index: number;
  teams?: Team[];
}

/** Row of group_teams (position / pot: migration 0016, set by the live group draw). */
export interface GroupTeam {
  id: string;
  group_id: string;
  team_id: string;
  position?: number | null;
  pot?: number | null;
}

export interface Match {
  id: string;
  tournament_id: string;
  group_id: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  stage: MatchStage;
  match_number: number;
  scheduled_at: string | null;
  status: MatchStatus;
  venue: string;
  home_score: number;
  away_score: number;
  winner_team_id: string | null;
  is_knockout: boolean;
  next_match_id: string | null;
  next_match_slot: 'home' | 'away' | null;
  /** Migration 0016 (src/lib/tournament/format/contract.ts MatchFormatFields); absent on older rows. */
  code?: string | null;
  round?: number | null;
  home_source?: string | null;
  away_source?: string | null;
  home_pens?: number | null;
  away_pens?: number | null;
  loser_next_match_id?: string | null;
  loser_next_match_slot?: 'home' | 'away' | null;
  current_minute: number;
  started_at: string | null;
  completed_at: string | null;
  /**
   * Migration 0017: the referee's clock (src/lib/matchday/contract.ts MatchClock, rules in
   * src/lib/matchday/clock.ts). A match at half time is status 'live' with live_phase 'break'.
   * Absent on older rows and other backends.
   */
  clock_period?: number | null;
  clock_running?: boolean;
  clock_started_at?: string | null;
  clock_elapsed_ms?: number;
  clock_period_minutes?: number | null;
  live_phase?: 'playing' | 'break' | null;
  live_at?: string | null;
  /** Migration 0022 (src/lib/sport/badminton.ts): badminton category and rally score (BadmintonScore). */
  category?: string | null;
  score_detail?: unknown;
  created_at: string;
  updated_at: string;
  home_team?: Team;
  away_team?: Team;
  winner_team?: Team;
  events?: MatchEvent[];
}

export interface MatchEvent {
  id: string;
  match_id: string;
  /**
   * The team the event belongs to; null for neutral events (kick-off, half time, a note; 0017).
   * Own goal: the team of the player who scored it (the goal counts for the other side). The
   * referee API's MatchEventRecord names the credited team instead (src/lib/matchday/events.ts).
   */
  team_id: string | null;
  player_id: string | null;
  assist_player_id: string | null;
  event_type: MatchEventType;
  minute: number;
  description: string | null;
  /** Migration 0017 (absent on older backends). */
  player_in_id?: string | null;
  period?: number | null;
  note?: string | null;
  data?: Record<string, unknown> | null;
  created_by?: string | null;
  updated_at?: string | null;
  created_at: string;
  player?: Player;
  assist_player?: Player;
  team?: Team;
}

export interface StandingsRow {
  tournament_id: string;
  group_id: string | null;
  group_name: string | null;
  team_id: string;
  team_name: string;
  team_logo: string | null;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goal_difference: number;
  points: number;
}

/** match_lineups (migration 0018) as the API returns it; the shapes live in the match-day contract. */
export type { Lineup as MatchLineup, LineupSpot, MatchLineups } from '../lib/matchday/contract';
