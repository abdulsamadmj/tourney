import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { Plate, splitName, useAutoDone } from './shared';

/** Grey 300ms, NO DEAL wipe, 1300ms hold, photo out right (the Stage draws it: see Stage `unsold` mode). */
export const UNSOLD_MS = 2150;

/**
 * Unsold: on the full stage the Stage itself plays the beat (photo to greyscale, a white
 * NO DEAL plate across the lower third in place of the value, name dims, photo slides out),
 * because it owns the hero layout. This overlay only times it, and in consoles (`compact`)
 * draws a self-contained panel version. No red, no cross.
 */
export const DeadlineUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, UNSOLD_MS);
  if (!compact) return <div className="dd-ov" aria-live="polite" aria-label={`No deal for ${event.player.full_name}`} />;
  const { last } = splitName(event.player.full_name);
  return (
    <motion.div
      className="dd-ov"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
    >
      <div className="dd-compact-card">
        <div className="dd-compact-col">
          <div className="dd-compact-name" style={{ color: 'var(--muted)' }}>
            {last || event.player.full_name}
          </div>
          <motion.div
            initial={reduced ? false : { clipPath: 'inset(0% 100% 0% 0%)' }}
            animate={{ clipPath: 'inset(0% 0% 0% 0%)', transition: { delay: 0.2, duration: 0.26, ease: [0.16, 1, 0.3, 1] } }}
          >
            <Plate tone="white" className="dd-compact-big" style={{ color: 'var(--plate-ink)', padding: '0.12em 0.4em 0.02em' }}>
              No deal
            </Plate>
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
};

export default DeadlineUnsoldStamp;
