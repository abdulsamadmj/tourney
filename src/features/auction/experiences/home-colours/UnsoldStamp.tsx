import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { splitName, useAutoDone } from './shared';

/** Chase to --line (≈420ms) + 1300ms hold + a short release. */
export const UNSOLD_MS = 1850;

/**
 * Unsold. On the full stage the Stage plays the beat itself (the hero band chases to --line and
 * reads UNSOLD; the photo goes grey and dims), because it owns the band. This overlay only times
 * it; in consoles (`compact`) it draws a self-contained panel.
 */
export const HomeUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, UNSOLD_MS);
  if (!compact) return <div className="hc-ov" aria-live="polite" aria-label={`${event.player.full_name} unsold`} />;
  const { last } = splitName(event.player.full_name);
  return (
    <motion.div
      className="hc-ov hc-cunsold"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
    >
      <div className="hc-cunsold-name">{last || event.player.full_name}</div>
      <div className={reduced ? 'hc-cunsold-band' : 'hc-cunsold-band hc-chase'}>
        <span>Unsold</span>
      </div>
    </motion.div>
  );
};

export default HomeUnsoldStamp;
