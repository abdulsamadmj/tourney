import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { SNAP, splitName, useAutoDone } from './shared';

/** Grey 300ms, NO SALE rolls into the bid cell, 1300ms hold (the Stage draws it in `unsold` mode). */
export const UNSOLD_MS = 1800;

/**
 * Unsold. On the full stage the Stage plays the beat itself (photo to 60% greyscale, NO SALE in
 * `--muted` in the bid cell, the red rule turns `--line`), because it owns those cells. This
 * overlay only times it; in consoles (`compact`) it draws a panel-sized version.
 */
export const PitWallUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, UNSOLD_MS);
  if (!compact) return <div className="pw-ov" style={{ pointerEvents: 'none' }} aria-live="polite" aria-label={`No sale: ${event.player.full_name}`} />;
  const { last } = splitName(event.player.full_name);
  return (
    <motion.div
      className="pw-ov"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      aria-live="polite"
    >
      <div className="pw-compact" style={{ gridTemplateColumns: '1fr', gridTemplateRows: '1fr' }}>
        <div className="pw-compact-main">
          <div className="pw-compact-name" style={{ color: 'var(--muted)' }}>
            {last || event.player.full_name}
          </div>
          <div style={{ overflow: 'hidden' }}>
            <motion.div
              className="pw-compact-big"
              style={{ color: 'var(--muted)', fontStretch: '112%', textTransform: 'uppercase' }}
              initial={reduced ? false : { y: '100%' }}
              animate={{ y: '0%', transition: { delay: 0.1, duration: 0.2, ease: SNAP } }}
            >
              No sale
            </motion.div>
          </div>
          <div className="pw-compact-rule" style={{ background: 'var(--line)' }} />
        </div>
      </div>
    </motion.div>
  );
};

export default PitWallUnsoldStamp;
