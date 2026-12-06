/**
 * The referee's match clock (docs/design/MATCHDAY.md): period lengths, the minute shown to people
 * (with stoppage time), and the live actions (start, pause, resume, half time, second half, extra
 * time, shoot-out, end, reopen) as pure transitions. The Worker (worker/routes/referee.ts) and the
 * offline demo store run the same rules; screens read the clock with readClock().
 *
 * Periods: 1 and 2 are the halves, 3 and 4 extra time, 5 the penalty shoot-out (no clock).
 * A period's clock counts up from 0: elapsed_ms + (now - started_at while running). The minute
 * shown is football style: the first minute of a 10-minute half is 1', the clock stops showing more
 * than the period's length and adds stoppage instead (10+2').
 */
import type { MatchClock, MatchEventKind, MatchPeriod } from './contract';

export type LiveAction = 'start' | 'pause' | 'resume' | 'half_time' | 'second_half' | 'extra_time' | 'shootout' | 'end' | 'reopen';
export const LIVE_ACTIONS: readonly LiveAction[] = ['start', 'pause', 'resume', 'half_time', 'second_half', 'extra_time', 'shootout', 'end', 'reopen'];

export interface ClockConfig {
  /** Minutes per half (periods 1 and 2). */
  halfMinutes: number;
  /** Minutes per extra-time period (3 and 4). */
  extraTimeMinutes: number;
}

export const DEFAULT_HALF_MINUTES = 10;

/**
 * Period lengths of a tournament: halves are half the format's match length
 * (format.schedule.matchMinutes, the one the fixtures are scheduled with), else the settings'
 * half_duration_minutes, else half of match_duration_minutes, else 10. Extra time: a third of a half
 * (at least 1 minute), unless given.
 */
export function clockConfig(input: {
  matchMinutes?: number | null;
  halfMinutes?: number | null;
  settingsMatchMinutes?: number | null;
  extraTimeMinutes?: number | null;
}): ClockConfig {
  const pos = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) && n >= 1 ? n : null);
  const fromMatch = pos(input.matchMinutes);
  const half = fromMatch
    ? Math.max(1, Math.ceil(fromMatch / 2))
    : pos(input.halfMinutes) ?? (pos(input.settingsMatchMinutes) ? Math.max(1, Math.ceil(pos(input.settingsMatchMinutes)! / 2)) : DEFAULT_HALF_MINUTES);
  const et = pos(input.extraTimeMinutes) ?? Math.max(1, Math.round(half / 3));
  return { halfMinutes: Math.round(half), extraTimeMinutes: Math.round(et) };
}

/** Length of a period in minutes (0 for the shoot-out). */
export function periodMinutes(period: MatchPeriod, cfg: ClockConfig): number {
  if (period === 1 || period === 2) return cfg.halfMinutes;
  if (period === 3 || period === 4) return cfg.extraTimeMinutes;
  return 0;
}

/** Match minutes played before a period starts (2nd half starts at one half, ET at two...). */
export function baseMinute(period: MatchPeriod | null, cfg: ClockConfig): number {
  switch (period) {
    case 2:
      return cfg.halfMinutes;
    case 3:
      return 2 * cfg.halfMinutes;
    case 4:
      return 2 * cfg.halfMinutes + cfg.extraTimeMinutes;
    case 5:
      return 2 * cfg.halfMinutes + 2 * cfg.extraTimeMinutes;
    default:
      return 0;
  }
}

/** Milliseconds played in the current period at `nowMs`. */
export function elapsedMs(clock: Pick<MatchClock, 'running' | 'started_at' | 'elapsed_ms'>, nowMs: number): number {
  const base = Math.max(0, clock.elapsed_ms || 0);
  if (!clock.running || !clock.started_at) return base;
  const started = Date.parse(clock.started_at);
  return Number.isFinite(started) ? base + Math.max(0, nowMs - started) : base;
}

