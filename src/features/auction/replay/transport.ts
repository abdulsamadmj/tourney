/**
 * The replay transport as pure functions over an anchor (useReplayClock holds the state and the
 * timers; this is the arithmetic, unit-tested in src/__tests__/replayClock.test.ts). `now` is stage
 * time (stageNow(), ../live/stageClock), which stands still while the stage is frozen.
 */
import { gapSkipTarget, type ReplayGap } from '@/lib/auction/replay';

export const REPLAY_SPEEDS = [1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/**
 * Where the playhead is, as an anchor: at stage time `w0` it was at timeline time `t0`, moving at
 * `speed` (when playing). Every play / pause / speed change / seek / gap jump makes a new anchor.
 * `playing` is the one source of truth for play / pause: the button icon, the stage freeze and
 * the bid clock all follow it.
 */
export interface ReplayAnchor {
  t0: number;
  w0: number;
  speed: ReplaySpeed;
  playing: boolean;
}

export function clampT(t: number, duration: number): number {
  return Math.min(duration, Math.max(0, Number.isFinite(t) ? t : 0));
}

/** Playhead (timeline ms) at stage time `now`. */
export function positionAt(a: ReplayAnchor, now: number): number {
  return a.playing ? a.t0 + (now - a.w0) * a.speed : a.t0;
}

/** Play from where it is; from the top when it sits at the end (`restart`: the caller treats it as a seek). */
export function playAnchor(a: ReplayAnchor, now: number, duration: number): { anchor: ReplayAnchor; restart: boolean } {
  if (a.playing) return { anchor: a, restart: false };
  if (a.t0 >= duration) return { anchor: { t0: 0, w0: now, speed: a.speed, playing: true }, restart: true };
  return { anchor: { ...a, w0: now, playing: true }, restart: false };
}

/**
 * Pause on the current position. With skip gaps on, a pause that lands inside a skipped gap (the
 * jump had not fired yet) holds at the gap's end, where play would carry on anyway.
 */
export function pauseAnchor(a: ReplayAnchor, now: number, duration: number, skipGaps: readonly ReplayGap[] | null = null): ReplayAnchor {
  if (!a.playing) return a;
  let t0 = clampT(positionAt(a, now), duration);
  if (skipGaps) t0 = gapSkipTarget(skipGaps, t0) ?? t0;
  return { t0, w0: now, speed: a.speed, playing: false };
}

/** Jump to `to`; keeps playing / paused (paused at the end). */
export function seekAnchor(a: ReplayAnchor, to: number, now: number, duration: number): ReplayAnchor {
  const t0 = clampT(to, duration);
  return { t0, w0: now, speed: a.speed, playing: a.playing && t0 < duration };
}

/** Change speed on the current position; paused stays paused (and where it is). */
export function speedAnchor(a: ReplayAnchor, speed: ReplaySpeed, now: number, duration: number): ReplayAnchor {
  if (a.speed === speed) return a;
  return { t0: clampT(positionAt(a, now), duration), w0: now, speed, playing: a.playing };
}

/** The stage freezes while paused, except at the end (the last ceremony plays out). */
export function stageFrozenFor(a: ReplayAnchor, duration: number): boolean {
  return !a.playing && a.t0 < duration;
}

export type TickResult =
  /** Reached the end: stopped there. */
  | { kind: 'end'; anchor: ReplayAnchor }
  /** Inside a skipped gap: jumped to its end, still playing. */
  | { kind: 'jump'; anchor: ReplayAnchor }
  /** Playing at `t`; check again in `wait` ms (at the next event / gap / the end, at most 250). */
  | { kind: 'at'; t: number; wait: number };

const TICK_MS = 250;

/** Index of the first event after t (binary search). */
function nextEventIndex(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** One step of the playing transport at stage time `now` (`a` must be playing). */
export function tickAnchor(
  a: ReplayAnchor,
  now: number,
  o: { duration: number; times: readonly number[]; gaps: readonly ReplayGap[]; skipGaps: boolean },
): TickResult {
  const cur = positionAt(a, now);
  if (cur >= o.duration) return { kind: 'end', anchor: { t0: o.duration, w0: now, speed: a.speed, playing: false } };
  if (o.skipGaps) {
    const to = gapSkipTarget(o.gaps, cur);
    if (to != null) return { kind: 'jump', anchor: { t0: to, w0: now, speed: a.speed, playing: true } };
  }
  let wait = TICK_MS;
  const i = nextEventIndex(o.times, cur);
  if (i < o.times.length) wait = Math.min(wait, (o.times[i] - cur) / a.speed + 2);
  if (o.skipGaps) {
    const g = o.gaps.find(x => x.from > cur);
    if (g) wait = Math.min(wait, (g.from - cur) / a.speed + 2);
  }
  wait = Math.min(wait, (o.duration - cur) / a.speed + 2);
  return { kind: 'at', t: cur, wait: Math.max(8, wait) };
}
