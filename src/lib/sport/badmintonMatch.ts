/**
 * The badminton scorer's actions on one match (docs/design/BADMINTON.md, section 2.3), pure: the
 * Worker (worker/routes/badminton.ts) and the offline demo (src/lib/matchday/demoReferee.ts) plan
 * a write with `planBadmintonAction` and apply the plan to D1 / the demo store; the referee console
 * applies the same rally functions optimistically.
 *
 *   start   toss done: the match goes live (status 'live', live_phase 'playing'), a fresh score
 *           with the first server, a 'kickoff' event. On a live match with no rally yet it only
 *           changes the first server (the toss again).
 *   rally   `side` won the rally (addRally). A game won writes a 'custom' game event
 *           (BadmintonGameEventData); the match won finishes it (winner, 'full_time').
 *   undo    takes the last rally back (undoRally); a game it un-ends loses its event. On a finished
 *           match it reopens it (a match won on the court takes back the winning rally; a
 *           retirement / walkover is simply taken back).
 *   retire  `side` retires (live) or gives a walkover (not started): the other side wins.
 *   reopen  a finished match back to live, the same as undo on a finished match.
 *
 * Reopening is refused once the category's next round is drawn (`nextRoundDrawn`), and a bye
 * (no opponent) is never played or reopened.
 */
import {
  addRally,
  gamesLine,
  gamesWon,
  newScore,
  other,
  parseScore,
  undoRally,
  type BadmintonGameEventData,
  type BadmintonRules,
  type BadmintonScore,
  type Side,
} from './badminton';

export const BADMINTON_ACTIONS = ['start', 'rally', 'undo', 'retire', 'reopen'] as const;
export type BadmintonAction = (typeof BADMINTON_ACTIONS)[number];

export interface BadmintonActionInput {
  action: BadmintonAction;
  side?: Side | null;
  first_server?: Side | null;
  /**
   * The rallies the client's score had when the referee tapped (totalRallies). When given and the
   * stored score has another count, the write is refused (409 stale_score): two phones tapping
   * the same rally never count it twice.
   */
  seq?: number | null;
}

/** The match columns the planner reads (a D1 row decoded, or a demo Match). */
export interface BadmintonMatchRow {
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  winner_team_id?: string | null;
  score_detail?: unknown;
  started_at?: string | null;
  live_at?: string | null;
}

/** A match event to write (the Worker / demo fill id, match_id, created_by, created_at). */
export interface PlannedEvent {
  event_type: 'kickoff' | 'custom' | 'full_time';
  team_id: string | null;
  period: number;
  minute: number;
  note: string | null;
  data: Record<string, unknown> | null;
}

/** Data of the result ('full_time') event. */
export interface BadmintonResultEventData {
  badminton: 'result';
  /** "21-15, 18-21, 21-19", home first. */
  games: string;
  winner: Side;
  /** The side that retired (live) or gave a walkover (not started). */
  retired?: Side;
  walkover?: boolean;
}

export interface BadmintonPlan {
  /** Match columns to set (score_detail as JSON text). */
  set: {
    status?: 'scheduled' | 'live' | 'completed';
    live_phase?: 'playing' | null;
    score_detail?: string | null;
    home_score?: number;
    away_score?: number;
    winner_team_id?: string | null;
    completed_at?: string | null;
    started_at?: string | null;
    live_at?: string | null;
  };
  /** Events to add, in order. */
  add: PlannedEvent[];
  /** Game events (by game number) to delete. */
  deleteGames: number[];
  /** Delete the match's 'full_time' event(s). */
  deleteFullTime: boolean;
  /** This write finished the match (the round may be complete: run the progression). */
  finished: boolean;
  /** This write took a finished match back (a recorded champion of its category goes). */
  reopened: boolean;
  /** The score after the write. */
  score: BadmintonScore;
}

export interface BadmintonPlanError {
  status: number;
  code: string;
  message: string;
}

