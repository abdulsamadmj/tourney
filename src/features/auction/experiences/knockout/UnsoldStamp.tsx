import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { useAutoDone } from './shared';

/**
 * NO CONTEST (spec 5, 1500ms): a white plate cut on the slash wipes in at -9deg in steps(4), black
 * words punch in. The stage keeps the photo, crushed to 40% brightness, underneath.
 * No shake, no flash.
 */
export const KnockoutUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: rm, compact }) => {
  useAutoDone(onDone, 1500);
  return (
    <motion.div
      className={`ko-ov ko-unsold ${rm ? 'ko-rm' : ''} ${compact ? 'is-compact' : ''}`}
      initial={rm ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.08 } }}
      transition={{ duration: rm ? 0.15 : 0 }}
      aria-live="polite"
      aria-label={`${event.player.full_name} unsold`}
    >
      <div className="ko-un-pos">
        <div className="ko-un-slab">
          <span className="ko-un-word">NO CONTEST</span>
        </div>
        <span className="ko-un-name">UNSOLD · BACK TO THE POOL</span>
      </div>
    </motion.div>
  );
};
