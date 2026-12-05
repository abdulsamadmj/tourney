import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, type HTMLMotionProps } from 'motion/react';
import confetti from 'canvas-confetti';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { Digits, EASE_IN, EASE_SNAP, Roundel, fillOf, fmt, inkOn, nameK, splitName, useAutoDone } from './shared';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

const TOTAL_MS = 4500;
/** Beats (s), DIRECTIONS_V2 section 6 "Sold ceremony". */
const B = { rise: 0, stripe: 0.32, photo: 0.5, team: 1.0, price: 1.7, purse: 2.4, drop: 4.05 } as const;

const teamK = (n: string) => (n.length > 17 ? 0.7 : n.length > 13 ? 0.84 : 1);

/** Hero band rect as a clip-path inset, so the colour field grows out of the band. */
function bandInset(root: HTMLElement | null): string {
  const hero = document.querySelector('.hc-stage .hc-hero');
  if (!root || !hero) return 'inset(62% 0% 12% 0%)';
  const r = root.getBoundingClientRect();
  const h = hero.getBoundingClientRect();
  if (!r.height) return 'inset(62% 0% 12% 0%)';
  const top = ((h.top - r.top) / r.height) * 100;
  const bottom = ((r.bottom - h.bottom) / r.height) * 100;
  return `inset(${top.toFixed(2)}% 0% ${bottom.toFixed(2)}% 0%)`;
}

/** Cut in at `at` seconds (no travel). */
const cutAt = (at: number, reduced: boolean) =>
  reduced ? { initial: { opacity: 1 } } : { initial: { opacity: 0 }, animate: { opacity: 1, transition: { delay: at, duration: 0 } } };

/**
 * THE PICK IS IN (4.5s, skippable by the host). The hero band rises to fill the screen in the
 * buyer's colour; a secondary stripe chases across the top; the player cuts in on the left; the
 * team lands on the right; a white band chases in under it carrying the price, then the purse
 * left. Content: player (photo + name), team (crest + name), price, purse left. Nothing else.
 */