export interface ClockReading {
  period: MatchPeriod | null;
  running: boolean;
  /** Minute shown (1-based, base of the period included), capped at the end of the period. */
  minute: number;
  /** Minutes of stoppage played past the period's length (0 when none). */
  stoppage: number;
  /** "23'" or "45+2'". Empty before kick-off. */
  minuteText: string;
  /** Running match clock "34:05" (base of the period included; stoppage keeps counting). */
  clockText: string;
  /** Seconds played in the current period. */
  periodSeconds: number;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * What a screen shows for a clock at `nowMs`. The clock's own `base_minute` / `period_minutes` are
 * used when present (LiveMatch carries them), else they come from `cfg`.
 */
export function readClock(clock: MatchClock, nowMs: number, cfg?: ClockConfig): ClockReading {
  const period = clock.period;
  if (!period) return { period: null, running: false, minute: 0, stoppage: 0, minuteText: '', clockText: '00:00', periodSeconds: 0 };
  const config = cfg ?? clockConfig({ halfMinutes: clock.period_minutes || DEFAULT_HALF_MINUTES });
  const len = clock.period_minutes || periodMinutes(period, config);
  const base = typeof clock.base_minute === 'number' ? clock.base_minute : baseMinute(period, config);
  const ms = elapsedMs(clock, nowMs);
  const seconds = Math.floor(ms / 1000);
  if (period === 5) {
    return { period, running: false, minute: base, stoppage: 0, minuteText: 'Pens', clockText: `${pad2(base)}:00`, periodSeconds: 0 };
  }
  const played = Math.floor(ms / 60_000) + 1; // football minute within the period
  const minute = base + Math.min(played, len);
  const stoppage = Math.max(0, played - len);
  const total = base * 60 + seconds;
  return {
    period,
    running: clock.running,
    minute,
    stoppage,
    minuteText: stoppage ? `${base + len}+${stoppage}'` : `${minute}'`,
    clockText: `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`,
    periodSeconds: seconds,
  };
}

/** Minute (and stoppage) to stamp on an event logged now. 0 before kick-off. */
export function eventMinute(clock: MatchClock, nowMs: number, cfg?: ClockConfig): { minute: number; stoppage: number; period: MatchPeriod | null } {
  const r = readClock(clock, nowMs, cfg);
  return { minute: r.minute, stoppage: r.stoppage, period: r.period };
}

// ---------------------------------------------------------------- live actions

/** The clock-related state of a match row (matches columns of migration 0014). */
export interface LiveState {
  status: string;
  phase: 'playing' | 'break' | null;
  period: MatchPeriod | null;
  running: boolean;
  started_at: string | null;
  elapsed_ms: number;
  period_minutes: number | null;
}

export interface LiveError {
  status: number;
  code: string;
  message: string;
}

/** An event the action writes along with it (kick-off of a period, half time, full time). */
export interface AutoEvent {
  kind: MatchEventKind;
  period: MatchPeriod | null;
  minute: number;
}

export type LiveResult = { ok: true; state: LiveState; event: AutoEvent | null } | { ok: false; error: LiveError };

export interface LiveCtx {
  now: string;
  cfg: ClockConfig;
  /** Knockout match (extra time and the shoot-out are for knockout matches only). */
  knockout: boolean;
  /** Both teams are known (a knockout slot may still be waiting for a winner). */
  hasTeams: boolean;
}

const fail = (status: number, code: string, message: string): LiveResult => ({ ok: false, error: { status, code, message } });

/** Clock fields of the match row as a MatchClock (for readClock / eventMinute). */
export function clockOf(s: LiveState, cfg: ClockConfig): MatchClock {
  return {
    period: s.period,
    running: s.running,
    started_at: s.started_at,
    elapsed_ms: s.elapsed_ms,
    period_minutes: s.period_minutes ?? (s.period ? periodMinutes(s.period, cfg) : 0),
    base_minute: baseMinute(s.period, cfg),
  };
}

/** The clock stopped at `now` (elapsed time banked). */
function stopped(s: LiveState, nowMs: number): LiveState {
  return { ...s, running: false, started_at: null, elapsed_ms: elapsedMs(s, nowMs) };
}

/** A new period starting at `now`. */
function startPeriod(s: LiveState, period: MatchPeriod, ctx: LiveCtx): LiveState {
  return {
    ...s,
    status: 'live',
    phase: 'playing',
    period,
    running: period !== 5,
    started_at: period !== 5 ? ctx.now : null,
    elapsed_ms: 0,
    period_minutes: period !== 5 ? periodMinutes(period, ctx.cfg) : null,
  };
}

/**
 * Apply a live action to a match's clock state. Errors: 409 with a code (`already_live`,
 * `match_completed`, `not_live`, `not_running`, `already_running`, `in_break`, `wrong_period`,
 * `not_knockout`, `teams_unknown`, `not_completed`), 400 `unknown_action`.
 * `end` stops the clock; the caller finalises the result (score, penalties, advancement) and sets
 * status 'completed'. `reopen` puts a completed match back to live, stopped at the end of its last
 * period; the caller undoes the result's effects.
 */
export function applyLiveAction(s: LiveState, action: LiveAction, ctx: LiveCtx): LiveResult {
  const nowMs = Date.parse(ctx.now);
  const live = s.status === 'live';
  if (action !== 'start' && action !== 'reopen' && !live) {
    return s.status === 'completed' ? fail(409, 'match_completed', 'This match is over. Reopen it to change it.') : fail(409, 'not_live', 'Start the match first.');
  }
  switch (action) {
    case 'start': {
      if (live) return fail(409, 'already_live', 'The match is already live.');
      if (s.status === 'completed') return fail(409, 'match_completed', 'This match is over. Reopen it to change it.');
      if (s.status === 'cancelled') return fail(409, 'match_cancelled', 'This match was cancelled.');
      if (!ctx.hasTeams) return fail(409, 'teams_unknown', 'Both teams must be known before kick-off.');
      const next = startPeriod(s, 1, ctx);
      return { ok: true, state: next, event: { kind: 'kickoff', period: 1, minute: 0 } };
    }
    case 'pause': {
      if (s.phase !== 'playing' || s.period === 5) return fail(409, 'in_break', 'The clock is not running in a break.');
      if (!s.running) return fail(409, 'not_running', 'The clock is already stopped.');
      return { ok: true, state: stopped(s, nowMs), event: null };
    }
    case 'resume': {
      if (s.phase !== 'playing' || s.period === 5) return fail(409, 'in_break', 'Start the next period instead.');
      if (s.running) return fail(409, 'already_running', 'The clock is already running.');
      return { ok: true, state: { ...s, running: true, started_at: ctx.now }, event: null };
    }
    case 'half_time': {
      if (s.phase !== 'playing' || (s.period !== 1 && s.period !== 3)) {
        return fail(409, 'wrong_period', 'Half time comes at the end of the first half (or the first period of extra time).');
      }
      const minute = eventMinute(clockOf(s, ctx.cfg), nowMs, ctx.cfg).minute;
      return { ok: true, state: { ...stopped(s, nowMs), phase: 'break' }, event: { kind: 'half_time', period: s.period, minute } };
    }
    case 'second_half': {
      if (s.phase !== 'break' || (s.period !== 1 && s.period !== 3)) return fail(409, 'wrong_period', 'The second half starts after half time.');
      const period: MatchPeriod = s.period === 1 ? 2 : 4;
      return { ok: true, state: startPeriod(s, period, ctx), event: { kind: 'kickoff', period, minute: baseMinute(period, ctx.cfg) } };
    }
    case 'extra_time': {
      if (!ctx.knockout) return fail(409, 'not_knockout', 'Extra time is for knockout matches.');
      if (s.period === 3 && s.phase === 'break') {
        return { ok: true, state: startPeriod(s, 4, ctx), event: { kind: 'kickoff', period: 4, minute: baseMinute(4, ctx.cfg) } };
      }
      if (s.period !== 2) return fail(409, 'wrong_period', 'Extra time follows the second half.');
      return { ok: true, state: startPeriod(s, 3, ctx), event: { kind: 'kickoff', period: 3, minute: baseMinute(3, ctx.cfg) } };
    }
    case 'shootout': {
      if (!ctx.knockout) return fail(409, 'not_knockout', 'A penalty shoot-out is for knockout matches.');
      if (s.period === 5) return fail(409, 'wrong_period', 'The shoot-out is already on.');
      if (s.period !== 2 && s.period !== 4 && !(s.period === 3 && s.phase === 'break')) {
        return fail(409, 'wrong_period', 'The shoot-out comes after the second half or extra time.');
      }
      return { ok: true, state: startPeriod(stopped(s, nowMs), 5, ctx), event: null };
    }
    case 'end': {
      const minute = s.period === 5 ? baseMinute(5, ctx.cfg) : eventMinute(clockOf(s, ctx.cfg), nowMs, ctx.cfg).minute;
      return { ok: true, state: { ...stopped(s, nowMs), phase: null }, event: { kind: 'full_time', period: s.period, minute } };
    }
    case 'reopen': {
      if (s.status !== 'completed') return fail(409, 'not_completed', 'Only a finished match can be reopened.');
      const period: MatchPeriod = s.period ?? 2;
      return {
        ok: true,
        state: { ...s, status: 'live', phase: period === 5 ? 'playing' : 'break', period, running: false, started_at: null },
        event: null,
      };
    }
    default:
      return fail(400, 'unknown_action', `action must be one of ${LIVE_ACTIONS.join(', ')}`);
  }
}

/** Actions that make sense now, for the console's buttons (the server still checks). */
export function availableActions(s: Pick<LiveState, 'status' | 'phase' | 'period' | 'running'>, knockout: boolean): LiveAction[] {
  if (s.status === 'completed') return ['reopen'];
  if (s.status !== 'live') return s.status === 'cancelled' ? [] : ['start'];
  const out: LiveAction[] = [];
  if (s.phase === 'playing' && s.period !== 5) out.push(s.running ? 'pause' : 'resume');
  if (s.phase === 'playing' && (s.period === 1 || s.period === 3)) out.push('half_time');
  if (s.phase === 'break' && (s.period === 1 || s.period === 3)) out.push(s.period === 1 ? 'second_half' : 'extra_time');
  if (knockout && s.period === 2) out.push('extra_time');
  if (knockout && (s.period === 2 || s.period === 4)) out.push('shootout');
  out.push('end');
  return out;
}