export type BadmintonPlanResult = { ok: true; plan: BadmintonPlan } | { ok: false; error: BadmintonPlanError };

export const totalRallies = (s: Pick<BadmintonScore, 'rallies'>) => s.rallies.reduce((n, r) => n + (r?.length ?? 0), 0);

const fail = (status: number, code: string, message: string): BadmintonPlanResult => ({ ok: false, error: { status, code, message } });

const isSide = (v: unknown): v is Side => v === 'home' || v === 'away';

export function isBadmintonAction(v: unknown): v is BadmintonAction {
  return typeof v === 'string' && (BADMINTON_ACTIONS as readonly string[]).includes(v);
}

function gameEvent(g: { game: number; side: Side; home: number; away: number }, teams: Record<Side, string | null>, match: boolean): PlannedEvent {
  const data: BadmintonGameEventData = { badminton: 'game', game: g.game, home: g.home, away: g.away, winner: g.side, match };
  return { event_type: 'custom', team_id: teams[g.side], period: Math.min(5, g.game), minute: 0, note: `Game ${g.game}`, data: { ...data } };
}

function resultEvent(score: BadmintonScore, winner: Side, teams: Record<Side, string | null>, extra: { retired?: Side; walkover?: boolean } = {}): PlannedEvent {
  const data: BadmintonResultEventData = { badminton: 'result', games: gamesLine(score), winner, ...extra };
  const note = extra.walkover ? 'walkover' : extra.retired ? 'retired' : null;
  return { event_type: 'full_time', team_id: null, period: Math.min(5, score.games.length), minute: 0, note, data: { ...data } };
}

/** The game numbers (1-based) won in `before` and not any more in `after`. */
function unendedGames(before: BadmintonScore, after: BadmintonScore): number[] {
  const out: number[] = [];
  before.games.forEach((g, i) => {
    if (g.winner && !after.games[i]?.winner) out.push(i + 1);
  });
  return out;
}

const scoreCols = (s: BadmintonScore) => {
  const w = gamesWon(s);
  return { score_detail: JSON.stringify(s), home_score: w.home, away_score: w.away };
};

/**
 * Plan one scorer action. `rules`: the category's rules (a new score uses them; a stored score
 * keeps its own). `now`: ISO time of the write.
 */
