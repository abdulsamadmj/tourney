/**
 * The match clock as people read it, from the referee's MatchClock (src/lib/matchday/contract.ts).
 * Pure, unit tested. TODO(merge): when the referee work lands `src/lib/matchday/clock.ts`, prefer its
 * helpers if they compute the same thing (this file only reads the contract).
 *
 * Minutes run on across periods: the second half starts at `period_minutes` (45' for 90-minute
 * matches), extra time after both halves; a period running past its length shows added time
 * ("45+2'"). The shoot-out (period 5) has no clock.
 */
import type { MatchClock, MatchPeriod } from '@/lib/matchday/contract';

export interface ClockReading {
  /** Milliseconds played in the current period (live, while running). */
  periodMs: number;
  /** Minutes on the match clock at the start of this period (0, 45, 90, 105). */
  baseMinutes: number;
  /** Whole match minute people say ("37'"), 1-based like football; null with no clock. */
  minute: number | null;
  /** Minutes of added time (beyond the period's length), 0 when inside it. */
  added: number;
  /** "37:12" (cumulative mm:ss, stops at the period's end), null with no clock. */
  mmss: string | null;
  /** "+2:13" added time, null when inside the period. */
  addedMmss: string | null;
  /** "37'" or "45+2'". */
  label: string | null;
  running: boolean;
}

const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

/** Minutes on the clock when `period` starts (`halfMinutes`: a half's length; extra time follows both halves). */
export function periodBaseMinutes(period: MatchPeriod | null, periodMinutes: number, halfMinutes = periodMinutes): number {
  switch (period) {
    case 2:
      return halfMinutes;
    case 3:
      return halfMinutes * 2;
    case 4:
      return halfMinutes * 2 + periodMinutes;
    default:
      return 0;
  }
}

/** Milliseconds played in the current period at `now`. */
export function periodElapsedMs(clock: MatchClock, now = Date.now()): number {
  const started = clock.running && clock.started_at ? Date.parse(clock.started_at) : NaN;
  const run = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  return Math.max(0, (clock.elapsed_ms || 0) + run);
}

/**
 * Read the clock. `halfMinutes`: length of a half when the clock is in extra time (its
 * `period_minutes` is then the extra-time period's length); defaults to `period_minutes`.
 */
export function readClock(clock: MatchClock | null | undefined, now = Date.now(), halfMinutes?: number): ClockReading {
  if (!clock || clock.period == null || clock.period === 5 || !(clock.period_minutes > 0)) {
    return { periodMs: 0, baseMinutes: 0, minute: null, added: 0, mmss: null, addedMmss: null, label: null, running: !!clock?.running };
  }
  const len = clock.period_minutes;
  const base = periodBaseMinutes(clock.period, len, halfMinutes ?? len);
  const ms = periodElapsedMs(clock, now);
  const lenMs = len * 60_000;
  const inside = Math.min(ms, lenMs);
  const over = Math.max(0, ms - lenMs);
  const totalSec = base * 60 + Math.floor(inside / 1000);
  const mmss = `${pad(totalSec / 60)}:${pad(totalSec % 60)}`;
  const added = over > 0 ? Math.floor(over / 60_000) + 1 : 0;
  const overSec = Math.floor(over / 1000);
  const minute = over > 0 ? base + len : base + Math.min(len, Math.floor(inside / 60_000) + 1);
  return {
    periodMs: ms,
    baseMinutes: base,
    minute,
    added,
    mmss,
    addedMmss: over > 0 ? `+${Math.floor(overSec / 60)}:${pad(overSec % 60)}` : null,
    label: over > 0 ? `${base + len}+${added}'` : `${minute}'`,
    running: clock.running,
  };
}

/** "1st half", "2nd half", "Extra time 1", "Extra time 2", "Penalties". */
export function periodName(period: MatchPeriod | null | undefined): string | null {
  switch (period) {
    case 1:
      return '1st half';
    case 2:
      return '2nd half';
    case 3:
      return 'Extra time 1';
    case 4:
      return 'Extra time 2';
    case 5:
      return 'Penalties';
    default:
      return null;
  }
}

/** An event's minute as shown on the timeline ("23'", "45+1'" when `data.added` is set). */
export function eventMinuteLabel(minute: number, data?: Record<string, unknown> | null): string {
  const added = typeof data?.added === 'number' && data.added > 0 ? Math.round(data.added) : 0;
  return added ? `${minute}+${added}'` : `${minute}'`;
}
