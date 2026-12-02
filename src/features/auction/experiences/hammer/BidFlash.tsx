import React from 'react';
import { motion } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { useHammerBus, type StageLayout } from './bus';
import { T } from './choreo';
import { PaddleArt } from './Paddle';
import { Crest, EASE_SNAP, fillOf, fmt, inkOn, useDoneAfter } from './shared';

/** Where the strap lands: the centre fascia band (desk), or over the bid list (phones). */
export function bandStyle(layout: StageLayout): React.CSSProperties {
  if (layout === 'portrait') return { left: '4vw', width: '92vw', top: 'auto', bottom: '13vh', height: '9vh' };
  if (layout === 'short') return { left: '41vw', width: '56vw', top: 'auto', bottom: '20vh', height: '16vh' };
  return {};
}

/**
 * Bid: a flat team-colour strap (crest, team, amount) rises into the centre fascia band on the
 * gavel's tap (180ms) and drops out at 820ms. Burst: already up, text swaps, 600ms.
 * Never covers the face or the plaque. Compact (consoles): a small panel with the 2D gavel tap.
 */
export const HammerBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const { layout } = useHammerBus();
  const isBurst = burst >= 3;
  useDoneAfter(event, isBurst ? T.burstDone : T.bidDone, onDone);
  const team = event.team;
  const fill = fillOf(team);
  const ink = inkOn(fill);

  if (compact) {
    return (
      <div className="hm-ov">
        <motion.div
          className="hm-cmp"
          initial={{ opacity: isBurst ? 1 : 0 }}
          animate={{ opacity: 1, transition: { duration: reduced ? 0.15 : 0.12 } }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
        >
          <motion.span
            style={{ display: 'block', height: 64, width: 38, flex: 'none', transformOrigin: '50% 92%' }}
            initial={reduced ? false : { y: '35%', rotate: 0 }}
            animate={reduced ? undefined : { y: ['35%', '-14%', '0%'], rotate: [0, -7, 0], transition: { duration: 0.24, times: [0, 0.46, 1] } }}
          >
            <PaddleArt team={team} style={{ height: '100%', width: '100%', display: 'block' }} />
          </motion.span>
          <span className="hm-cmp-team">{team?.name ?? 'New bid'}</span>
          <span className="hm-cmp-amt hm-num">{fmt(event.amount)}</span>
        </motion.div>
      </div>
    );
  }

  const total = T.bidDone / 1000;
  const strap = (
    <div className="hm-strap" style={{ background: fill, color: ink }}>
      <Crest team={team} className="hm-strap-crest" keyline />
      <span className="hm-strap-team">{team?.name ?? 'New bid'}</span>
      <span className="hm-strap-amt hm-num">{fmt(event.amount)}</span>
    </div>
  );

  return (
    <div className="hm-ov" data-layout={layout}>
      <motion.div
        className="hm-band"
        style={bandStyle(layout)}
        initial={reduced ? { opacity: 0 } : isBurst ? { opacity: 1, y: '0%' } : { opacity: 0, y: '45%' }}
        animate={
          reduced
            ? { opacity: 1, transition: { duration: 0.15, delay: T.bidTap / 1000 } }
            : isBurst
              ? { opacity: 1, y: '0%' }
              : {
                  opacity: [0, 0, 1, 1, 0],
                  y: ['45%', '45%', '0%', '0%', '45%'],
                  transition: {
                    duration: total,
                    times: [0, T.bidStrapIn / T.bidDone, (T.bidStrapIn + 160) / T.bidDone, T.bidStrapOut / T.bidDone, (T.bidStrapOut + 150) / T.bidDone],
                    ease: [EASE_SNAP, EASE_SNAP, 'linear', [0.55, 0, 1, 0.45]],
                  },
                }
        }
        exit={{ opacity: 0, transition: { duration: 0.08 } }}
      >
        {strap}
      </motion.div>
    </div>
  );
};

export default HammerBidFlash;
