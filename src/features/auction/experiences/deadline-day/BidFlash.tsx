import React, { useLayoutEffect, useState } from 'react';
import { motion, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { EASE_IN, EASE_OVER, EASE_SNAP, Plate, Shield, fillOf, fmt, inkOn, useAutoDone } from './shared';

const HIDE_LEFT = 'translateX(-135%)';
const CLIP_HIDDEN = 'inset(-10% 100% -10% 0%)';
const CLIP_SHOWN = 'inset(-10% -5% -10% 0%)';

/** Team-name size step so it stays on one line inside the column. */
const nameK = (n: string) => (n.length > 16 ? 0.68 : n.length > 12 ? 0.8 : 1);

/**
 * Deadline Day bid flash. A sheared slab in the bidding team's colour covers the bid column only
 * (never the name block or the face), carrying crest + team name and the amount as the loudest
 * element; nothing else. Burst (>= 3 bids in 2s) keeps the same layout without the entry beat.
 * On phone it replaces the leader plate and bid list exactly; in consoles it is a compact strap.
 */
export const DeadlineBidFlash: React.FC<OverlayProps<BidEvent>> = ({
  event,
  onDone,
  reducedMotion: reduced,
  compact,
  burst = 1,
}) => {
  const isBurst = burst >= 3;
  const total = compact ? 1200 : isBurst ? 620 : 1150;
  useAutoDone(onDone, total);
  const [scope, animate] = useAnimate();
  const [band, setBand] = useState<{ top: number; height: number } | null>(null);

  const team = event.team;
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const name = team?.name ?? 'New bid';

  // Phone: sit exactly over the leader plate + bid list (measured from the Stage).
  useLayoutEffect(() => {
    if (compact) return;
    const root = scope.current as HTMLElement | null;
    if (!root) return;
    const r = root.getBoundingClientRect();
    if (!r.height || r.width / r.height > 0.8) return;
    const lead = document.querySelector('.dd-p-leader');
    const stream = document.querySelector('.dd-p-stream');
    if (!lead || !stream) return;
    const a = lead.getBoundingClientRect();
    const b = stream.getBoundingClientRect();
    setBand({ top: a.top - r.top, height: Math.max(120, b.bottom - a.top) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (reduced) return;
    let seq: AnimationSequence;
    if (compact) {
      seq = [
        ['.dd-slab-move', { x: ['-120%', '0%'] }, { duration: 0.18, ease: EASE_SNAP, at: 0 }],
        ['.dd-cflash-in', { clipPath: [CLIP_HIDDEN, CLIP_SHOWN] }, { duration: 0.18, ease: EASE_SNAP, at: 0.08 }],
        ['.dd-cflash-value', { scale: [1.25, 1] }, { duration: 0.22, ease: EASE_OVER, at: 0.12 }],
        ['.dd-cflash', { clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'] }, { duration: 0.2, ease: EASE_IN, at: 0.96 }],
      ];
    } else if (isBurst) {
      seq = [
        ['.dd-slab-move', { x: ['-22%', '0%'] }, { duration: 0.07, ease: EASE_SNAP, at: 0 }],
        ['.dd-slab-wmove', { x: ['-22%', '0%'] }, { duration: 0.07, ease: EASE_SNAP, at: 0.02 }],
        ['.dd-slab-num', { scale: [1.14, 1] }, { duration: 0.14, ease: EASE_OVER, at: 0 }],
        ['.dd-slab-content', { clipPath: [CLIP_SHOWN, 'inset(-10% -5% -10% 100%)'] }, { duration: 0.1, ease: EASE_IN, at: 0.42 }],
        ['.dd-slab', { clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'] }, { duration: 0.12, ease: EASE_IN, at: 0.44 }],
        ['.dd-slab-white', { opacity: [1, 0] }, { duration: 0.06, at: 0.5 }],
      ];
    } else {
      seq = [
        ['.dd-slab-move', { x: ['-135%', '0%'] }, { duration: 0.18, ease: EASE_SNAP, at: 0 }],
        ['.dd-slab-wmove', { x: ['-135%', '0%'] }, { duration: 0.18, ease: EASE_SNAP, at: 0.04 }],
        ['.dd-slab-team', { clipPath: [CLIP_HIDDEN, CLIP_SHOWN] }, { duration: 0.16, ease: EASE_SNAP, at: 0.08 }],
        ['.dd-slab-crest', { scale: [0.6, 1] }, { duration: 0.16, ease: EASE_OVER, at: 0.08 }],
        ['.dd-slab-num', { scale: [1.35, 1], opacity: [0, 1] }, { duration: 0.2, ease: EASE_OVER, at: 0.1 }],
        ['.dd-slab-content', { clipPath: [CLIP_SHOWN, 'inset(-10% -5% -10% 100%)'] }, { duration: 0.14, ease: EASE_IN, at: 0.8 }],
        ['.dd-slab', { clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'] }, { duration: 0.18, ease: EASE_IN, at: 0.84 }],
        ['.dd-slab-white', { opacity: [1, 0] }, { duration: 0.08, at: 0.96 }],
      ];
    }
    const ctrl = animate(seq);
    return () => ctrl.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fadeIn = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
    : { initial: false as const };
  // Interrupt: the next slab covers this one, then it cuts.
  const exit = reduced ? { opacity: 0, transition: { duration: 0.15 } } : { opacity: 0, transition: { delay: 0.11, duration: 0.02 } };

  if (compact) {
    return (
      <motion.div ref={scope} className="dd-ov" {...fadeIn} exit={exit}>
        <div className="dd-cflash">
          <div className="dd-slab-move" style={reduced ? undefined : { transform: 'translateX(-120%)' }}>
            <div className="dd-slab" style={{ background: fill }} />
          </div>
          <div className="dd-cflash-in" style={{ color: ink, clipPath: reduced ? undefined : CLIP_HIDDEN }}>
            <Shield team={team} keyline style={{ height: '1.9em', width: 'auto', flex: 'none' }} />
            <span className="dd-cflash-name">{name}</span>
            <span className="dd-cflash-value">
              {fmt(event.amount)}
              <small>tkn</small>
            </span>
          </div>
        </div>
      </motion.div>
    );
  }

  const hidden = reduced || isBurst ? undefined : { transform: HIDE_LEFT };
  return (
    <motion.div ref={scope} className="dd-ov" {...fadeIn} exit={exit} aria-live="polite">
      <div
        className="dd-slab-wrap"
        data-band={band ? '' : undefined}
        style={band ? { top: band.top, height: band.height, bottom: 'auto' } : undefined}
      >
        <div className="dd-slab-wmove" style={hidden}>
          <div className="dd-slab-white" />
        </div>
        <div className="dd-slab-move" style={hidden}>
          <div className="dd-slab" style={{ background: fill }} />
        </div>
        <div className="dd-slab-content" style={{ color: ink }}>
          <div className="dd-slab-team" style={reduced || isBurst ? undefined : { clipPath: CLIP_HIDDEN }}>
            <Shield team={team} keyline className="dd-slab-crest" />
            <span className="dd-slab-name" style={{ ['--dd-k' as string]: nameK(name) }}>
              {name}
            </span>
          </div>
          <div className="dd-slab-amount">
            <span className="dd-slab-num" style={reduced || isBurst ? undefined : { opacity: 0 }}>
              {fmt(event.amount)}
            </span>
            <span className="dd-slab-unit">TKN</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
};

export default DeadlineBidFlash;
