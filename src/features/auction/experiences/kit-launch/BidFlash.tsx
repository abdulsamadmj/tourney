import React, { useLayoutEffect, useRef, useState } from 'react';
import { motion, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { Crest, EASE, EASE_IN, OPEN, PUNCH, SHUT, fillOf, fmt, inkOn, useAutoDone } from './shared';
import { stageNow } from '../../live/stageClock';

/** A shutter is open until this time (ms): a bid landing before then cuts the open block over. */
let openUntil = 0;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The left column's stream + purse area, from the column edge to the photo's edge and the screen's foot. */
function measureZone(root: HTMLElement): Box | null {
  const r = root.getBoundingClientRect();
  const col = document.querySelector('.kl-left');
  const zone = document.querySelector('[data-kl-zone]');
  if (!col || !zone || !r.height) return null;
  const c = col.getBoundingClientRect();
  let top = zone.getBoundingClientRect().top;
  // Too little room (small screens hide the stream): take the leader row too, never the bid.
  if (c.bottom - top < r.height * 0.16) {
    const lead = document.querySelector('[data-kl-leader]');
    if (lead) top = lead.getBoundingClientRect().top;
  }
  return { left: c.left - r.left, top: top - r.top, width: c.width, height: c.bottom - top };
}

/**
 * Kit Launch bid: a block in the bidder's colour opens from its centre line over the stream and
 * purses (never the bid, the timer or the photo), carrying crest, team name and amount, each
 * arriving by punch. Burst bids skip the block: the Stage plays the value punch and leader cut.
 */
export const KitBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const isBurst = burst >= 3 && !compact;
  const total = isBurst ? 600 : 920;
  useAutoDone(onDone, total);
  const [scope, animate] = useAnimate();
  const [box, setBox] = useState<Box | null>(null);
  const cut = useRef(stageNow() < openUntil);

  const team = event.team;
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const name = team?.name ?? 'New bid';

  useLayoutEffect(() => {
    if (isBurst) return;
    if (!compact && scope.current) setBox(measureZone(scope.current as HTMLElement));
    openUntil = stageNow() + 760;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (isBurst || reduced || !scope.current) return;
    if (!compact && !box) return;
    const enter = cut.current ? 0 : 0.09;
    const seq: AnimationSequence = [
      ['.kl-flash-block', { clipPath: [cut.current ? OPEN : SHUT, OPEN] }, { duration: cut.current ? 0.001 : 0.15, ease: EASE, at: 0 }],
      ['.kl-flash-crest', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: enter }],
      ['.kl-flash-name', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: enter + 0.04 }],
      ['.kl-flash-amt', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: enter + 0.08 }],
      ['.kl-flash-block', { clipPath: [OPEN, SHUT] }, { duration: 0.15, ease: EASE_IN, at: 0.76 }],
    ];
    const ctrl = animate(seq);
    return () => ctrl.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box]);

  // Burst: no block. The Stage already shows the cut value, the new leader and the ×n counter.
  if (isBurst) return <div ref={scope} className="kl-ov" aria-live="polite" aria-label={`${name} ${event.amount}`} />;

  const pre = reduced ? undefined : { opacity: 0 };
  const motionProps = reduced
    ? {
        initial: { opacity: 0 },
        animate: { opacity: [0, 1, 1, 0], transition: { duration: 0.9, times: [0, 0.17, 0.83, 1] } },
        exit: { opacity: 0, transition: { duration: 0.08 } },
      }
    : { initial: false as const, exit: { opacity: 0, transition: { delay: 0.03, duration: 0.01 } } };

  const content = (
    <div className="kl-flash-block" style={{ background: fill, color: ink, clipPath: reduced ? undefined : cut.current ? OPEN : SHUT }}>
      <div className="kl-flash-in">
        <span className="kl-flash-crest" style={pre}>
          <Crest team={team} onFill className="kl-flash-crestbox" />
        </span>
        <div className="kl-flash-text">
          <span className="kl-flash-name" style={{ ...pre, ['--chars' as string]: Math.max(6, name.length) }}>
            {name}
          </span>
          <span className="kl-flash-amt" style={pre}>
            {fmt(event.amount)}
            <small>tkn</small>
          </span>
        </div>
      </div>
    </div>
  );

  if (compact) {
    return (
      <motion.div ref={scope} className="kl-ov kl-flash kl-flash--compact" {...motionProps} aria-live="polite">
        {content}
      </motion.div>
    );
  }

  return (
    <motion.div ref={scope} className="kl-ov" {...motionProps} aria-live="polite">
      {box && (
        <div className="kl-flash" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
          {content}
        </div>
      )}
    </motion.div>
  );
};

export default KitBidFlash;
