import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { AuctionEvent, OverlayEvent } from './types';
import { stageClearTimeout, stageNow, stageTimeout } from './stageClock';

/** Overlay timing rules (spec 0.3). */
export const OVERLAY_RULES = {
  /** Bids inside this window count towards a burst. */
  burstWindowMs: 2000,
  /** Burst mode starts at this many bids inside the window. */
  burstThreshold: 3,
  /** A queued overlay (nominate / back-to-back ceremony) waits at most this long for the current ceremony. */
  maxQueueWaitMs: 6000,
  /** Safety auto-dismiss if an overlay never calls onDone. */
  safetyMs: { bid: 4000, nominated: 8000, sold: 15000, unsold: 10000 } as Record<OverlayEvent['type'], number>,
  /** Keep at most this many overlays waiting. */
  maxQueued: 3,
};

export interface ActiveOverlay {
  event: OverlayEvent;
  /** Bids within the burst window including this one (bid overlays only; 1 otherwise). */
  burst: number;
}

interface Queued extends ActiveOverlay {
  enqueuedAt: number;
}

interface QueueState {
  active: ActiveOverlay | null;
  queue: Queued[];
}

type Action =
  | { type: 'push'; item: ActiveOverlay; now: number; hasIntro: boolean }
  | { type: 'done'; id: string }
  | { type: 'reset' };

const isCeremony = (e: OverlayEvent | undefined | null) => e?.type === 'sold' || e?.type === 'unsold';

function reducer(state: QueueState, action: Action): QueueState {
  if (action.type === 'reset') return state.active || state.queue.length ? { active: null, queue: [] } : state;
  if (action.type === 'done') {
    if (!state.active || state.active.event.id !== action.id) return state;
    const [head, ...rest] = state.queue;
    return { active: head ? { event: head.event, burst: head.burst } : null, queue: rest };
  }

  const { item, now, hasIntro } = action;
  const ev = item.event;
  const blocking = isCeremony(state.active?.event);

  switch (ev.type) {
    case 'bid':
      // Interrupt, don't queue: latest bid replaces a bid flash or intro; ceremonies are never interrupted by bids.
      if (blocking) return state;
      return { ...state, active: item };
    case 'sold':
    case 'unsold':
      // Sold beats everything except another ceremony, which it waits behind (bounded).
      if (blocking) {
        return { ...state, queue: [...state.queue, { ...item, enqueuedAt: now }].slice(-OVERLAY_RULES.maxQueued) };
      }
      return { ...state, active: item };
    case 'nominated':
      if (!hasIntro) return state;
      if (blocking) {
        return { ...state, queue: [...state.queue, { ...item, enqueuedAt: now }].slice(-OVERLAY_RULES.maxQueued) };
      }
      return { ...state, active: item };
    default:
      return state;
  }
}

export interface OverlayQueue {
  /** Overlay to render now (null = nothing). */
  active: ActiveOverlay | null;
  /** Finish the overlay with this event id (no-op if it is no longer active). */
  done: (eventId: string) => void;
  /** Finish whatever is active (skip). */
  skip: () => void;
  /** Drop the active overlay and everything queued (the replay seeking to another moment). */
  reset: () => void;
}

export interface UseOverlayQueueOptions {
  /** Whether the experience has a NominatedIntro (otherwise nominate events are ignored). */
  hasNominatedIntro?: boolean;
  /** When false, events are consumed but nothing is shown (e.g. admin console). Default true. */
  enabled?: boolean;
}

/**
 * Turns the live event stream into "one overlay at a time":
 *  - bid flashes interrupt earlier bid flashes / intros (latest wins, never a backlog);
 *  - sold/unsold cancel a bid flash instantly and are never interrupted by bids;
 *  - nominate (and a second ceremony) wait for the running ceremony, at most 6000ms;
 *  - every overlay has a safety auto-dismiss.
 * Events already present on mount are not replayed.
 */
export function useOverlayQueue(events: AuctionEvent[], options: UseOverlayQueueOptions = {}): OverlayQueue {
  const hasIntro = options.hasNominatedIntro ?? false;
  const enabled = options.enabled ?? true;
  const [state, dispatch] = useReducer(reducer, { active: null, queue: [] });
  const lastSeq = useRef<number | null>(null);
  const bidTimes = useRef<number[]>([]);

  useEffect(() => {
    const maxSeq = events.length ? events[events.length - 1].seq : 0;
    if (lastSeq.current === null) {
      lastSeq.current = maxSeq; // don't replay history on mount
      return;
    }
    const fresh = events.filter(e => e.seq > (lastSeq.current ?? 0));
    lastSeq.current = Math.max(lastSeq.current, maxSeq);
    if (!enabled) return;
    for (const ev of fresh) {
      if (ev.type === 'status') continue;
      const now = stageNow();
      let burst = 1;
      if (ev.type === 'bid') {
        bidTimes.current = [...bidTimes.current, ev.at].filter(t => ev.at - t <= OVERLAY_RULES.burstWindowMs);
        burst = bidTimes.current.length;
      }
      dispatch({ type: 'push', item: { event: ev, burst }, now, hasIntro });
    }
  }, [events, enabled, hasIntro]);

  // Safety auto-dismiss for the active overlay
  const active = state.active;
  useEffect(() => {
    if (!active) return;
    const id = active.event.id;
    // Stage time: holds while the replay is paused, so a paused ceremony is not dismissed.
    const t = stageTimeout(() => dispatch({ type: 'done', id }), OVERLAY_RULES.safetyMs[active.event.type]);
    return () => stageClearTimeout(t);
  }, [active]);

  // Bounded wait: the head of the queue takes over after maxQueueWaitMs
  const head = state.queue[0];
  useEffect(() => {
    if (!head || !active) return;
    const id = active.event.id;
    const wait = Math.max(0, head.enqueuedAt + OVERLAY_RULES.maxQueueWaitMs - stageNow());
    const t = stageTimeout(() => dispatch({ type: 'done', id }), wait);
    return () => stageClearTimeout(t);
  }, [head, active]);

  const done = useCallback((eventId: string) => dispatch({ type: 'done', id: eventId }), []);
  const activeId = active?.event.id;
  const skip = useCallback(() => {
    if (activeId) dispatch({ type: 'done', id: activeId });
  }, [activeId]);

  const reset = useCallback(() => {
    bidTimes.current = [];
    dispatch({ type: 'reset' });
  }, []);

  return { active, done, skip, reset };
}
