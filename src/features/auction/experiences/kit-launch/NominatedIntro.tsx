import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { fmt, useAutoDone } from './shared';

const INTRO_MS = 900;

/**
 * Nominate: on the full stage the Stage's photo block runs the ink shutter (closes 150ms, opens
 * 150ms on the new photo), the name punches in and the bid cuts to the opening price. This
 * overlay only times the beat; consoles get a small "Next up" block.
 */
export const KitNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, INTRO_MS);
  if (!compact) return <div className="kl-ov" style={{ pointerEvents: 'none' }} aria-label={`Next up: ${event.player.full_name}`} />;
  return (
    <div className="kl-ov" style={{ pointerEvents: 'none' }}>
      <motion.div
        className="kl-nom"
        initial={reduced ? { opacity: 0 } : { clipPath: 'inset(50% 0% 50% 0%)' }}
        animate={
          reduced
            ? { opacity: [0, 1, 1, 0], transition: { duration: 0.85, times: [0, 0.18, 0.82, 1] } }
            : {
                clipPath: ['inset(50% 0% 50% 0%)', 'inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 0%)', 'inset(50% 0% 50% 0%)'],
                transition: { duration: 0.85, times: [0, 0.18, 0.82, 1] },
              }
        }
      >
        <span className="kl-nom-label">Next up</span>
        <b>{event.player.full_name}</b>
        <span className="kl-nom-label">Opening bid {fmt(event.startingBid)}</span>
      </motion.div>
    </div>
  );
};

export default KitNominatedIntro;
