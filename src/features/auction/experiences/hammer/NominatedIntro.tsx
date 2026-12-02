import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { useHammerBus } from './bus';
import { T } from './choreo';
import { bandStyle } from './BidFlash';
import { EASE_SNAP, pad2, useDoneAfter } from './shared';

/**
 * New lot (1000ms). The Stage slides the card onto the rostrum (520ms) and wipes the name in;
 * here only the `LOT 08/42` strap shows in the centre fascia band for 600ms.
 */
export const HammerNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  const { layout } = useHammerBus();
  useDoneAfter(event, T.nomDone, onDone);
  const lot = event.auctionPlayer?.order_index ?? live.auctionPlayers.find(a => a.player_id === event.player.id)?.order_index ?? null;
  const label = lot != null ? `Lot ${pad2(lot)}/${pad2(live.auctionPlayers.length)}` : 'New lot';

  if (compact) {
    return (
      <div className="hm-ov">
        <motion.div
          className="hm-cmp"
          initial={{ opacity: 0, y: reduced ? 0 : 10 }}
          animate={{ opacity: 1, y: 0, transition: { duration: reduced ? 0.15 : 0.2, ease: EASE_SNAP } }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
        >
          <span className="hm-label" style={{ color: 'var(--muted)' }}>
            {label}
          </span>
          <span className="hm-cmp-team">{event.player.full_name}</span>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="hm-ov" data-layout={layout}>
      <motion.div
        className="hm-band"
        style={bandStyle(layout)}
        initial={{ opacity: 0, y: reduced ? 0 : '35%' }}
        animate={
          reduced
            ? { opacity: 1, transition: { duration: 0.15 } }
            : { opacity: [0, 1, 1, 0], y: ['35%', '0%', '0%', '35%'], transition: { duration: 0.75, times: [0, 0.2, 0.8, 1], ease: EASE_SNAP } }
        }
        exit={{ opacity: 0, transition: { duration: 0.08 } }}
      >
        <div className="hm-strap hm-strap-ivory">
          <span className="hm-display hm-num">{label}</span>
        </div>
      </motion.div>
    </div>
  );
};

export default HammerNominatedIntro;
