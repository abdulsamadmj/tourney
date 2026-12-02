import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { startOf } from './bus';
import { T } from './choreo';
import { Gavel2D } from './Gavel2D';
import { useDoneAfter } from './shared';

/**
 * Passed (2300ms). The Stage does the work: the gavel is lowered by hand (600ms, no rebound,
 * no flash), the card dims, the plaque becomes an ivory `Passed` plate, and at 1900ms the card
 * slides off. No red, no cross. Compact (consoles): a small panel with the 2D gavel lowering.
 */
export const HammerUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  useDoneAfter(event, T.unsoldDone, onDone);
  const cue = useMemo(() => ({ id: event.id, kind: 'unsold' as const, t0: startOf(event) }), [event]);
  if (!compact) return <div className="hm-ov" aria-label={`${event.player.full_name} passed`} />;
  return (
    <div className="hm-ov">
      <motion.div
        className="hm-cmp"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: reduced ? 0.15 : 0.2 } }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
      >
        <Gavel2D cue={cue} reduced={reduced} className="hm-cmp-gavel" />
        <span className="hm-cmp-team">{event.player.full_name}</span>
        <span className="hm-serif" style={{ fontSize: 26 }}>
          Passed
        </span>
      </motion.div>
    </div>
  );
};

export default HammerUnsoldStamp;