export const HomeSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, TOTAL_MS);
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [band, setBand] = useState('inset(62% 0% 12% 0%)');

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const fill = fillOf(team) ?? '#32312F';
  const ink = inkOn(fill);
  const secondary = team?.secondary_color && team.secondary_color !== fill ? team.secondary_color : team?.primary_color ?? fill;
  const player = event.player;
  const { first, last } = splitName(player.full_name);
  const left = walletLeft(team, live.settings?.token_budget_per_team ?? 0);
  const port = typeof window !== 'undefined' && window.innerWidth / Math.max(1, window.innerHeight) < 0.9;

  useLayoutEffect(() => {
    if (!compact) setBand(bandInset(rootRef.current));
  }, [compact]);

  // Confetti: two bursts from the top corners, team primary + secondary + white (≤ 220 particles).
  useEffect(() => {
    if (reduced || compact || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false });
    const colors = [team?.primary_color ?? fill, secondary, '#FFFFFF'];
    const base = { particleCount: 90, spread: 62, startVelocity: 52, ticks: 240, gravity: 1.05, scalar: 1.15, colors, shapes: ['square' as const], flat: true };
    const t = stageTimeout(() => {
      void fire({ ...base, angle: -60, origin: { x: 0.03, y: -0.02 } });
      void fire({ ...base, angle: -120, origin: { x: 0.97, y: -0.02 } });
    }, B.purse * 1000);
    return () => {
      stageClearTimeout(t);
      fire.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (compact) {
    return (
      <motion.div
        className="hc-ov hc-csold"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: 0.15 } }}
        exit={{ opacity: 0, transition: { duration: 0.15 } }}
        style={{ background: fill, color: ink }}
      >
        <div className="hc-csold-name">{player.full_name}</div>
        <div className="hc-csold-team">
          <Roundel team={team} ring className="hc-csold-crest" />
          <span>{team?.name ?? 'Team'}</span>
        </div>
        <div className="hc-csold-price">
          <span className="hc-csold-num">
            {fmt(event.price)}
            <small>TKN</small>
          </span>
          {team && (
            <span className="hc-csold-left">
              <span className="hc-label">Purse left</span>
              <b>{fmt(left)}</b>
            </span>
          )}
        </div>
      </motion.div>
    );
  }

  const field: Pick<HTMLMotionProps<'div'>, 'initial' | 'animate'> = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
    : {
        initial: { clipPath: band },
        animate: {
          clipPath: [band, 'inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 0%)', band],
          transition: { duration: TOTAL_MS / 1000, times: [0, 0.32 / 4.5, B.drop / 4.5, 1], ease: [EASE_SNAP, 'linear', EASE_IN] },
        },
      };
  // Content leaves just before the field drops back to the band.
  const contentOut: Pick<HTMLMotionProps<'div'>, 'animate' | 'transition'> = reduced
    ? {}
    : { animate: { opacity: [1, 1, 0] }, transition: { duration: B.drop + 0.12, times: [0, B.drop / (B.drop + 0.12), 1] } };

  return (
    <motion.div
      ref={rootRef}
      className="hc-ov hc-sold"
      data-layout={port ? 'port' : 'land'}
      initial={false}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      aria-live="assertive"
      aria-label={`${player.full_name} sold to ${team?.name ?? 'team'} for ${event.price}`}
    >
      <motion.div key={band} className="hc-sold-field" style={{ background: fill, color: ink }} {...field}>
        {/* confetti falls behind the type, over the team colour only */}
        <canvas ref={canvasRef} className="hc-sold-confetti" aria-hidden="true" />
        <motion.div className="hc-sold-content" initial={{ opacity: 1 }} {...contentOut}>
          {/* secondary stripe chases across the top and stays */}
          <div
            className={reduced ? 'hc-sold-stripe' : 'hc-sold-stripe hc-chase'}
            style={{ background: secondary, ['--chase-dur' as string]: '300ms', ['--chase-delay' as string]: `${B.stripe * 1000}ms` }}
          />

          {/* player: full-height block on the left, cut in then settle */}
          <motion.div className="hc-sold-photo" {...cutAt(B.photo, reduced)}>
            <motion.div
              className="hc-sold-photo-move"
              initial={reduced ? false : { scale: 1.06 }}
              animate={{ scale: 1, transition: { delay: B.photo, duration: 0.3, ease: EASE_SNAP } }}
            >
              {player.photo_url ? (
                <img src={player.photo_url} alt={player.full_name} draggable={false} />
              ) : (
                <div className="hc-photo-fallback">{(player.full_name || '?').charAt(0)}</div>
              )}
            </motion.div>
            <div className="hc-sold-photo-grade" />
            <div className="hc-sold-name">
              {first && <span className="hc-sold-first">{first}</span>}
              <span className="hc-sold-sur" style={{ ['--k' as string]: nameK(last, 8, 11) }}>
                {last}
              </span>
            </div>
          </motion.div>

          {/* team */}
          <div className="hc-sold-team">
            <motion.span className="hc-sold-label" {...cutAt(B.team, reduced)}>
              Sold to
            </motion.span>
            <motion.div
              className="hc-sold-crest-wrap"
              initial={reduced ? false : { scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1, transition: reduced ? { duration: 0 } : { delay: B.team, duration: 0.2, ease: EASE_SNAP, opacity: { delay: B.team, duration: 0 } } }}
            >
              <Roundel team={team} ring className="hc-sold-crest" />
            </motion.div>
            <motion.span className="hc-sold-teamname" style={{ ['--k' as string]: teamK(team?.name ?? '') }} {...cutAt(B.team + 0.08, reduced)}>
              {team?.name ?? 'Unknown team'}
            </motion.span>
          </div>

          {/* white price band */}
          <div
            className={reduced ? 'hc-sold-price' : 'hc-sold-price hc-chase'}
            style={{ ['--chase-dur' as string]: '240ms', ['--chase-delay' as string]: `${B.price * 1000}ms` }}
          >
            <motion.div
              className="hc-sold-price-num"
              initial={reduced ? false : { scale: 1.2, opacity: 0 }}
              animate={{ scale: 1, opacity: 1, transition: reduced ? { duration: 0 } : { delay: B.price + 0.08, duration: 0.16, ease: EASE_SNAP, opacity: { delay: B.price + 0.08, duration: 0 } } }}
            >
              <Digits value={fmt(event.price)} />
              <span className="hc-sold-unit">TKN</span>
            </motion.div>
            {team && (
              <motion.div className="hc-sold-left" {...cutAt(B.purse, reduced)}>
                <span className="hc-label">Purse left</span>
                <span className="hc-sold-left-num">{fmt(left)}</span>
              </motion.div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </motion.div>
  );
};

export default HomeSoldCeremony;
