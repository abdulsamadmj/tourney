import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { splitName, useAutoDone } from './shared';

/** Photo to greyscale, the Unsold block over the bid, a 1300ms hold. */
export const UNSOLD_MS = 1700;

/**
 * Unsold: on the full stage the Stage plays the beat itself (photo to greyscale and an ink block
 * with `Unsold` over the bid area), because it owns that layout. This overlay times it, and in
 * consoles (`compact`) draws a self-contained version.
 */
export const KitUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, UNSOLD_MS);
  if (!compact) return <div className="kl-ov" aria-live="polite" aria-label={`${event.player.full_name} unsold`} />;
  const { last } = splitName(event.player.full_name);
  return (
    <motion.div
      className="kl-ov kl-sc"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
    >
      <div className="kl-sc-card kl-sc-card--unsold">
        <div className="kl-sc-name">
          <b>{last || event.player.full_name}</b>
        </div>
        <motion.div
          className="kl-sc-unsold"
          initial={reduced ? false : { clipPath: 'inset(50% 0% 50% 0%)' }}
          animate={{ clipPath: 'inset(0% 0% 0% 0%)', transition: { duration: 0.12 } }}
        >
          Unsold
        </motion.div>
      </div>
    </motion.div>
  );
};

export default KitUnsoldStamp;
