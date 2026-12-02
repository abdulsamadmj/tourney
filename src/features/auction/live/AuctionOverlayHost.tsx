import React, { useCallback, useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import type { AuctionExperience } from '@/features/auction/experiences/types';
import type { LiveAuctionState } from './types';
import { useOverlayQueue, type ActiveOverlay, type OverlayQueue } from './useEventQueue';
import { usePrefersReducedMotion } from './useReducedMotion';
import { useAuctionSfx } from './useAuctionSfx';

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
}) => {
  const osReduced = usePrefersReducedMotion();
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
        q.skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [skippable, q]);

  return (
    <div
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
      onClick={skippable ? onDone : undefined}
      data-overlay={event.type}
      role={skippable ? 'button' : undefined}
      aria-label={skippable ? 'Skip' : undefined}
    >
      {content}
    </div>
  );
};
