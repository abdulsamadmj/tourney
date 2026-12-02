import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { EASE_SNAP, fmt, splitName, useAutoDone } from './shared';

const INTRO_MS = 1000;

/**
 * Walkout (about 1000ms): on the full stage the Stage plays it (beams down, the photo fades up
 * from black with a 1.06 → 1 settle, first name then surname rise, beams come up last), so this
 * overlay only times the beat. Consoles get a small "Next up" card.
 */
export const FloodlitNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, INTRO_MS);
  if (!compact) return <div className="fl-ov" style={{ pointerEvents: 'none' }} aria-label={`Next up: ${event.player.full_name}`} />;
  const { first, last } = splitName(event.player.full_name);
  return (
    <motion.div
      className="fl-ov fl-compact"
      style={{ pointerEvents: 'none' }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
    >
      <div className="fl-compact-card">
        <div className="fl-label">Next up</div>
        <motion.div
          className="fl-compact-first"
          initial={reduced ? false : { opacity: 0, y: '0.4em' }}
          animate={{ opacity: 1, y: '0em', transition: { delay: 0.1, duration: 0.3, ease: EASE_SNAP } }}
        >
          {first}
        </motion.div>
        <motion.div
          className="fl-compact-name"
          initial={reduced ? false : { opacity: 0, y: '0.3em' }}
          animate={{ opacity: 1, y: '0em', transition: { delay: 0.2, duration: 0.3, ease: EASE_SNAP } }}
        >
          {last || event.player.full_name}
        </motion.div>
        {event.startingBid != null && <div className="fl-compact-sub">Opening bid {fmt(event.startingBid)} TKN</div>}
      </div>
    </motion.div>
  );
};

export default FloodlitNominatedIntro;
