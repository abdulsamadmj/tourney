import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { splitName, useAutoDone } from './shared';

/** Beams cut (80ms) → photo dims and desaturates (300ms) → UNSOLD replaces the bid → 1300ms hold. */
export const UNSOLD_MS = 1800;

/**
 * Unsold: the Stage plays the beat itself (it owns the hero: beams stay down, the photo dims to
 * 45% and desaturates, `UNSOLD` in muted 900 replaces the bid). This overlay only times it,
 * and in consoles (`compact`) draws a small self-contained version.
 */
export const FloodlitUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, UNSOLD_MS);
  if (!compact) return <div className="fl-ov" aria-live="polite" aria-label={`${event.player.full_name} unsold`} />;
  const { first, last } = splitName(event.player.full_name);
  return (
    <motion.div
      className="fl-ov fl-compact"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
    >
      <div className="fl-compact-card">
        <div className="fl-compact-first">{first}</div>
        <div className="fl-compact-name">{last || event.player.full_name}</div>
        <motion.div
          className="fl-compact-big fl-compact-big--muted"
          initial={reduced ? false : { opacity: 0, y: '0.2em' }}
          animate={{ opacity: 1, y: '0em', transition: { delay: 0.2, duration: 0.24 } }}
        >
          Unsold
        </motion.div>
      </div>
    </motion.div>
  );
};

export default FloodlitUnsoldStamp;
