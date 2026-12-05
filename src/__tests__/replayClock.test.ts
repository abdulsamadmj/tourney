/**
 * Auction replay play / pause: the transport arithmetic (src/features/auction/replay/transport.ts)
 * and stage time (src/features/auction/live/stageClock.ts), which the paused replay freezes so
 * overlay / ceremony timers and theme animations hold and carry on from the same instant.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReplayTimeline, gapSkipTarget, replayGaps, type ReplayGap, type ReplayInput } from '@/lib/auction/replay';
import {
  isStageFrozen,
  resetStageTime,
  setStagePaused,
  settleStage,
  stageClearTimeout,
  stageNow,
  stagePerfNow,
  stageSecondsLeft,
  stageTimeout,
  subscribeStageTime,
} from '@/features/auction/live/stageClock';
import {
  pauseAnchor,
  playAnchor,
  positionAt,
  seekAnchor,
  speedAnchor,
  stageFrozenFor,
  tickAnchor,
  type ReplayAnchor,
} from '@/features/auction/replay/transport';
import fixture from './fixtures/replay-spacebar-cup.json';

const DURATION = 600_000;
const GAPS: ReplayGap[] = [
  { from: 30_000, to: 60_000 },
  { from: 200_000, to: 260_000 },
];
const TIMES = [2_000, 10_000, 20_000, 62_000, 70_000, 190_000, 262_000, 590_000];
const paused = (t0: number, w0 = 1_000, speed: ReplayAnchor['speed'] = 1): ReplayAnchor => ({ t0, w0, speed, playing: false });
const tick = (a: ReplayAnchor, now: number, skipGaps = true) => tickAnchor(a, now, { duration: DURATION, times: TIMES, gaps: GAPS, skipGaps });

describe('replay transport', () => {
  it('pause holds the position and play carries on from it, however long the pause', () => {
    const { anchor: a } = playAnchor(paused(5_000), 1_000, DURATION);
    expect(a.playing).toBe(true);
    expect(positionAt(a, 3_500)).toBe(7_500);
    const p = pauseAnchor(a, 3_500, DURATION);
    expect(p).toMatchObject({ t0: 7_500, playing: false });
    // Nothing moves while paused.
    expect(positionAt(p, 3_500)).toBe(7_500);
    expect(positionAt(p, 90_000)).toBe(7_500);
    // Play after a long pause: from 7.5 s, not 7.5 s + the pause.
    const { anchor: r } = playAnchor(p, 90_000, DURATION);
    expect(positionAt(r, 90_000)).toBe(7_500);
    expect(positionAt(r, 91_000)).toBe(8_500);
  });

  it('pause / play are idempotent (a second call in the same event changes nothing)', () => {
    const a = playAnchor(paused(5_000), 1_000, DURATION).anchor;
    expect(playAnchor(a, 2_000, DURATION).anchor).toBe(a);
    const p = pauseAnchor(a, 2_000, DURATION);
    expect(pauseAnchor(p, 9_000, DURATION)).toBe(p);
  });

  it('seek while paused stays paused at the new moment; play goes on from there', () => {
    const s = seekAnchor(paused(5_000), 120_000, 4_000, DURATION);
    expect(s).toMatchObject({ t0: 120_000, playing: false });
    expect(positionAt(s, 50_000)).toBe(120_000);
    const { anchor: r } = playAnchor(s, 50_000, DURATION);
    expect(positionAt(r, 51_000)).toBe(121_000);
  });

  it('seek while playing keeps playing; seek to (or past) the end stops there', () => {
    const a = playAnchor(paused(5_000), 1_000, DURATION).anchor;
    expect(seekAnchor(a, 100_000, 2_000, DURATION)).toMatchObject({ t0: 100_000, playing: true });
    expect(seekAnchor(a, DURATION + 5_000, 2_000, DURATION)).toMatchObject({ t0: DURATION, playing: false });
    expect(seekAnchor(a, -10, 2_000, DURATION)).toMatchObject({ t0: 0, playing: true });
  });

  it('speed change while paused keeps the position and the pause; play runs at the new speed', () => {
    const p = paused(40_000);
    const s = speedAnchor(p, 4, 7_000, DURATION);
    expect(s).toMatchObject({ t0: 40_000, playing: false, speed: 4 });
    expect(positionAt(s, 20_000)).toBe(40_000);
    const { anchor: r } = playAnchor(s, 20_000, DURATION);
    expect(positionAt(r, 21_000)).toBe(44_000);
  });

  it('speed change while playing re-anchors on the current position', () => {
    const a = playAnchor(paused(10_000), 0, DURATION).anchor;
    const s = speedAnchor(a, 2, 1_000, DURATION);
    expect(s).toMatchObject({ t0: 11_000, playing: true, speed: 2 });
    expect(positionAt(s, 2_000)).toBe(13_000);
  });

  it('play at the end restarts from the top (as a seek)', () => {
    const { anchor, restart } = playAnchor(paused(DURATION), 1_000, DURATION);
    expect(restart).toBe(true);
    expect(anchor).toMatchObject({ t0: 0, playing: true });
  });

  it('the stage freezes while paused, but not at the end (the last ceremony plays out)', () => {
    expect(stageFrozenFor(paused(5_000), DURATION)).toBe(true);
    expect(stageFrozenFor(paused(DURATION), DURATION)).toBe(false);
    expect(stageFrozenFor(playAnchor(paused(5_000), 0, DURATION).anchor, DURATION)).toBe(false);
  });

  describe('skip gaps at the pause boundary', () => {
    it('a pause just before a gap holds there; play then jumps the gap', () => {
      const a = playAnchor(paused(28_000), 0, DURATION).anchor;
      const p = pauseAnchor(a, 1_500, DURATION, GAPS);
      expect(p.t0).toBe(29_500);
      expect(tick(playAnchor(p, 50_000, DURATION).anchor, 50_000)).toMatchObject({ kind: 'at', t: 29_500 });
      const r = playAnchor(p, 50_000, DURATION).anchor;
      expect(tick(r, 50_600)).toMatchObject({ kind: 'jump', anchor: { t0: 60_000, playing: true } });
    });

    it('a pause that lands inside a skipped gap holds at its end', () => {
      const a = playAnchor(paused(29_000), 0, DURATION).anchor;
      // 1.2 s later the playhead is at 30.2 s: inside the gap, the jump not fired yet.
      expect(pauseAnchor(a, 1_200, DURATION, GAPS)).toMatchObject({ t0: 60_000, playing: false });
      // Skip gaps off: it holds where it is.
      expect(pauseAnchor(a, 1_200, DURATION, null)).toMatchObject({ t0: 30_200, playing: false });
    });

    it('exactly on the boundary: `from` is in the gap, `to` is not', () => {
      expect(gapSkipTarget(GAPS, 30_000)).toBe(60_000);
      expect(gapSkipTarget(GAPS, 29_999)).toBeNull();
      expect(gapSkipTarget(GAPS, 60_000)).toBeNull();
      const a = playAnchor(paused(29_000), 0, DURATION).anchor;
      expect(pauseAnchor(a, 1_000, DURATION, GAPS).t0).toBe(60_000);
    });

    it('paused (scrubbed) inside a gap: play jumps to its end at once, and only with skip gaps on', () => {
      const s = seekAnchor(paused(5_000), 45_000, 0, DURATION);
      const r = playAnchor(s, 10_000, DURATION).anchor;
      expect(tick(r, 10_000)).toMatchObject({ kind: 'jump', anchor: { t0: 60_000 } });
      expect(tick(r, 10_000, false)).toMatchObject({ kind: 'at', t: 45_000 });
    });

    it('the tick wakes at the next event, the next gap, or the end', () => {
      const r = playAnchor(paused(19_000), 0, DURATION).anchor;
      expect(tick(r, 0)).toMatchObject({ kind: 'at', wait: 250 });
      expect(tick(r, 900)).toMatchObject({ kind: 'at', wait: 102 }); // event at 20 s
      const g = playAnchor(paused(29_950), 0, DURATION).anchor;
      expect(tick(g, 0)).toMatchObject({ kind: 'at', wait: 52 }); // gap at 30 s
      const e = playAnchor(paused(DURATION - 100), 0, DURATION).anchor;
      expect(tick(e, 200)).toMatchObject({ kind: 'end', anchor: { t0: DURATION, playing: false } });
    });

    it('real gaps (SpaceBar Cup): pausing anywhere inside one holds at its end', () => {
      const tl = buildReplayTimeline(fixture as unknown as ReplayInput);
      const gaps = replayGaps(tl);
      expect(gaps.length).toBeGreaterThan(3);
      for (const g of gaps.slice(0, 5)) {
        const a = playAnchor(paused(g.from - 1_000), 0, tl.duration).anchor;
        expect(pauseAnchor(a, 999, tl.duration, gaps).t0).toBe(g.from - 1);
        expect(pauseAnchor(a, 1_000, tl.duration, gaps).t0).toBe(g.to);
        expect(pauseAnchor(a, 1_000 + (g.to - g.from) / 2, tl.duration, gaps).t0).toBe(g.to);
      }
    });
  });
});

describe('stage time', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    resetStageTime();
  });
  afterEach(() => {
    resetStageTime();
    vi.useRealTimers();
  });

  it('is the wall clock while running (live screens never freeze)', () => {
    expect(stageNow()).toBe(Date.now());
    vi.advanceTimersByTime(500);
    expect(stageNow()).toBe(Date.now());
    expect(isStageFrozen()).toBe(false);
  });

  it('stands still while frozen and carries on from the same instant', () => {
    vi.advanceTimersByTime(1_000);
    setStagePaused(true);
    const at = stageNow();
    const perf = stagePerfNow();
    vi.advanceTimersByTime(7_000);
    expect(stageNow()).toBe(at);
    expect(stagePerfNow()).toBe(perf);
    setStagePaused(false);
    expect(stageNow()).toBe(at);
    vi.advanceTimersByTime(250);
    expect(stageNow()).toBe(at + 250);
    expect(stagePerfNow()).toBeCloseTo(perf + 250, 5);
  });

  it('stageTimeout holds its remaining time while frozen (a paused ceremony is not dismissed)', () => {
    const done = vi.fn();
    stageTimeout(done, 1_000);
    vi.advanceTimersByTime(600);
    setStagePaused(true);
    vi.advanceTimersByTime(20_000);
    expect(done).not.toHaveBeenCalled();
    setStagePaused(false);
    vi.advanceTimersByTime(399);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('a timer set while frozen starts counting on resume; cleared timers never fire', () => {
    setStagePaused(true);
    const a = vi.fn();
    const b = vi.fn();
    stageTimeout(a, 300);
    const id = stageTimeout(b, 100);
    vi.advanceTimersByTime(5_000);
    expect(a).not.toHaveBeenCalled();
    stageClearTimeout(id);
    setStagePaused(false);
    vi.advanceTimersByTime(300);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('pause / resume many times: a timer fires after exactly its stage time', () => {
    const done = vi.fn();
    stageTimeout(done, 1_000);
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(100);
      setStagePaused(true);
      vi.advanceTimersByTime(3_000);
      setStagePaused(false);
    }
    vi.advanceTimersByTime(99);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('settleStage runs the paused stage briefly (a seek while paused), then freezes it again', () => {
    setStagePaused(true);
    const at = stageNow();
    const landed = vi.fn();
    stageTimeout(landed, 300);
    settleStage(1_200);
    expect(isStageFrozen()).toBe(false);
    vi.advanceTimersByTime(300);
    expect(landed).toHaveBeenCalled();
    vi.advanceTimersByTime(900);
    expect(isStageFrozen()).toBe(true);
    const held = stageNow();
    expect(held).toBe(at + 1_200);
    vi.advanceTimersByTime(5_000);
    expect(stageNow()).toBe(held);
  });

  it('settleStage does nothing while playing; play during a settle cancels the re-freeze', () => {
    settleStage(1_000);
    expect(isStageFrozen()).toBe(false);
    setStagePaused(true);
    settleStage(1_000);
    setStagePaused(false);
    vi.advanceTimersByTime(2_000);
    expect(isStageFrozen()).toBe(false);
  });

  it('notifies listeners on freeze / run, once per change', () => {
    const seen: boolean[] = [];
    const un = subscribeStageTime(() => seen.push(isStageFrozen()));
    setStagePaused(true);
    setStagePaused(true);
    setStagePaused(false);
    un();
    setStagePaused(true);
    expect(seen).toEqual([true, false]);
  });

  it('the bid clock reads stage seconds: frozen while paused, at the replay speed while playing', () => {
    const endsAt = stageNow() + 5_000; // 10 auction seconds at 2x
    const clock = { rate: 2, frozenAt: null };
    expect(stageSecondsLeft(endsAt, clock)).toBeCloseTo(10);
    vi.advanceTimersByTime(1_000);
    expect(stageSecondsLeft(endsAt, clock)).toBeCloseTo(8);
    setStagePaused(true);
    vi.advanceTimersByTime(30_000);
    expect(stageSecondsLeft(endsAt, clock)).toBeCloseTo(8);
    setStagePaused(false);
    vi.advanceTimersByTime(500);
    expect(stageSecondsLeft(endsAt, clock)).toBeCloseTo(7);
  });

  it('resetStageTime returns to the wall clock and keeps pending timers on schedule', () => {
    setStagePaused(true);
    vi.advanceTimersByTime(4_000);
    setStagePaused(false);
    expect(stageNow()).toBe(Date.now() - 4_000);
    const done = vi.fn();
    stageTimeout(done, 500);
    resetStageTime();
    expect(stageNow()).toBe(Date.now());
    vi.advanceTimersByTime(499);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalled();
  });
});