export function planBadmintonAction(
  m: BadmintonMatchRow,
  input: BadmintonActionInput,
  opts: { rules?: Partial<BadmintonRules> | null; now: string; nextRoundDrawn?: boolean },
): BadmintonPlanResult {
  const { now } = opts;
  const teams: Record<Side, string | null> = { home: m.home_team_id, away: m.away_team_id };
  const score = parseScore(m.score_detail ?? null, opts.rules);
  const base: Omit<BadmintonPlan, 'set' | 'score'> = { add: [], deleteGames: [], deleteFullTime: false, finished: false, reopened: false };
  const hasBoth = !!(m.home_team_id && m.away_team_id);
  const seqOk = () => input.seq === undefined || input.seq === null || input.seq === totalRallies(score);
  const stale = () => fail(409, 'stale_score', 'The score changed on another device. It is up to date now: check it and tap again.');

  /** A finished match back in play (undo / reopen). */
  const reopen = (): BadmintonPlanResult => {
    if (!hasBoth) return fail(409, 'bye', 'A bye has no match to reopen.');
    if (opts.nextRoundDrawn) return fail(409, 'next_round_drawn', 'The next round is already drawn, so this result can no longer change.');
    if (score.winner) {
      // Won on the court: take the winning rally back, the match is at match point again.
      const after = undoRally(score);
      return {
        ok: true,
        plan: {
          ...base,
          set: { status: 'live', live_phase: 'playing', winner_team_id: null, completed_at: null, ...scoreCols(after) },
          deleteGames: unendedGames(score, after),
          deleteFullTime: true,
          reopened: true,
          score: after,
        },
      };
    }
    // Retired / walkover: taken back. A walkover before the start goes back to not started.
    const played = totalRallies(score) > 0 || !!m.live_at;
    return {
      ok: true,
      plan: {
        ...base,
        set: played ? { status: 'live', live_phase: 'playing', winner_team_id: null, completed_at: null } : { status: 'scheduled', live_phase: null, winner_team_id: null, completed_at: null },
        deleteFullTime: true,
        reopened: true,
        score,
      },
    };
  };

  switch (input.action) {
    case 'start': {
      const fs = isSide(input.first_server) ? input.first_server : null;
      if (m.status === 'completed') return fail(409, 'match_completed', 'This match is over. Reopen it first.');
      if (!hasBoth) return fail(409, 'teams_missing', 'Both entries must be known before the match starts.');
      if (m.status === 'live') {
        if (totalRallies(score) > 0) return fail(409, 'already_started', 'The match is already under way.');
        const s = { ...score, first_server: fs };
        return { ok: true, plan: { ...base, set: { score_detail: JSON.stringify(s) }, score: s } };
      }
      const s = newScore(opts.rules, fs);
      return {
        ok: true,
        plan: {
          ...base,
          set: { status: 'live', live_phase: 'playing', started_at: m.started_at ?? now, live_at: m.live_at ?? now, ...scoreCols(s) },
          add: [{ event_type: 'kickoff', team_id: null, period: 1, minute: 0, note: null, data: null }],
          score: s,
        },
      };
    }
    case 'rally': {
      if (!isSide(input.side)) return fail(400, 'bad_request', 'side must be home or away');
      if (m.status !== 'live') return fail(409, m.status === 'completed' ? 'match_completed' : 'not_live', m.status === 'completed' ? 'This match is over.' : 'Start the match first.');
      if (score.winner) return fail(409, 'match_won', 'The match is already won.');
      if (!seqOk()) return stale();
      const r = addRally(score, input.side);
      const add: PlannedEvent[] = [];
      if (r.game_won) add.push(gameEvent(r.game_won, teams, !!r.match_won));
      const set: BadmintonPlan['set'] = scoreCols(r.score);
      if (r.match_won) {
        Object.assign(set, { status: 'completed', live_phase: null, winner_team_id: teams[r.match_won], completed_at: now });
        add.push(resultEvent(r.score, r.match_won, teams));
      }
      return { ok: true, plan: { ...base, set, add, finished: !!r.match_won, score: r.score } };
    }
    case 'undo': {
      if (m.status === 'completed') return reopen();
      if (m.status !== 'live') return fail(409, 'not_live', 'Nothing to undo: the match has not started.');
      if (!seqOk()) return stale();
      if (!totalRallies(score)) return fail(409, 'nothing_to_undo', 'Nothing to undo yet.');
      const after = undoRally(score);
      return { ok: true, plan: { ...base, set: scoreCols(after), deleteGames: unendedGames(score, after), score: after } };
    }
    case 'retire': {
      if (!isSide(input.side)) return fail(400, 'bad_request', 'side must be home or away (the side that retires)');
      if (m.status === 'completed') return fail(409, 'match_completed', 'This match is over.');
      if (!hasBoth) return fail(409, 'teams_missing', 'Both entries must be known.');
      const walkover = m.status !== 'live';
      const s = m.score_detail != null ? score : newScore(opts.rules, null);
      const winner = other(input.side);
      return {
        ok: true,
        plan: {
          ...base,
          set: { status: 'completed', live_phase: null, winner_team_id: teams[winner], completed_at: now, ...scoreCols(s) },
          add: [resultEvent(s, winner, teams, { retired: input.side, walkover })],
          finished: true,
          score: s,
        },
      };
    }
    case 'reopen': {
      if (m.status !== 'completed') return fail(409, 'not_completed', 'This match is not finished.');
      return reopen();
    }
  }
}
