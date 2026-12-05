import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { replayGaps, type ReplayTimeline } from '@/lib/auction/replay';
import { setStagePaused, settleStage, stageNow, type StageClock } from '../live/stageClock';
import {
  clampT,
  pauseAnchor,
  playAnchor,
  positionAt,
  seekAnchor,
  speedAnchor,
  stageFrozenFor,
  tickAnchor,
  type ReplayAnchor,
  type ReplaySpeed,
} from './transport';

export { REPLAY_SPEEDS, type ReplayAnchor, type ReplaySpeed } from './transport';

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
  /** Stage time (epoch-like ms, stageNow()) for a timeline time, at the current anchor. */
  toWall: (t: number) => number;
}

/** After a seek while paused, the stage runs this long to draw the new moment, then freezes again. */
export const SETTLE_MS = 1200;

/**
 * The replay's transport: a playhead over the timeline with play / pause, speed, seek and gap
 * skipping (the arithmetic is ./transport). It runs on stage time (../live/stageClock) and freezes
 * the stage while paused, so overlays, ceremonies, theme timers and animations hold and carry on
 * from the same frame on play. Reaching the end stops the playhead but leaves the stage running.
 */
export function useReplayClock(tl: ReplayTimeline, initialT = 0, opts: { skipGaps?: boolean } = {}): ReplayClock {
  const [anchor, setAnchor] = useState<ReplayAnchor>(() => ({ t0: clampT(initialT, tl.duration), w0: stageNow(), speed: 1, playing: false }));
  const [t, setT] = useState(() => clampT(initialT, tl.duration));
  const [seekSeq, setSeekSeq] = useState(0);
  const [skipGaps, setSkipGaps] = useState(opts.skipGaps ?? true);
  const gaps = useMemo(() => replayGaps(tl), [tl]);
  const times = useMemo(() => tl.events.map(e => e.t), [tl]);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const skipGapsRef = useRef(skipGaps);
  skipGapsRef.current = skipGaps;

  // The actions update anchorRef at once (not on the next render), so two calls in one event
  // (a key and a click, a double tap) see each other: toggle() twice is play then pause.
  const commit = useCallback((a: ReplayAnchor) => {
    anchorRef.current = a;
    setAnchor(a);
  }, []);

  // The stage freezes exactly while the playhead is paused (not at the end: the stage finishes).
  const frozen = stageFrozenFor(anchor, tl.duration);
  useLayoutEffect(() => {
    setStagePaused(frozen);
  }, [frozen]);
  useLayoutEffect(() => () => setStagePaused(false), []);

  useEffect(() => {
    if (!anchor.playing) {
      setT(anchor.t0);
      return;
    }
    let timer = 0;
    const tick = () => {
      const r = tickAnchor(anchor, stageNow(), { duration: tl.duration, times, gaps, skipGaps });
      if (r.kind !== 'at') return commit(r.anchor);
      setT(r.t);
      timer = window.setTimeout(tick, r.wait);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [anchor, skipGaps, gaps, times, tl.duration, commit]);

  const play = useCallback(() => {
    if (anchorRef.current.playing) return;
    // Run the stage first, so the new anchor is taken on the running clock.
    setStagePaused(false);
    const { anchor: next, restart } = playAnchor(anchorRef.current, stageNow(), tl.duration);
    // From the top again: a seek, so the final state is not diffed against the first.
    if (restart) setSeekSeq(n => n + 1);
    commit(next);
  }, [tl.duration, commit]);
  const pause = useCallback(() => {
    const a = anchorRef.current;
    if (!a.playing) return;
    // Freeze the stage first: the playhead and every stage timer stop on the same instant.
    if (positionAt(a, stageNow()) < tl.duration) setStagePaused(true);
    commit(pauseAnchor(a, stageNow(), tl.duration, skipGapsRef.current ? gaps : null));
  }, [tl.duration, commit, gaps]);
  const toggle = useCallback(() => (anchorRef.current.playing ? pause() : play()), [play, pause]);
  const seek = useCallback(
    (to: number) => {
      const next = seekAnchor(anchorRef.current, to, stageNow(), tl.duration);
      setSeekSeq(n => n + 1);
      commit(next);
      setT(next.t0);
      // Paused: draw the new moment, then hold it.
      if (!next.playing) settleStage(SETTLE_MS);
    },
    [tl.duration, commit],
  );
  const setSpeed = useCallback((speed: ReplaySpeed) => commit(speedAnchor(anchorRef.current, speed, stageNow(), tl.duration)), [tl.duration, commit]);
  const toWall = useCallback((x: number) => anchor.w0 + (x - anchor.t0) / anchor.speed, [anchor]);
  const stageClock = useMemo<StageClock>(() => ({ rate: anchor.speed, frozenAt: anchor.playing ? null : anchor.w0 }), [anchor]);

  return { t, anchor, playing: anchor.playing, speed: anchor.speed, skipGaps, seekSeq, stageClock, play, pause, toggle, seek, setSpeed, setSkipGaps, toWall };
}
