import React from 'react';
import { motion, type HTMLMotionProps } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { useKiosk } from '../../live';
import { EASE_IN, EASE_SNAP, Plate, fmt, pad2, useAutoDone } from './shared';

const INTRO_MS = 1100;

/**
 * Next lot: an orange-red NEXT LOT strap wipes across the top of the photo area and holds
 * 600ms. The photo slide, name wipes and plate staggers play on the Stage at the same time.
 */
export const DeadlineNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, INTRO_MS);
  const kiosk = useKiosk();
  const lot = event.auctionPlayer?.order_index ?? live.auctionPlayers.find(a => a.player_id === event.player.id)?.order_index ?? null;
  const motionProps: Pick<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit'> = reduced
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: 0.15 } },
        exit: { opacity: 0, transition: { duration: 0.15 } },
      }
    : {
        initial: { clipPath: 'inset(-20% 105% -20% -5%)' },
        animate: {
          clipPath: ['inset(-20% 105% -20% -5%)', 'inset(-20% -5% -20% -5%)', 'inset(-20% -5% -20% -5%)', 'inset(-20% -5% -20% 105%)'],
          transition: { duration: 1.02, times: [0, 0.2, 0.8, 1], ease: [EASE_SNAP, 'linear', EASE_IN] },
        },
        exit: { opacity: 0, transition: { duration: 0.08 } },
      };
  // Full stage: the Stage shows a white NEW LOT plate in the name block (never over the head);
  // this overlay only times the beat. Consoles get the strap.
  if (!compact) return <div className="dd-ov" style={{ pointerEvents: 'none' }} aria-label={`Next lot: ${event.player.full_name}`} />;
  return (
    <div className="dd-ov" style={{ pointerEvents: 'none' }}>
      <motion.div
        className="dd-nextlot"
        data-kiosk={kiosk ? '' : undefined}
        style={{ left: '4%', top: '4%' }}
        {...motionProps}
      >
        <Plate tone="white" className="dd-label">
          Next lot
          <span className="dd-display">{event.player.full_name}</span>
        </Plate>
      </motion.div>
    </div>
  );
};

export default DeadlineNominatedIntro;
