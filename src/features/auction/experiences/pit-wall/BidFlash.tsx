import React from 'react';
import { motion } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { Chip, EASE_IN, SNAP, fillOf, fmt, inkOn, useAutoDone } from './shared';

/**
 * Pit Wall bid flash.
 *
 * Full stage: the overlay IS the tower row (spec §4): the Stage lands a tall team-colour row in the
 * tower's top slot and shifts the rows below it, so nothing ever crosses the photo or the bid.
 * This component only times the beat (1100ms, burst 600ms) and announces it to screen readers.
 *
 * Consoles (`compact`): the same tall row as a strap across the top of the panel: tick, crest chip,
 * team name, amount. Nothing else.
 */
export const PitWallBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const isBurst = burst >= 3;
  useAutoDone(onDone, isBurst ? 600 : 1100);
  const team = event.team;
  const name = team?.name ?? 'New bid';

  if (!compact) {
    return (
      <div className="pw-ov" style={{ pointerEvents: 'none' }} aria-live="polite">
        <span className="sr-only">
          {name} {fmt(event.amount)} tokens
        </span>
      </div>
    );
  }

  const fill = fillOf(team);
  const hold = isBurst ? 0.42 : 0.86;
  return (
    <div className="pw-ov" style={{ pointerEvents: 'none' }} aria-live="polite">
      <motion.div
        className="pw-cbid"
        style={{ background: fill, color: inkOn(fill) }}
        initial={reduced ? { opacity: 0 } : { y: isBurst ? '-30%' : '-130%', opacity: isBurst ? 0 : 1 }}
        animate={
          reduced
            ? { opacity: [0, 1, 1, 0], transition: { duration: hold + 0.3, times: [0, 0.12, 0.88, 1] } }
            : {
                y: ['-130%', '0%', '0%', '-130%'],
                opacity: 1,
                transition: { duration: hold + 0.3, times: [0, 0.14 / (hold + 0.3), 1 - 0.16 / (hold + 0.3), 1], ease: [SNAP, 'linear', EASE_IN] },
              }
        }
        exit={{ opacity: 0, transition: { duration: 0.08 } }}
      >
        <Chip team={team} />
        <span className="pw-cbid-name">{name}</span>
        <span className="pw-cbid-amt">{fmt(event.amount)}</span>
      </motion.div>
    </div>
  );
};

export default PitWallBidFlash;
