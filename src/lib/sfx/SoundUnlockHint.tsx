import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useSfxState } from './useSfx';

/**
 * "Click anywhere for sound" hint for screens without a visible sound toggle (kiosk/projector).
 * Shows while sound is on but the AudioContext is still locked; fades away after the first gesture.
 */
export const SoundUnlockHint: React.FC<{ className?: string }> = ({ className = '' }) => {
  const sfx = useSfxState();
  const show = sfx.available && sfx.on && !sfx.unlocked;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="sfx-hint"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { delay: 0.8, duration: 0.4 } }}
          exit={{ opacity: 0, transition: { duration: 0.6 } }}
          className={`pointer-events-none fixed bottom-3 left-1/2 z-[75] -translate-x-1/2 whitespace-nowrap rounded-card-sm border border-line bg-surface/85 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted ${className}`}
          role="status"
          data-sfx-hint=""
        >
          Click anywhere for sound
        </motion.div>
      )}
    </AnimatePresence>
  );
};
