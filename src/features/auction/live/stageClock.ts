import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * How the stage's bid clock relates to the wall clock. Live screens use the wall clock as is
 * (`rate` 1, never frozen). The auction replay plays at 1x / 2x / 4x and pauses: its
 * `timerEndsAt` is in stage time (when the clock runs out at the current speed), and countdowns
 * read `(endsAt - now) * rate` so they show the auction's own seconds, frozen while paused.
 */
export interface StageClock {
  /** Auction seconds per stage second (1 live; the replay speed). */
  rate: number;
  /** Stage time (ms) the bid clock stopped at, or null while it runs. */
  frozenAt: number | null;
}

export const WALL_CLOCK: StageClock = { rate: 1, frozenAt: null };

export const StageClockContext = createContext<StageClock>(WALL_CLOCK);

export function useStageClock(): StageClock {
  return useContext(StageClockContext);
}

/** Auction seconds left (≥ 0) until `endsAt` (stage ms) on this clock. */
export function stageSecondsLeft(endsAt: number, clock: StageClock, now = stageNow()): number {
  const rate = clock.rate > 0 ? clock.rate : 1;
  return Math.max(0, ((endsAt - (clock.frozenAt ?? now)) * rate) / 1000);
}

/*
 * Stage time: the clock everything time-based on the auction stage reads (overlay and ceremony
 * timers, "until" flips, rAF animations, the Hammer scene) instead of Date.now() /
 * performance.now() / window.setTimeout. It is the wall clock minus the time the stage has spent
 * frozen, so on a live screen (never frozen) it is exactly Date.now(). The replay freezes it while
 * paused: stageNow() stands still and stageTimeout() timers hold their remaining time, then carry
 * on from where they stopped on play. One stage per page, so it is module state.
 */

interface StageTimer {
  fn: () => void;
  /** Stage time (ms) it fires at. */
  due: number;
  /** The browser timer while running; null while frozen. */
  handle: ReturnType<typeof setTimeout> | null;
}

let frozenWall: number | null = null;
let frozenPerf = 0;
let offsetWall = 0;
let offsetPerf = 0;
let wantFrozen = false;
let settleHandle: ReturnType<typeof setTimeout> | null = null;
let nextTimerId = 1;
const timers = new Map<number, StageTimer>();
const listeners = new Set<() => void>();

const perfNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Stage time in epoch-like ms: Date.now() minus the time spent frozen. */
export function stageNow(): number {
  return (frozenWall ?? Date.now()) - offsetWall;
}

/** Stage time on the performance.now() scale (monotonic; for rAF animations). */
export function stagePerfNow(): number {
  return (frozenWall != null ? frozenPerf : perfNow()) - offsetPerf;
}

/** True while the stage is frozen (the replay paused). */
export function isStageFrozen(): boolean {
  return frozenWall != null;
}

function arm(id: number, t: StageTimer) {
  t.handle = setTimeout(
    () => {
      timers.delete(id);
      t.fn();
    },
    Math.max(0, t.due - stageNow()),
  );
}

/** window.setTimeout on stage time: holds while the stage is frozen. Clear it with stageClearTimeout. */
export function stageTimeout(fn: () => void, ms = 0): number {
  const id = nextTimerId++;
  const t: StageTimer = { fn, due: stageNow() + Math.max(0, Number.isFinite(ms) ? ms : 0), handle: null };
  timers.set(id, t);
  if (frozenWall == null) arm(id, t);
  return id;
}

export function stageClearTimeout(id: number | null | undefined): void {
  if (id == null) return;
  const t = timers.get(id);
  if (!t) return;
  if (t.handle != null) clearTimeout(t.handle);
  timers.delete(id);
}

function apply(frozen: boolean) {
  if ((frozenWall != null) === frozen) return;
  if (frozen) {
    frozenWall = Date.now();
    frozenPerf = perfNow();
    timers.forEach(t => {
      if (t.handle != null) clearTimeout(t.handle);
      t.handle = null;
    });
  } else {
    offsetWall += Date.now() - (frozenWall as number);
    offsetPerf += perfNow() - frozenPerf;
    frozenWall = null;
    timers.forEach((t, id) => arm(id, t));
  }
  listeners.forEach(l => l());
}

function clearSettle() {
  if (settleHandle != null) clearTimeout(settleHandle);
  settleHandle = null;
}

/** Freeze (true) or run (false) the stage. The replay calls it on pause / play. */
export function setStagePaused(paused: boolean): void {
  wantFrozen = paused;
  clearSettle();
  apply(paused);
}

/**
 * While paused, let the stage run for `ms` and freeze again: after a seek, so the new moment
 * settles (entrance animations, lagged values) instead of holding a half-drawn first frame.
 * No-op while playing.
 */
export function settleStage(ms: number): void {
  if (!wantFrozen) return;
  apply(false);
  clearSettle();
  settleHandle = setTimeout(() => {
    settleHandle = null;
    if (wantFrozen) apply(true);
  }, ms);
}

export function subscribeStageTime(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Back to the plain wall clock (unfrozen, no offset). The replay calls it on unmount; tests too. */
export function resetStageTime(): void {
  setStagePaused(false);
  const shift = offsetWall;
  offsetWall = 0;
  offsetPerf = 0;
  if (!shift) return;
  // Pending timers keep their remaining time on the new scale.
  timers.forEach((t, id) => {
    if (t.handle != null) clearTimeout(t.handle);
    t.due += shift;
    arm(id, t);
  });
}

/** Re-renders when the stage freezes / runs. */
export function useStageFrozen(): boolean {
  return useSyncExternalStore(subscribeStageTime, isStageFrozen, isStageFrozen);
}
