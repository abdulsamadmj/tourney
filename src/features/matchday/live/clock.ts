/**
 * The match clock as the live match screens show it, from the referee's MatchClock
 * (src/lib/matchday/contract.ts). The minute, the stoppage and the elapsed time come from the
 * referee engine's readClock() (src/lib/matchday/clock.ts), so the big screen, the phones and the
 * referee console always agree; this file only adds the TV presentation (mm:ss stopping at the
 * period's end with the added time beside it). Pure, unit tested.
 *
 * Minutes run on across periods: the second half starts at one half's length, extra time after
 * both halves (the clock's `base_minute`); a period running past its length shows added time
 * ("45+2'"). The shoot-out (period 5) has no clock.
 */
import type { MatchClock, MatchPeriod } from '@/lib/matchday/contract';
import { elapsedMs, readClock as engineClock } from '@/lib/matchday/clock';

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
  /** "37'" or "45+2'" (the referee console's minute). */
  label: string | null;
  running: boolean;
}

const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

/**
 * Minutes on the clock when `period` starts, for a clock without `base_minute` (`halfMinutes`: a
 * half's length; extra time follows both halves).
 */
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

/**
 * Read the clock. The clock's `base_minute` (the referee engine sets it) wins; without it
 * `halfMinutes` (length of a half when the clock is in extra time) defaults to `period_minutes`.
 */
export function readClock(clock: MatchClock | null | undefined, now = Date.now(), halfMinutes?: number): ClockReading {
  if (!clock || clock.period == null || clock.period === 5 || !(clock.period_minutes > 0)) {
    return { periodMs: 0, baseMinutes: 0, minute: null, added: 0, mmss: null, addedMmss: null, label: null, running: !!clock?.running };
  }
  const len = clock.period_minutes;
  const base = typeof clock.base_minute === 'number' ? clock.base_minute : periodBaseMinutes(clock.period, len, halfMinutes ?? len);
  const r = engineClock({ ...clock, base_minute: base }, now);
  const ms = elapsedMs(clock, now);
  const lenMs = len * 60_000;
  const inside = Math.min(ms, lenMs);
  const overSec = Math.floor(Math.max(0, ms - lenMs) / 1000);
  const totalSec = base * 60 + Math.floor(inside / 1000);
  return {
    periodMs: ms,
    baseMinutes: base,
    minute: r.minute,
    added: r.stoppage,
    mmss: `${pad(totalSec / 60)}:${pad(totalSec % 60)}`,
    addedMmss: r.stoppage > 0 ? `+${Math.floor(overSec / 60)}:${pad(overSec % 60)}` : null,
    label: r.minuteText,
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

/**
 * An event's minute as shown on the timeline: "23'", or "45+1'" when the referee engine stamped
 * stoppage time (`data.stoppage`, like the referee console; `data.added` is read too). The
 * shoot-out (period 5) has no clock: "Pens".
 */
export function eventMinuteLabel(minute: number, data?: Record<string, unknown> | null, period?: number | null): string {
  if (period === 5) return 'Pens';
  const raw = typeof data?.stoppage === 'number' ? data.stoppage : data?.added;
  const added = typeof raw === 'number' && raw > 0 ? Math.round(raw) : 0;
  return added ? `${minute}+${added}'` : `${minute}'`;
}
