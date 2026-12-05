import { useCallback, useMemo, useRef } from 'react';
import { advanceReplayState, replayStateAt, type ReplayState, type ReplayTimeline } from '@/lib/auction/replay';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import { diffSnapshots, type LiveSnapshot } from '../live/diff';
import { deriveLiveState, withClockWindow } from '../live/useLiveAuction';
import { stageNow } from '../live/stageClock';
import type { AuctionEvent, LiveAuctionState } from '../live/types';
import { clockEndT, indexReplay, replaySnapshot } from './snapshot';
import type { ReplayClock } from './useReplayClock';

const MAX_EVENTS = 50;

/**
 * A simulated LiveAuctionState for the replay at the clock's playhead. The timeline state at t is
 * turned into the same snapshot useLiveAuction loads, and successive snapshots go through the same
 * diffSnapshots -> events path, so nominations, bid flashes, ceremonies, SFX and the bid clock
 * behave as they did live. A seek rebuilds the state at t and starts a fresh diff (like a first
 * load: no events, nothing replayed); `refresh` changes identity on each seek so per-page trackers
 * (intensity) reseed.
 */
export function useReplayAuction(tl: ReplayTimeline, clock: ReplayClock, tournament: Tournament, settings: TournamentSettings): LiveAuctionState {
  const ix = useMemo(() => indexReplay(tl, tournament, settings), [tl, tournament, settings]);

  // Timeline state: incremental while playing forward, rebuilt on a seek (or going backwards).
  const stateRef = useRef<{ ix: typeof ix; seek: number; state: ReplayState } | null>(null);
  const state = useMemo(() => {
    const prev = stateRef.current;
    const next =
      prev && prev.ix === ix && prev.seek === clock.seekSeq && clock.t >= prev.state.t
        ? advanceReplayState(tl, prev.state, clock.t)
        : replayStateAt(tl, clock.t);
    stateRef.current = { ix, seek: clock.seekSeq, state: next };
    return next;
  }, [ix, tl, clock.t, clock.seekSeq]);

  // The snapshot only changes when something happened (or the clock re-anchors), not every tick.
  const { toWall } = clock;
  const snapshot = useMemo(() => replaySnapshot(ix, state, toWall), [ix, state.applied, toWall]); // eslint-disable-line react-hooks/exhaustive-deps

  // Events: the live diff between consecutive snapshots.
  const diffRef = useRef<{ seek: number; prev: LiveSnapshot | null; seen: Set<string>; seq: number; events: AuctionEvent[] }>({
    seek: -1,
    prev: null,
    seen: new Set(),
    seq: 0,
    events: [],
  });
  const events = useMemo(() => {
    const d = diffRef.current;
    if (d.seek !== clock.seekSeq) {
      d.seek = clock.seekSeq;
      d.prev = null;
      d.seen = new Set();
      d.events = [];
    }
    const drafts = diffSnapshots(d.prev, snapshot, d.seen);
    d.prev = snapshot;
    if (!drafts.length) return d.events;
    // Stage time (../live/stageClock), like the bids' wall-mapped times and the stage's own clock.
    const now = stageNow();
    const stamped = drafts.map(draft => {
      const seq = ++d.seq;
      // A bid's own (wall-mapped) time, so bursts read the real spacing of the bids.
      const at = draft.type === 'bid' ? Date.parse(draft.bid.created_at) || now : now;
      return { ...draft, id: `${draft.type}-${now}-${seq}`, seq, at } as AuctionEvent;
    });
    d.events = [...d.events, ...stamped].slice(-MAX_EVENTS);
    return d.events;
  }, [snapshot, clock.seekSeq]);

  const auction = useMemo(() => withClockWindow(snapshot.auction), [snapshot]);
  const derived = useMemo(() => deriveLiveState(snapshot, auction), [snapshot, auction]);
  const refresh = useCallback(async () => {}, [clock.seekSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  const endT = clockEndT(ix, state);
  const timerEndsAt = endT != null ? toWall(endT) : null;
  const timeLeft = endT != null ? Math.max(0, (endT - clock.t) / 1000) : null;
  const windowSecs = auction?.timer_seconds ?? 0;
  const timerFraction = timeLeft != null && windowSecs > 0 ? Math.min(1, timeLeft / windowSecs) : null;

  return useMemo<LiveAuctionState>(
    () => ({
      loading: false,
      error: null,
      tournament,
      settings: snapshot.settings,
      auction,
      openingSeconds: tl.settings.timer_seconds,
      ...derived,
      events,
      lastEvent: events.length ? events[events.length - 1] : null,
      timeLeft,
      timerFraction,
      timerEndsAt,
      refresh,
    }),
    [tournament, snapshot, auction, tl, derived, events, timeLeft, timerFraction, timerEndsAt, refresh],
  );
}
