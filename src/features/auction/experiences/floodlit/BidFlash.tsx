import React, { useLayoutEffect, useState } from 'react';
import { motion, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { Crest, EASE_IN, EASE_SNAP, FitLine, T, alpha, fillOf, fmt, useAutoDone } from './shared';

interface Zone {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Floodlit bid flash (1200ms): the lights over the stream column cut, one wide beam in the
 * bidder's colour swings in over that column only (never the photo or the hero bid), carrying
 * crest, team name and amount. Then it swings out to the right and the stream is back.
 * Burst (>= 3 bids in 2s): no beam at all; the Stage plays the value step, stream shift and
 * leader swap and shows the ×n counter (600ms).
 */
export const FloodlitBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const isBurst = burst >= 3 && !compact;
  /** A bid that interrupts a running flash keeps the beam where it is (no swing-in). */
  const interrupt = burst === 2;
  const total = isBurst ? 600 : T.total * 1000;
  useAutoDone(onDone, total);
  const [scope, animate] = useAnimate();
  const [zone, setZone] = useState<Zone | null>(null);

  const team = event.team;
  const fill = fillOf(team);
  const name = team?.name ?? 'New bid';

  // Sit exactly over the Stage's stream column (desk), or from the stream down (phone).
  useLayoutEffect(() => {
    if (compact || isBurst) return;
    const root = scope.current as HTMLElement | null;
    const el = document.querySelector('[data-fl-zone="flash"]');
    if (!root || !el) return;
    const r = root.getBoundingClientRect();
    const z = el.getBoundingClientRect();
    if (!z.width || !z.height) return;
    const phone = document.querySelector('.fl-stage[data-layout="phone"]');
    setZone({
      left: z.left - r.left,
      top: z.top - r.top,
      width: z.width,
      height: phone ? r.bottom - z.top : z.height,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (reduced || isBurst) return;
    const out = T.beamOut;
    const seq: AnimationSequence = interrupt
      ? [
          ['.fl-flash-dark', { opacity: [1, 1] }, { duration: 0.01, at: 0 }],
          ['.fl-flash-content', { opacity: [0, 1] }, { duration: 0.08, at: 0 }],
          ['.fl-flash-num', { y: ['0.3em', '0em'], scale: [1.08, 1] }, { duration: 0.24, ease: EASE_SNAP, at: 0.02 }],
        ]
      : [
          ['.fl-flash-dark', { opacity: [0, 1] }, { duration: T.cut, at: 0 }],
          ['.fl-flash-pivot', { rotate: [18, 0], opacity: [0, 1] }, { duration: 0.28, ease: EASE_SNAP, at: T.cut }],
          ['.fl-flash-content', { opacity: [0, 1], y: ['4%', '0%'] }, { duration: 0.24, ease: EASE_SNAP, at: T.value }],
        ];
    seq.push(
      ['.fl-flash-content', { opacity: [1, 0] }, { duration: 0.16, ease: EASE_IN, at: out }],
      ['.fl-flash-pivot', { rotate: [0, -14], opacity: [1, 0] }, { duration: 0.24, ease: EASE_IN, at: out }],
      ['.fl-flash-dark', { opacity: [1, 0] }, { duration: 0.3, at: out + 0.1 }]
    );
    const ctrl = animate(seq);
    return () => ctrl.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exit = { opacity: 0, transition: { duration: reduced ? 0.15 : 0.08 } };

  if (isBurst) return <motion.div ref={scope} className="fl-ov" exit={exit} aria-live="polite" aria-label={`${name} ${event.amount}`} />;

  const hidden = (s: React.CSSProperties) => (reduced || interrupt ? undefined : s);
  const body = (
    <>
      <span className="fl-flash-dark" style={hidden({ opacity: 0 })} />
      <span className="fl-flash-pivot" style={hidden({ opacity: 0 })}>
        <i className="fl-flash-beam" style={{ background: alpha(fill, 0.28) }} />
      </span>
      <div className="fl-flash-content" style={hidden({ opacity: 0 })}>
        <Crest team={team} className="fl-flash-crest" />
        <div className="fl-flash-name">
          <FitLine min={0.55} fitKey={name}>
            {name}
          </FitLine>
        </div>
        <div className="fl-flash-num">
          {fmt(event.amount)}
          <small>TKN</small>
        </div>
      </div>
    </>
  );

  return (
    <motion.div
      ref={scope}
      className="fl-ov"
      initial={reduced ? { opacity: 0 } : false}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={exit}
      aria-live="polite"
    >
      <div
        className="fl-flash"
        data-compact={compact ? '' : undefined}
        style={zone && !compact ? { left: zone.left, top: zone.top, width: zone.width, height: zone.height } : undefined}
      >
        {body}
      </div>
    </motion.div>
  );
};

export default FloodlitBidFlash;
