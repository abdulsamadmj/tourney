import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { AuctionEvent, LiveAuctionState } from './types';
import { IntensityTracker, intensityUrlOverride, lotContextOf, type Cue, type IntensityState } from './intensity';
import { stageNow } from './stageClock';

export interface AuctionIntensitySnapshot extends IntensityState {
  /** Gap cues (lull, unsold risk, milestone…), newest last, bounded. Handle each `serial` once. */
  gapCues: Cue[];
}

/** Notify subscribers when heat moves at least this much (levels, hush and cues always notify). */
const HEAT_STEP = 0.01;
const MAX_GAP_CUES = 10;

/**
 * One intensity tracker for a page, as an external store (`subscribe` / `getSnapshot`). Fed from
 * `LiveAuctionState`: `sync(live)` ingests new events (idempotent by seq, so any number of
 * callers can sync) and advances the clock. A new `useLiveAuction` instance (its `refresh`
 * changes) is treated as a mount: events already present are not replayed, the lot is seeded
 * from `currentBids`.
 */
export class AuctionIntensityStore {
  readonly tracker: IntensityTracker;
  private snap: AuctionIntensitySnapshot | null = null;
  private listeners = new Set<() => void>();
  private instance: unknown = null;
  private gapCues: Cue[] = [];

  constructor(tracker = new IntensityTracker()) {
    this.tracker = tracker;
  }

  sync(live: LiveAuctionState, now = stageNow()) {
    if (live.loading) return;
    const ctx = lotContextOf(live);
    if (live.refresh !== this.instance) {
      this.instance = live.refresh;
      this.tracker.resetSeq(live.events.length ? live.events[live.events.length - 1].seq : 0);
      this.tracker.seed(ctx, live.currentBids, now);
    }
    const fromIngest = this.tracker.ingest(live.events, ctx);
    const { cues } = this.tracker.advance(now, ctx);
    const fresh = [...fromIngest, ...cues].filter(c => c.form === 'gap' && !this.gapCues.some(g => g.serial === c.serial));
    if (fresh.length) this.gapCues = [...this.gapCues, ...fresh].sort((a, b) => a.serial - b.serial).slice(-MAX_GAP_CUES);
    this.publish(fresh.length > 0);
  }

  /** Cues (any form) raised by these events and still in play (not released by a later bid). */
  cuesFor(events: readonly AuctionEvent[]): Cue[] {
    const seqs = new Set(events.map(e => e.seq));
    return this.tracker.recentCues().filter(c => c.seq != null && seqs.has(c.seq) && !c.released);
  }

  /** What became of a cue's line (from the narrator's `onSettle`): only heard callouts hold the budget. */
  settleCue(serial: number, outcome: 'spoken' | 'cut' | 'dropped') {
    this.tracker.settleCue(serial, outcome);
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): AuctionIntensitySnapshot | null => this.snap;

  private publish(force: boolean) {
    const s = this.tracker.state;
    const p = this.snap;
    const changed =
      force ||
      !p ||
      p.level !== s.level ||
      p.hush !== s.hush ||
      p.peakLevel !== s.peakLevel ||
      p.endedLot?.seq !== s.endedLot?.seq ||
      p.signals.bidCount !== s.signals.bidCount ||
      p.armed.length !== s.armed.length ||
      Math.abs(p.heat - s.heat) >= HEAT_STEP;
    if (!changed) return;
    this.snap = { ...s, gapCues: this.gapCues };
    this.listeners.forEach(l => l());
  }
}

/** `?intensity=0` turns the whole engine off for the page load (narration and theme hook). */
function urlAllows(): boolean {
  if (typeof window === 'undefined') return true;
  return intensityUrlOverride(window.location?.search) !== false;
}

/**
 * Narration intensity for a page (design: docs/design/NARRATION_INTENSITY.md). Mount once per page
 * (LiveAuctionScreen, captain console) and pass the store to `useAnnouncer` and
 * `AuctionOverlayHost`. Works with the narrator off. Returns null when disabled (`?intensity=0`).
 * Syncs on every live change and every 500ms while a lot is live.
 */
export function useAuctionIntensity(live: LiveAuctionState, opts: { enabled?: boolean } = {}): AuctionIntensityStore | null {
  const enabled = (opts.enabled ?? true) && urlAllows();
  const store = useMemo(() => (enabled ? new AuctionIntensityStore() : null), [enabled]);
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => {
    store?.sync(live);
  }, [store, live]);
  const lotLive = live.auction?.status === 'active' && !!live.currentPlayer;
  useEffect(() => {
    if (!store || !lotLive) return;
    const id = window.setInterval(() => store.sync(liveRef.current), 500);
    return () => window.clearInterval(id);
  }, [store, lotLive]);
  return store;
}

const NO_STORE = () => () => {};
const NULL_SNAP = () => null;

/** Re-rendering view of the store (null without one). Prefer `subscribe` for per-frame consumers. */
export function useAuctionIntensityState(store: AuctionIntensityStore | null | undefined): AuctionIntensitySnapshot | null {
  return useSyncExternalStore(store?.subscribe ?? NO_STORE, store?.getSnapshot ?? NULL_SNAP, store?.getSnapshot ?? NULL_SNAP);
}
