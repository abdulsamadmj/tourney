/**
 * Shapes of the referee API (worker/routes/referee.ts) shared by both backends' clients
 * (src/lib/matchday/liveApi.ts) and the offline demo store.
 */
import type { ClockConfig, LiveAction } from './clock';
import type { LiveMatch, MatchEventRecord } from './contract';
import type { Match } from '../../types/database.types';
import type { Side } from '../sport/badminton';
import type { BadmintonAction } from '../sport/badmintonMatch';
import type { BadmintonProgressResult } from '../sport/badmintonProgress';

export type MatchControlRole = 'admin' | 'referee';

export interface BoardPlayer {
  id: string;
  full_name: string;
  nickname: string | null;
  photo_url: string | null;
  position: string | null;
  player_number: number | null;
  jersey_number: number | null;
}

export interface BoardTeam {
  id: string;
  name: string;
  slug: string | null;
  logo_url: string | null;
  primary_color: string | null;
  secondary_color: string | null;
  players: BoardPlayer[];
}

/** GET /api/tournaments/:id/referee: the console's data in one read. */
export interface RefereeBoard {
  tournament_id: string;
  role: MatchControlRole;
  config: ClockConfig;
  /** Every match of the tournament (match order), with clock and events. */
  matches: LiveMatch[];
  teams: BoardTeam[];
}

/** POST /api/matches/:id/live. `end` also carries the finalize result (winner, pens, stage). */
export interface LiveActionResult {
  success: boolean;
  action: LiveAction;
  live: LiveMatch | null;
  winner_team_id?: string | null;
  loser_team_id?: string | null;
  home_pens?: number | null;
  away_pens?: number | null;
  stage?: string | null;
}

/** POST / PATCH /api/matches/:id/events body (team_id: the credited team for goals and own goals). */
export interface EventBody {
  kind?: MatchEventRecord['kind'];
  team_id?: string | null;
  player_id?: string | null;
  assist_player_id?: string | null;
  player_in_id?: string | null;
  minute?: number | null;
  period?: number | null;
  note?: string | null;
  data?: Record<string, unknown> | null;
}

export interface EventResult {
  event: MatchEventRecord;
  live: LiveMatch | null;
}

/** GET /api/tournaments/:id/referees (admins). */
export interface RefereeSummary {
  user_id: string;
  label: string;
  created_at: string;
  active_links: number;
  link_expires_at: string | null;
  last_used_at: string | null;
  active_sessions: number;
}

/** A sign-in link, shown once (only its hash is stored). */
export interface RefereeLink {
  user_id: string;
  label: string;
  url: string;
  expires_at: string;
}

/** POST /api/matches/:id/badminton (worker/routes/badminton.ts). */
export interface BadmintonActionBody {
  action: BadmintonAction;
  /** rally: who won it; retire: who retires. */
  side?: Side;
  /** start: who serves first (the toss). */
  first_server?: Side;
  /** rally / undo: the rallies the client's score had (totalRallies); a mismatch is 409 stale_score. */
  seq?: number;
}

export interface BadmintonActionResult {
  success: boolean;
  action: BadmintonAction;
  live: LiveMatch | null;
  /** A finished match: the next round drawn, the champion, the tournament completed. */
  progress?: BadmintonProgressResult;
}

/** POST /api/tournaments/:id/badminton/draw. */
export interface BadmintonDrawResult {
  success: boolean;
  category: string;
  matches: Match[];
}
