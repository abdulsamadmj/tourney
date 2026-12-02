import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { fmt, useAutoDone } from './shared';

const INTRO_MS = 900;

/**
 * Nominate (≈900ms). On the full stage the Stage plays it (band chases to graphite, photo cuts and
 * settles, the name cuts in line by line, the stream clears), so this overlay only times the beat.
 * Consoles get a one-line graphite band with the name and the opening price.
 */
export const HomeNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, INTRO_MS);
  if (!compact) return <div className="hc-ov" style={{ pointerEvents: 'none' }} aria-label={`Up next: ${event.player.full_name}`} />;
  return (
    <div className="hc-ov" style={{ pointerEvents: 'none' }}>
      <motion.div
        className={reduced ? 'hc-cnom' : 'hc-cnom hc-chase'}
        initial={reduced ? { opacity: 0 } : false}
        animate={{ opacity: 1, transition: { duration: 0.15 } }}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
        style={{ ['--chase-delay' as string]: '0ms' }}
      >
        <span className="hc-label">Up next</span>
        <span className="hc-cnom-name">{event.player.full_name}</span>
        <span className="hc-cnom-price">{fmt(event.startingBid)}</span>
      </motion.div>
    </div>
  );
};

export default HomeNominatedIntro;
