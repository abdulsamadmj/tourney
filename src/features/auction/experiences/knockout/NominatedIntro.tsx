import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { ZigBox, useAutoDone } from './shared';

function positionLabel(p: string | null | undefined) {
  return (p ?? '').replace(/_/g, '-').toUpperCase();
}

/**
 * Fighter select (spec 5, ~1300ms): letterbox bars pinch in for 300ms, the round card punches in
 * (scale 2 -> 1, steps 4) and cuts out at 700ms while the stage slides the photo in along the slash and
 * wipes the name slab; then BID! flashes once in lime.
 */
export const KnockoutNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, live, onDone, reducedMotion: rm, compact }) => {
  useAutoDone(onDone, 1300);
  const p = event.player;
  const idx = live.auctionPlayers.findIndex(ap => ap.player_id === p.id);
  const round = String(idx >= 0 ? idx + 1 : (live.sold.length + live.unsold.length + 1)).padStart(2, '0');
  return (
    <motion.div
      className={`ko-ov ko-intro ${rm ? 'ko-rm' : ''} ${compact ? 'is-compact' : ''}`}
      initial={rm ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.06 } }}
      transition={{ duration: rm ? 0.15 : 0 }}
      aria-live="polite"
      aria-label={`Round ${round}: ${p.full_name}`}
    >
      {!rm && (
        <>
          <div className="ko-pinch ko-pinch-top" />
          <div className="ko-pinch ko-pinch-bot" />
        </>
      )}
      <div className="ko-in-card">
        <ZigBox fill="#FF2E9D" edges="r" tooth={12} depth={8} strokeWidth={0} className="ko-in-kicker">
          <span>FIGHTER SELECT</span>
        </ZigBox>
        <span className="ko-in-round">ROUND {round}</span>
        <span className="ko-in-who">
          {p.full_name.toUpperCase()} · {positionLabel(p.position)} · OVR {p.rating} · OPENS AT {event.startingBid}
        </span>
      </div>
      {!rm && <div className="ko-in-bid">BID!</div>}
    </motion.div>
  );
};
