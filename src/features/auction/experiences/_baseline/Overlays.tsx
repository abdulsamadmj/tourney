import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { BidEvent, NominatedEvent, OverlayProps, SoldEvent, UnsoldEvent } from '../types';
import { monogram, readableInk } from '../../live';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/** Call onDone after `ms` (re-armed if the overlay remounts). */
function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = stageTimeout(onDone, ms);
    return () => stageClearTimeout(t);
  }, [onDone, ms]);
}

const fade = (reduced: boolean) =>
  reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.15 } }
    : null;

export const BaselineBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion, burst = 1, compact }) => {
  const isBurst = burst >= 3;
  useAutoDone(onDone, isBurst ? 600 : 1400);
  const color = event.team?.primary_color ?? 'var(--accent)';
  const anim = fade(reducedMotion) ?? {
    initial: isBurst ? { opacity: 1, y: 0 } : { opacity: 0, y: -24 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, transition: { duration: 0.08 } },
    transition: { duration: 0.22, ease: [0.2, 0.9, 0.1, 1] as const },
  };
  return (
    <div className="absolute inset-x-0 top-[8vh] flex justify-center">
      <motion.div
        {...anim}
        className={`flex items-center gap-3 rounded-card border border-line bg-surface shadow-card ${compact ? 'px-3 py-2' : 'px-6 py-3'}`}
      >
        <span
          className="inline-flex items-center justify-center rounded-card-sm font-display font-bold w-10 h-10"
          style={{ background: color, color: event.team ? readableInk(event.team.primary_color) : 'var(--accent-ink)' }}
        >
          {monogram(event.team?.name)}
        </span>
        <span className="font-display font-bold text-ink">{event.team?.name ?? 'Bid'}</span>
        <span className="font-mono tabular-nums font-bold text-accent text-2xl">{event.amount}</span>
        {event.delta != null && <span className="font-mono text-xs text-muted">+{event.delta}</span>}
        {isBurst && <span className="font-mono text-xs text-warn">×{burst}</span>}
      </motion.div>
    </div>
  );
};

const Ceremony: React.FC<{ reduced: boolean; children: React.ReactNode }> = ({ reduced, children }) => (
  <motion.div
    className="absolute inset-0 flex items-center justify-center bg-bg/85"
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0 }}
    transition={{ duration: reduced ? 0.15 : 0.25 }}
  >
    <motion.div
      className="flex flex-col items-center gap-3 text-center"
      initial={reduced ? false : { scale: 0.85 }}
      animate={{ scale: 1 }}
      transition={{ duration: 0.35, ease: [0.2, 0.9, 0.1, 1] }}
    >
      {children}
      <span className="mt-4 text-xs font-mono text-muted">click / esc / space to skip</span>
    </motion.div>
  </motion.div>
);

export const BaselineSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, onDone, reducedMotion }) => {
  useAutoDone(onDone, 4500);
  return (
    <Ceremony reduced={reducedMotion}>
      <span className="font-display font-bold text-good" style={{ fontSize: 'clamp(48px, 16vh, 180px)' }}>SOLD</span>
      <span className="font-display text-ink" style={{ fontSize: 'clamp(20px, 5vh, 56px)' }}>{event.player.full_name}</span>
      <span className="text-muted" style={{ fontSize: 'clamp(14px, 2.6vh, 28px)' }}>
        to <strong className="text-ink">{event.team?.name ?? 'Unknown team'}</strong> for{' '}
        <strong className="font-mono tabular-nums text-accent">{event.price}</strong> · {event.bidCount} bids
      </span>
    </Ceremony>
  );
};

export const BaselineUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion }) => {
  useAutoDone(onDone, 2500);
  return (
    <Ceremony reduced={reducedMotion}>
      <span className="font-display font-bold text-bad" style={{ fontSize: 'clamp(40px, 13vh, 150px)' }}>UNSOLD</span>
      <span className="font-display text-ink" style={{ fontSize: 'clamp(18px, 4vh, 44px)' }}>{event.player.full_name}</span>
    </Ceremony>
  );
};

export const BaselineNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, onDone, reducedMotion }) => {
  useAutoDone(onDone, 2200);
  return (
    <Ceremony reduced={reducedMotion}>
      <span className="font-mono uppercase text-muted text-sm">Into the ring</span>
      <span className="font-display font-bold text-ink" style={{ fontSize: 'clamp(32px, 9vh, 100px)' }}>{event.player.full_name}</span>
      <span className="font-mono text-accent">
        {event.player.position} · {event.player.rating} OVR · opens at {event.startingBid}
      </span>
    </Ceremony>
  );
};
