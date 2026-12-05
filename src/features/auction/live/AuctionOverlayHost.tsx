import React, { useCallback, useEffect, useRef } from 'react';
import { AnimatePresence } from 'motion/react';
import type { AuctionExperience } from '@/features/auction/experiences/types';
import type { LiveAuctionState } from './types';
import { useOverlayQueue, type ActiveOverlay, type OverlayQueue } from './useEventQueue';
import { usePrefersReducedMotion } from './useReducedMotion';
import { useAuctionSfx } from './useAuctionSfx';
import type { AuctionIntensityStore } from './useAuctionIntensity';
import { settleStage } from './stageClock';

/**
 * A skip while the stage is frozen (the replay paused) lets it run this long, so the skipped
 * overlay's exit animation plays out instead of hanging mid-frame. No-op on a running stage.
 */
const SKIP_SETTLE_MS = 900;

export interface AuctionOverlayHostProps {
  experience: AuctionExperience;
  live: LiveAuctionState;
  /**
   * Share a queue with the Stage (so it gets `activeEvent`): create it with useOverlayQueue in the
   * parent and pass it here. When omitted, the host runs its own queue.
   */
  queue?: OverlayQueue;
  /** Defaults to the OS prefers-reduced-motion setting. */
  reducedMotion?: boolean;
  /** Smaller overlays inside captain/admin consoles. */
  compact?: boolean;
  /** Position `absolute` inside the nearest positioned parent instead of `fixed` over the viewport. */
  contained?: boolean;
  /** Play the experience's sound pack for events and the last-5s clock ticks. Default true. */
  sound?: boolean;
  /**
   * Live intensity (useAuctionIntensity). The host writes it on its root element for themes:
   * `--auction-heat` (0..1, when it moves by 0.02+), `data-heat="calm|building|heated|frenzy"` and
   * `data-hush`. Straight to the DOM from the store (no re-render). Themes may read it; none has to.
   */
  intensity?: AuctionIntensityStore | null;
}

/** Write the intensity theme hook on `el` from the store; returns the unsubscribe. */
export function bindIntensityAttributes(el: HTMLElement, store: AuctionIntensityStore): () => void {
  let heat = -1;
  const write = () => {
    const s = store.getSnapshot();
    if (!s) return;
    if (Math.abs(s.heat - heat) >= 0.02 || (s.heat === 0 && heat !== 0)) {
      heat = s.heat;
      el.style.setProperty('--auction-heat', s.heat.toFixed(2));
    }
    if (el.dataset.heat !== s.level) el.dataset.heat = s.level;
    if (s.hush) el.dataset.hush = '';
    else delete el.dataset.hush;
  };
  write();
  const un = store.subscribe(write);
  return () => {
    un();
    el.style.removeProperty('--auction-heat');
    delete el.dataset.heat;
    delete el.dataset.hush;
  };
}

const NO_EVENTS: LiveAuctionState['events'] = [];

/**
 * Renders the experience's BidFlash / SoldCeremony / UnsoldStamp / NominatedIntro one at a time
 * (rules in useEventQueue). Ceremonies and intros are skippable by click, Escape or Space.
 * Also plays the experience's SFX pack (useAuctionSfx) for the same events.
 */
export const AuctionOverlayHost: React.FC<AuctionOverlayHostProps> = ({
  experience,
  live,
  queue,
  reducedMotion,
  compact,
  contained,
  sound = true,
  intensity,
}) => {
  const osReduced = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !intensity) return;
    return bindIntensityAttributes(el, intensity);
  }, [intensity]);
  // Sound is wired here so every experience gets it, whether or not it defines `sfx`.
  useAuctionSfx(live, experience.sfx, { enabled: sound });
  const own = useOverlayQueue(queue ? NO_EVENTS : live.events, {
    hasNominatedIntro: Boolean(experience.NominatedIntro),
  });
  const q = queue ?? own;
  const active = q.active;
  const skippable = active !== null && active.event.type !== 'bid';
  const reduced = reducedMotion ?? osReduced;

  useEffect(() => {
    if (!skippable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.code === 'Space') {
        const el = e.target as HTMLElement | null;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
        e.preventDefault();
        settleStage(SKIP_SETTLE_MS);
        q.skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [skippable, q]);

  return (
    <div
      ref={rootRef}
      className={contained ? 'absolute inset-0' : 'fixed inset-0'}
      style={{ zIndex: 60, pointerEvents: 'none' }}
      data-overlay-host=""
    >
      <AnimatePresence>
        {active && (
          <OverlayLayer
            key={active.event.id}
            active={active}
            experience={experience}
            live={live}
            done={q.done}
            reducedMotion={reduced}
            compact={compact}
          />
        )}
      </AnimatePresence>
    </div>
  );
};

interface LayerProps {
  active: ActiveOverlay;
  experience: AuctionExperience;
  live: LiveAuctionState;
  done: (id: string) => void;
  reducedMotion: boolean;
  compact?: boolean;
}

const OverlayLayer: React.FC<LayerProps> = ({ active, experience, live, done, reducedMotion, compact }) => {
  const { event, burst } = active;
  const onDone = useCallback(() => done(event.id), [done, event.id]);
  const onSkip = useCallback(() => {
    settleStage(SKIP_SETTLE_MS);
    done(event.id);
  }, [done, event.id]);
  const common = { live, onDone, reducedMotion, compact };
  const skippable = event.type !== 'bid';

  let content: React.ReactNode = null;
  switch (event.type) {
    case 'bid':
      content = <experience.BidFlash event={event} burst={burst} {...common} />;
      break;
    case 'sold':
      content = <experience.SoldCeremony event={event} {...common} />;
      break;
    case 'unsold':
      content = <experience.UnsoldStamp event={event} {...common} />;
      break;
    case 'nominated':
      content = experience.NominatedIntro ? <experience.NominatedIntro event={event} {...common} /> : null;
      break;
  }

  return (
    <div
      className="absolute inset-0"
      style={{ pointerEvents: skippable ? 'auto' : 'none' }}
      onClick={skippable ? onSkip : undefined}
      data-overlay={event.type}
      role={skippable ? 'button' : undefined}
      aria-label={skippable ? 'Skip' : undefined}
    >
      {content}
    </div>
  );
};
