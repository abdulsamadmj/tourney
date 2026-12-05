import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gapSkipTarget, replayGaps, type ReplayTimeline } from '@/lib/auction/replay';
import type { StageClock } from '../live/stageClock';

export const REPLAY_SPEEDS = [1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/**
 * Where the playhead is, as an anchor: at wall time `w0` it was at timeline time `t0`, moving at
 * `speed` (when playing). Every play / pause / speed change / seek / gap jump makes a new anchor.
 */
export interface ReplayAnchor {
  t0: number;
  w0: number;
  speed: ReplaySpeed;
  playing: boolean;
}

export interface ReplayClock {
  /** Playhead (timeline ms), refreshed at least every 250 ms and exactly at each event while playing. */
  t: number;
  anchor: ReplayAnchor;
  playing: boolean;
  speed: ReplaySpeed;
  /** "Skip the gaps": jump over dead time between lots. */
  skipGaps: boolean;
  /** Bumped by every seek (the state is rebuilt, nothing in between is replayed). */
  seekSeq: number;
  /** The clock the stage's countdowns follow (StageClockContext). */
  stageClock: StageClock;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (t: number) => void;
  setSpeed: (s: ReplaySpeed) => void;
  setSkipGaps: (on: boolean) => void;
  /** Wall time (epoch ms) for a timeline time, at the current anchor. */
  toWall: (t: number) => number;
}

const tickMs = 250;

/** Index of the first event after t (binary search). */
function nextEventIndex(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The replay's transport: a playhead over the timeline with play / pause, speed, seek and gap skipping. */
export function useReplayClock(tl: ReplayTimeline, initialT = 0, opts: { skipGaps?: boolean } = {}): ReplayClock {
  const [anchor, setAnchor] = useState<ReplayAnchor>(() => ({ t0: clamp(initialT, tl.duration), w0: Date.now(), speed: 1, playing: false }));
  const [t, setT] = useState(() => clamp(initialT, tl.duration));
  const [seekSeq, setSeekSeq] = useState(0);
  const [skipGaps, setSkipGaps] = useState(opts.skipGaps ?? true);
  const gaps = useMemo(() => replayGaps(tl), [tl]);
  const times = useMemo(() => tl.events.map(e => e.t), [tl]);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;

  const nowT = useCallback((a: ReplayAnchor = anchorRef.current) => (a.playing ? a.t0 + (Date.now() - a.w0) * a.speed : a.t0), []);

  useEffect(() => {
    if (!anchor.playing) {
      setT(anchor.t0);
      return;
    }
    let timer = 0;
    const tick = () => {
      const cur = nowT(anchor);
      if (cur >= tl.duration) {
        setAnchor({ t0: tl.duration, w0: Date.now(), speed: anchor.speed, playing: false });
        return;
      }
      if (skipGaps) {
        const to = gapSkipTarget(gaps, cur);
        if (to != null) {
          setAnchor({ t0: to, w0: Date.now(), speed: anchor.speed, playing: true });
          return;
        }
      }
      setT(cur);
      let wait = tickMs;
      const i = nextEventIndex(times, cur);
      if (i < times.length) wait = Math.min(wait, (times[i] - cur) / anchor.speed + 2);
      if (skipGaps) {
        const g = gaps.find(x => x.from > cur);
        if (g) wait = Math.min(wait, (g.from - cur) / anchor.speed + 2);
      }
      wait = Math.min(wait, (tl.duration - cur) / anchor.speed + 2);
      timer = window.setTimeout(tick, Math.max(8, wait));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [anchor, skipGaps, gaps, times, tl.duration, nowT]);

  const play = useCallback(() => {
    const a = anchorRef.current;
    if (a.playing) return;
    if (a.t0 >= tl.duration) {
      // From the top again: a seek, so the final state is not diffed against the first.
      setSeekSeq(n => n + 1);
      setAnchor({ t0: 0, w0: Date.now(), speed: a.speed, playing: true });
      return;
    }
    setAnchor({ ...a, w0: Date.now(), playing: true });
  }, [tl.duration]);
  const pause = useCallback(() => {
    setAnchor(a => (a.playing ? { t0: clamp(nowT(a), tl.duration), w0: Date.now(), speed: a.speed, playing: false } : a));
  }, [nowT, tl.duration]);
  const toggle = useCallback(() => (anchorRef.current.playing ? pause() : play()), [play, pause]);
  const seek = useCallback(
    (to: number) => {
      const target = clamp(to, tl.duration);
      setSeekSeq(n => n + 1);
      setAnchor(a => ({ t0: target, w0: Date.now(), speed: a.speed, playing: a.playing && target < tl.duration }));
      setT(target);
    },
    [tl.duration],
  );
  const setSpeed = useCallback(
    (speed: ReplaySpeed) => setAnchor(a => (a.speed === speed ? a : { t0: clamp(nowT(a), tl.duration), w0: Date.now(), speed, playing: a.playing })),
    [nowT, tl.duration],
  );
  const toWall = useCallback((x: number) => anchor.w0 + (x - anchor.t0) / anchor.speed, [anchor]);
  const stageClock = useMemo<StageClock>(() => ({ rate: anchor.speed, frozenAt: anchor.playing ? null : anchor.w0 }), [anchor]);

  return { t, anchor, playing: anchor.playing, speed: anchor.speed, skipGaps, seekSeq, stageClock, play, pause, toggle, seek, setSpeed, setSkipGaps, toWall };
}

function clamp(t: number, max: number): number {
  return Math.min(max, Math.max(0, Number.isFinite(t) ? t : 0));
}
