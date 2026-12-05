import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { motion, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import confetti from 'canvas-confetti';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { useStageSize } from '../../live/useStageSize';
import { Crest, EASE, EASE_IN, KL_INK, PUNCH, fillOf, fmt, inkOn, splitName, useAutoDone } from './shared';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

const TOTAL_MS = 4500;

/**
 * Signed. A campaign reveal in 4.5s (skippable by the host):
 * 0     two ink blocks meet at the centre line (180ms), black for 80ms
 * 260   they open on a new poster: the team's colour, full screen, the photo block at the left
 * 520   surname punches in across the top right, first name above it
 * 900   "Signed for", crest and team name (40ms stagger)
 * 1500  a white block cuts in across the lower right; the price punches 1.3 → 1 and holds
 * 2000  purse left; 2200 two confetti bursts from the top corners
 * 4000  shutter closes, holds, opens on the stage
 * Content: player (photo + name), team (crest + name), price, purse left. Nothing else.
 */
export const KitSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, TOTAL_MS);
  const ss = useStageSize();
  const [scope, animate] = useAnimate();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const secondary = team?.secondary_color || fill;
  const player = event.player;
  const { first, last } = splitName(player.full_name);
  const left = walletLeft(team, live.settings?.token_budget_per_team ?? 0);
  const price = fmt(event.price);

  useLayoutEffect(() => {
    if (reduced || compact || !scope.current) return;
    const seq: AnimationSequence = [
      ['.kl-s-top', { y: ['-100%', '0%'] }, { duration: 0.18, ease: EASE, at: 0 }],
      ['.kl-s-bot', { y: ['100%', '0%'] }, { duration: 0.18, ease: EASE, at: 0 }],
      ['.kl-s-poster', { opacity: [0, 1] }, { duration: 0.001, at: 0.255 }],
      ['.kl-s-top', { y: ['0%', '-100%'] }, { duration: 0.2, ease: EASE_IN, at: 0.26 }],
      ['.kl-s-bot', { y: ['0%', '100%'] }, { duration: 0.2, ease: EASE_IN, at: 0.26 }],
      ['.kl-s-first', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: 0.52 }],
      ['.kl-s-sur', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: 0.52 }],
      ['.kl-s-signed', { opacity: [0, 1] }, { duration: 0.001, at: 0.9 }],
      ['.kl-s-crest', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: 0.94 }],
      ['.kl-s-team', { scale: [PUNCH, 1], opacity: [0, 1] }, { duration: 0.11, ease: EASE, at: 0.98 }],
      ['.kl-s-price-block', { opacity: [0, 1] }, { duration: 0.001, at: 1.5 }],
      ['.kl-s-price', { scale: [1.3, 1] }, { duration: 0.12, ease: EASE, at: 1.5 }],
      ['.kl-s-purse', { opacity: [0, 1] }, { duration: 0.001, at: 2.0 }],
      ['.kl-s-top', { y: ['-100%', '0%'] }, { duration: 0.18, ease: EASE, at: 4.0 }],
      ['.kl-s-bot', { y: ['100%', '0%'] }, { duration: 0.18, ease: EASE, at: 4.0 }],
      ['.kl-s-poster', { opacity: [1, 0] }, { duration: 0.001, at: 4.26 }],
      ['.kl-s-top', { y: ['0%', '-100%'] }, { duration: 0.24, ease: EASE_IN, at: 4.26 }],
      ['.kl-s-bot', { y: ['0%', '100%'] }, { duration: 0.24, ease: EASE_IN, at: 4.26 }],
    ];
    const ctrl = animate(seq);
    return () => ctrl.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Two bursts from the top corners at 2200ms: team primary, secondary and ink. 200 pieces total.
  useEffect(() => {
    if (reduced || compact || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false });
    const t = stageTimeout(() => {
      const base = {
        particleCount: 100,
        spread: 62,
        startVelocity: 52,
        ticks: 240,
        gravity: 1.05,
        scalar: 1.1,
        shapes: ['square' as const],
        flat: true,
        colors: [team?.primary_color || fill, secondary, KL_INK],
        disableForReducedMotion: true,
      };
      void fire({ ...base, angle: -60 + 360, origin: { x: 0.02, y: -0.02 } });
      void fire({ ...base, angle: 240, origin: { x: 0.98, y: -0.02 } });
    }, 2200);
    return () => {
      stageClearTimeout(t);
      fire.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exit = { opacity: 0, transition: { duration: 0.15 } };

  if (compact) {
    return (
      <motion.div className="kl-ov kl-sc" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.15 } }} exit={exit}>
        <div className="kl-sc-card" style={{ background: fill, color: ink }}>
          <div className="kl-sc-name">
            {first && <span>{first}</span>}
            <b>{last}</b>
          </div>
          <div className="kl-sc-team">
            <Crest team={team} onFill className="kl-sc-crest" />
            <span>{team?.name ?? 'Team'}</span>
          </div>
          <div className="kl-sc-price">
            <b>{price}</b>
            <small>tkn</small>
            {team && <span className="kl-sc-purse">Purse left {fmt(left)}</span>}
          </div>
        </div>
      </motion.div>
    );
  }

  const hide = reduced ? undefined : { opacity: 0 };
  const portrait = ss.orientation === 'portrait';

  return (
    <motion.div
      ref={scope}
      className="kl-ov kl-sold"
      data-orient={portrait ? 'portrait' : 'landscape'}
      initial={reduced ? { opacity: 0 } : false}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={exit}
      aria-live="assertive"
      aria-label={`${player.full_name} signed for ${team?.name ?? 'a team'} for ${price} tokens`}
    >
      <div className="kl-s-poster" style={{ background: fill, color: ink, ...hide }}>
        {/* Confetti falls on the team colour, behind the photo, the name and the price. */}
        <canvas ref={canvasRef} className="kl-s-confetti" aria-hidden="true" />
        <div className="kl-s-photo">
          {player.photo_url ? (
            <img src={player.photo_url} alt={player.full_name} draggable={false} />
          ) : (
            <div className="kl-photo-none">{(player.full_name || '?').charAt(0)}</div>
          )}
        </div>
        <div className="kl-s-right">
          {first && (
            <div className="kl-s-first" style={{ ...hide, originX: 0 } as React.CSSProperties}>
              {first}
            </div>
          )}
          <div className="kl-s-sur" style={{ ...hide, ['--chars' as string]: Math.max(4, last.length) }}>
            {last}
          </div>
          <div className="kl-s-signed" style={hide}>
            Signed for
          </div>
          <div className="kl-s-teamrow">
            <span className="kl-s-crest" style={hide}>
              <Crest team={team} onFill className="kl-s-crestbox" />
            </span>
            <span className="kl-s-team" style={{ ...hide, ['--chars' as string]: Math.max(6, (team?.name ?? '').length) }}>
              {team?.name ?? 'Team'}
            </span>
          </div>
        </div>
        <div className="kl-s-price-block" style={hide}>
          <span className="kl-s-price" style={{ ['--digits' as string]: price.length }}>
            {price}
          </span>
          <span className="kl-s-unit">tkn</span>
          {team && (
            <span className="kl-s-purse" style={hide}>
              <span className="kl-s-purse-label">Purse left</span>
              <b>{fmt(left)}</b>
            </span>
          )}
        </div>
      </div>
      {!reduced && (
        <>
          <div className="kl-s-top" style={{ transform: 'translateY(-100%)' }} />
          <div className="kl-s-bot" style={{ transform: 'translateY(100%)' }} />
        </>
      )}
    </motion.div>
  );
};

export default KitSoldCeremony;
