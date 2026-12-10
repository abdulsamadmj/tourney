/**
 * LiveMatch (src/lib/matchday/contract.ts) from a match row and its events, the same way on the
 * Worker (live snapshot, GET /api/tournaments/:id/live-matches) and in the offline demo store.
 */
import type { Lineup, LiveMatch, LiveStatus, MatchPeriod } from './contract';
import { baseMinute, periodMinutes, type ClockConfig, type LiveState } from './clock';
import { sortEvents, toRecord, type StoredEvent } from './events';
import { parseScore } from '../sport/badminton';

/** Matches finished less than this long ago stay in the live list (the full-time card). */
export const RECENT_END_MS = 10 * 60_000;

/** The columns of a match row this module reads (D1 row decoded, or a demo Match). */
export interface LiveMatchSource {
  id: string;
  code?: string | null;
  status: string;
  stage?: string;
  is_knockout?: boolean;
  match_number?: number;
  scheduled_at?: string | null;
  venue?: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number;
  away_score: number;
  home_pens?: number | null;
  away_pens?: number | null;
  winner_team_id?: string | null;
  completed_at?: string | null;
  started_at?: string | null;
  clock_period?: number | null;
  clock_running?: boolean | number | null;
  clock_started_at?: string | null;
  clock_elapsed_ms?: number | null;
  clock_period_minutes?: number | null;
  live_phase?: string | null;
  live_at?: string | null;
  /** Badminton (0022): category, and the rally score (JSON or decoded). */
  category?: string | null;
  score_detail?: unknown;
}

export const isKnockout = (m: Pick<LiveMatchSource, 'is_knockout' | 'stage'>) => !!m.is_knockout || (!!m.stage && m.stage !== 'group');

/** The clock state of a match row. */
export function liveStateOf(m: LiveMatchSource): LiveState {
  const period = m.clock_period && m.clock_period >= 1 && m.clock_period <= 5 ? (m.clock_period as MatchPeriod) : null;
  return {
    status: m.status,
    phase: m.live_phase === 'playing' || m.live_phase === 'break' ? m.live_phase : null,
    period,
    running: m.clock_running === true || m.clock_running === 1,
    started_at: m.clock_started_at ?? null,
    elapsed_ms: m.clock_elapsed_ms ?? 0,
    period_minutes: m.clock_period_minutes ?? null,
  };
}

/** Match row columns for a clock state (what the Worker writes; the demo assigns them). */
export function liveColumns(s: LiveState) {
  return {
    status: s.status,
    live_phase: s.phase,
    clock_period: s.period,
    clock_running: s.running,
    clock_started_at: s.started_at,
    clock_elapsed_ms: Math.max(0, Math.round(s.elapsed_ms)),
    clock_period_minutes: s.period_minutes,
  };
}

export function liveStatus(m: Pick<LiveMatchSource, 'status' | 'live_phase'>): LiveStatus {
  if (m.status === 'live') return m.live_phase === 'break' ? 'half_time' : 'live';
  if (m.status === 'completed') return 'completed';
  return 'scheduled';
}

/**
 * In the live list at `nowMs`: live, at a break, or finished in the last RECENT_END_MS after being
 * played live (a result typed in afterwards, never live, is not a live match).
 */
export function isListedLive(m: Pick<LiveMatchSource, 'status' | 'completed_at' | 'live_at' | 'started_at'>, nowMs: number): boolean {
  if (m.status === 'live') return true;
  if (m.status !== 'completed' || !m.completed_at || !(m.live_at || m.started_at)) return false;
  const at = Date.parse(m.completed_at);
  return Number.isFinite(at) && nowMs - at < RECENT_END_MS;
}

export function buildLiveMatch(
  m: LiveMatchSource,
  events: readonly StoredEvent[],
  cfg: ClockConfig,
  lineups: { home: Lineup | null; away: Lineup | null } = { home: null, away: null },
): LiveMatch {
  const s = liveStateOf(m);
  const sides = { home_team_id: m.home_team_id, away_team_id: m.away_team_id };
  return {
    match_id: m.id,
    code: m.code ?? null,
    status: liveStatus(m),
    home_team_id: m.home_team_id,
    away_team_id: m.away_team_id,
    home_score: m.home_score ?? 0,
    away_score: m.away_score ?? 0,
    home_pens: m.home_pens ?? null,
    away_pens: m.away_pens ?? null,
    clock: {
      period: s.period,
      running: s.running,
      started_at: s.started_at,
      elapsed_ms: s.elapsed_ms,
      period_minutes: s.period_minutes ?? (s.period ? periodMinutes(s.period, cfg) : cfg.halfMinutes),
      base_minute: baseMinute(s.period, cfg),
    },
    venue: m.venue ?? null,
    events: sortEvents(events.filter(e => e.match_id === m.id).map(e => toRecord(e, sides))),
    lineups,
    stage: m.stage,
    is_knockout: isKnockout(m),
    match_number: m.match_number,
    scheduled_at: m.scheduled_at ?? null,
    live_at: m.live_at ?? null,
    ended_at: m.status === 'completed' ? m.completed_at ?? null : null,
    winner_team_id: m.winner_team_id ?? null,
    ...(m.score_detail != null ? { category: m.category ?? null, badminton: parseScore(m.score_detail) } : m.category ? { category: m.category } : {}),
  };
}

/** Live list order: live first, then breaks, then just finished (latest first). */
export function sortLiveMatches(list: readonly LiveMatch[]): LiveMatch[] {
  const rank = (m: LiveMatch) => (m.status === 'live' ? 0 : m.status === 'half_time' ? 1 : 2);
  return [...list].sort(
    (a, b) => rank(a) - rank(b) || (b.ended_at ?? '').localeCompare(a.ended_at ?? '') || (a.match_number ?? 0) - (b.match_number ?? 0),
  );
}
