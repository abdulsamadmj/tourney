import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { EASE_IN, SNAP, fmt, posShort, useAutoDone } from './shared';

const INTRO_MS = 900;

/**
 * Nominate (about 900ms). On the full stage the Stage does the work: the photo cell cross-cuts
 * (old out up, new in from below), the name rolls in, the bid digits roll to the opening price
 * under `Opening bid`, and the tower rows roll out. This overlay only times the beat.
 * Consoles get a strap: `Up now`, name, opening price.
 */
export const PitWallNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, compact ? 1400 : INTRO_MS);
  if (!compact) return <div className="pw-ov" style={{ pointerEvents: 'none' }} aria-live="polite" aria-label={`Up now: ${event.player.full_name}`} />;
  const total = 1.4;
  return (
    <div className="pw-ov" style={{ pointerEvents: 'none' }}>
      <motion.div
        className="pw-cbid"
        style={{ background: 'var(--ink)', color: 'var(--pw-cell-ink)' }}
        initial={reduced ? { opacity: 0 } : { y: '-130%' }}
        animate={
          reduced
            ? { opacity: [0, 1, 1, 0], transition: { duration: total, times: [0, 0.1, 0.9, 1] } }
            : { y: ['-130%', '0%', '0%', '-130%'], transition: { duration: total, times: [0, 0.12, 0.88, 1], ease: [SNAP, 'linear', EASE_IN] } }
        }
        exit={{ opacity: 0, transition: { duration: 0.08 } }}
      >
        <span className="pw-label" style={{ color: 'inherit' }}>
          {posShort(event.player.position) || 'Up now'}
        </span>
        <span className="pw-cbid-name">{event.player.full_name}</span>
        <span className="pw-cbid-amt">{fmt(event.startingBid)}</span>
      </motion.div>
    </div>
  );
};

export default PitWallNominatedIntro;
