import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { useAutoDone } from './shared';

/**
 * Unsold (spec 8): no stamp, no red. The Stage owns the visuals because they live on its
 * islands (photo greys out in 270ms, the number becomes an en dash, the leader line reads
 * "no takers this time. back to the pool.", then the photo slides down 4vh and fades).
 * This overlay only times the beat; in consoles (`compact`) it shows one quiet card.
 */
export const TinkerUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, compact }) => {
  useAutoDone(onDone, compact ? 1800 : 270 + 1350 + 360 + 90);
  if (!compact) return <div className="tk-ov" aria-live="polite" aria-label={`${event.player.full_name}: no takers`} />;
  return (
    <motion.div className="tk-compact" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="tk-compact-card">
        <span className="tk-compact-team">{event.player.full_name}</span>
        <span className="tk-compact-num" aria-hidden="true">
          –
        </span>
        <span className="tk-quiet" style={{ fontSize: 14 }}>
          no takers this time. back to the pool.
        </span>
      </div>
    </motion.div>
  );
};
