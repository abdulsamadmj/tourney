import { createContext, useContext } from 'react';

/**
 * How the stage's bid clock relates to the wall clock. Live screens use the wall clock as is
 * (`rate` 1, never frozen). The auction replay plays at 1x / 2x / 4x and pauses: its
 * `timerEndsAt` is in wall time (when the clock runs out at the current speed), and countdowns
 * read `(endsAt - now) * rate` so they show the auction's own seconds, frozen while paused.
 */
export interface StageClock {
  /** Auction seconds per wall second (1 live; the replay speed). */
  rate: number;
  /** Wall time (ms) the clock stopped at, or null while it runs. */
  frozenAt: number | null;
}

export const WALL_CLOCK: StageClock = { rate: 1, frozenAt: null };

export const StageClockContext = createContext<StageClock>(WALL_CLOCK);

export function useStageClock(): StageClock {
  return useContext(StageClockContext);
}

/** Auction seconds left (≥ 0) until `endsAt` (wall ms) on this clock. */
export function stageSecondsLeft(endsAt: number, clock: StageClock, now = Date.now()): number {
  const rate = clock.rate > 0 ? clock.rate : 1;
  return Math.max(0, ((endsAt - (clock.frozenAt ?? now)) * rate) / 1000);
}
