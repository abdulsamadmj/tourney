import React, { useLayoutEffect, useRef, useState } from 'react';
import { motion, type HTMLMotionProps } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { EASE_IN, EASE_SNAP, Roundel, T, fillOf, fmt, inkOn, useAutoDone } from './shared';
import { stageNow } from '../../live/stageClock';

/** Mount time of the last full-stage flash, so an interrupting bid keeps the band up. */
let lastFlashAt = 0;

interface Geo {
  top: number;
  height: number;
  /** 'up': grows from the hero band's top edge (landscape). 'down': from its bottom edge (portrait). */
  dir: 'up' | 'down';
}

/** Where the raised band may go: above the hero band, stopping clear of the chin. */
function measure(root: HTMLElement): Geo | null {
  const r = root.getBoundingClientRect();
  const hero = document.querySelector('.hc-stage .hc-hero');
  const stage = document.querySelector('.hc-stage');
  if (!hero || !stage || !r.height) return null;
  const h = hero.getBoundingClientRect();
  const H = r.height;
  if (stage.getAttribute('data-layout') === 'port') {
    const top = h.bottom - r.top;
    return { top, height: Math.max(0, Math.min(H * 0.24, H - top)), dir: 'down' };
  }
  const heroTop = h.top - r.top;
  let raise = H * 0.2;
  const img = document.querySelector('.hc-stage .hc-photo img');
  if (img) {
    const p = img.getBoundingClientRect();
    // Portraits are cropped to the face: the chin sits near 70% of the frame height.
    const chin = p.top - r.top + p.height * 0.7;
    raise = Math.min(raise, heroTop - chin - H * 0.015);
  }
  raise = Math.max(H * 0.1, raise);
  return { top: heroTop - raise, height: raise, dir: 'up' };
}

const teamK = (n: string) => (n.length > 17 ? 0.68 : n.length > 13 ? 0.82 : 1);

/**
 * Bid flash: the hero band grows upward (never to the face) in the old colour, the bidder's colour
 * chases across it in 12 steps carrying crest + team name, holds, and settles. The amount is the
 * hero number just below (the Stage cuts it). Burst: the Stage's chase only.
 */
export const HomeBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const isBurst = burst >= 3;
  useAutoDone(onDone, compact ? 1300 : isBurst ? T.burst : T.done);
  const ref = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo | null>(null);
  const [keepUp] = useState(() => {
    const now = stageNow();
    const up = now - lastFlashAt < T.settle + 200;
    if (!compact && !isBurst) lastFlashAt = now;
    return up;
  });

  const team = event.team;
  const fill = fillOf(team) ?? 'var(--surface-2)';
  const ink = inkOn(fillOf(team));
  const prevFill = fillOf(event.previousTeam) ?? 'var(--surface-2)';
  const name = team?.name ?? 'New bid';

  useLayoutEffect(() => {
    if (compact || isBurst || !ref.current) return;
    setGeo(measure(ref.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Interrupt: cut at once. A following full flash re-mounts with the band already up (keepUp),
  // and a burst flash has no band, so nothing stale may linger.
  const exit = reduced ? { opacity: 0, transition: { duration: 0.15 } } : { opacity: 0, transition: { duration: 0 } };

  if (compact) {
    return (
      <motion.div
        className="hc-ov hc-cflash-wrap"
        initial={reduced ? { opacity: 0 } : false}
        animate={{ opacity: 1, transition: { duration: 0.15 } }}
        exit={exit}
        aria-live="polite"
      >
        <div className="hc-cflash">
          <div className="hc-fill-l" style={{ background: prevFill }} />
          <div className={reduced ? 'hc-fill-l hc-xfade' : 'hc-fill-l hc-chase'} style={{ background: fill, ['--chase-delay' as string]: '0ms' }}>
            <div className="hc-cflash-in" style={{ color: ink }}>
              <Roundel team={team} ring className="hc-cflash-crest" />
              <span className="hc-cflash-name">{name}</span>
              <span className="hc-cflash-amt">
                {fmt(event.amount)}
                <small> TKN</small>
              </span>
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  if (isBurst) return <div ref={ref} className="hc-ov" aria-live="polite" aria-label={`${name} ${event.amount}`} />;

  const up = geo?.dir !== 'down';
  // 0-160 rise · 60-420 chase · hold · 800-1000 settle (timings in s, relative to a 1.0s clip)
  type Anim = Pick<HTMLMotionProps<'div'>, 'initial' | 'animate'>;
  const grow: Anim = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: [0, 1, 1, 0], transition: { duration: 1.0, times: [0, 0.15, 0.85, 1] } } }
    : {
        initial: { scaleY: keepUp ? 1 : 0 },
        animate: {
          scaleY: keepUp ? [1, 1, 0] : [0, 1, 1, 0],
          transition: keepUp
            ? { duration: 1.0, times: [0, 0.8, 1], ease: ['linear', EASE_IN] }
            : { duration: 1.0, times: [0, 0.16, 0.8, 1], ease: [EASE_SNAP, 'linear', EASE_IN] },
        },
      };
  const content: Anim = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: [0, 1, 1, 0], transition: { duration: 1.0, times: [0, 0.15, 0.85, 1] } } }
    : { initial: { opacity: 1 }, animate: { opacity: [1, 1, 0], transition: { duration: 0.92, times: [0, 0.87, 1] } } };

  return (
    <motion.div ref={ref} className="hc-ov" initial={false} exit={exit} aria-live="polite" aria-label={`${name} bids ${event.amount}`}>
      {geo && geo.height > 0 && (
        <div className="hc-raise" data-dir={up ? 'up' : 'down'} style={up ? { top: geo.top, height: geo.height + 2 } : { top: geo.top - 2, height: geo.height + 2 }}>
          <motion.div className="hc-raise-grow" style={{ originY: up ? 1 : 0 }} {...grow}>
            {!reduced && <div className="hc-fill-l" style={{ background: prevFill }} />}
            <div className={reduced ? 'hc-fill-l' : 'hc-fill-l hc-chase'} style={{ background: fill }} />
          </motion.div>
          <motion.div className={reduced ? 'hc-raise-in' : 'hc-raise-in hc-chase'} style={{ color: ink }} {...content}>
            <Roundel team={team} ring className="hc-raise-crest" />
            <span className="hc-raise-name" style={{ ['--k' as string]: teamK(name) }}>
              {name}
            </span>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
};

export default HomeBidFlash;
