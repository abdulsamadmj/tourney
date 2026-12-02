import React, { useLayoutEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { motion, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { Crest, FL_INK, EASE_IN, EASE_OUT, EASE_SNAP, FitLine, alpha, fillOf, fmt, splitName, useAutoDone } from './shared';

const TOTAL_MS = 4600;

/** Crossed beams: corner (0 = left edge of the right half, 1 = right edge), resting angle, colour slot. */
const CROSS = [
  { corner: 0, rot: -34, slot: 'p' as const, w: 34 },
  { corner: 0, rot: -20, slot: 's' as const, w: 26 },
  { corner: 1, rot: 34, slot: 'p' as const, w: 34 },
  { corner: 1, rot: 20, slot: 's' as const, w: 26 },
];

/**
 * Sold (4600ms, skippable by the host):
 * 0     blackout: everything except the photo fades to the ground (200ms)
 * 250   the photo glides to the left half at 1.08; the name rises on its lower edge
 * 800   four beams in the team's two colours swing down from the top corners and cross
 * 1300  SOLD TO, crest, team name rise into the crossed beams
 * 1900  the price lands (1.35 → 1 in 180ms, one white frame) and holds, static, to 4100
 * 2400  purse left; two confetti bursts fall through the beams
 * 4100  lights up: the ceremony fades (500ms) onto the already-updated stage
 * Content: player (photo + name), team (crest + name), price, the team's purse left. Nothing else.
 */
export const FloodlitSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, TOTAL_MS);
  const [scope, animate] = useAnimate();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const fill = fillOf(team);
  const secondary = team?.secondary_color || fill;
  const player = event.player;
  const { first, last } = splitName(player.full_name);
  const left = walletLeft(team, live.settings?.token_budget_per_team ?? 0);
  const teamName = team?.name ?? 'Unknown team';

  useLayoutEffect(() => {
    if (reduced) return;
    const root = scope.current as HTMLElement | null;
    // FLIP the photo from where the Stage shows it to the left half.
    let from = { x: 0, y: 0, s: 1 };
    const src = document.querySelector('[data-fl-photo]');
    const dst = root?.querySelector('.fl-sold-photo');
    if (!compact && src && dst) {
      const a = src.getBoundingClientRect();
      const b = dst.getBoundingClientRect();
      if (a.width && b.width) {
        from = {
          x: a.left + a.width / 2 - (b.left + b.width / 2),
          y: a.top + a.height / 2 - (b.top + b.height / 2),
          s: a.height / b.height,
        };
      }
    }
    const seq: AnimationSequence = [
      ['.fl-sold-black', { opacity: [0, 1] }, { duration: 0.2, at: 0 }],
      ['.fl-sold-photo', { x: [from.x, from.x], y: [from.y, from.y], scale: [from.s, from.s], opacity: [1, 1] }, { duration: 0.01, at: 0 }],
      ['.fl-sold-photo', { x: [from.x, 0], y: [from.y, 0], scale: [from.s, 1.08] }, { duration: 0.5, ease: EASE_SNAP, at: 0.25 }],
      ['.fl-sold-first', { opacity: [0, 1], y: ['0.5em', '0em'] }, { duration: 0.3, ease: EASE_SNAP, at: 0.55 }],
      ['.fl-sold-sur', { opacity: [0, 1], y: ['0.3em', '0em'] }, { duration: 0.32, ease: EASE_SNAP, at: 0.62 }],
      ...CROSS.map(
        (b, i) =>
          [
            `.fl-cross-${i}`,
            { rotate: [b.corner === 0 ? -84 : 84, b.rot], opacity: [1, 1] },
            { duration: 0.42, ease: EASE_OUT, at: 0.8 + i * 0.07 },
          ] as AnimationSequence[number]
      ),
      ['.fl-sold-to', { opacity: [0, 1], y: ['1em', '0em'] }, { duration: 0.26, ease: EASE_SNAP, at: 1.3 }],
      ['.fl-sold-crest', { opacity: [0, 1], y: ['8%', '0%'] }, { duration: 0.26, ease: EASE_SNAP, at: 1.36 }],
      ['.fl-sold-team', { opacity: [0, 1], y: ['0.3em', '0em'] }, { duration: 0.26, ease: EASE_SNAP, at: 1.44 }],
      ['.fl-sold-price', { opacity: [0, 1], scale: [1.35, 1] }, { duration: 0.18, ease: EASE_OUT, at: 1.9 }],
      ['.fl-sold-price-white', { opacity: [1, 1, 0] }, { duration: 0.24, times: [0, 0.7, 1], at: 1.9 }],
      ['.fl-sold-purse', { opacity: [0, 1], y: ['0.6em', '0em'] }, { duration: 0.24, ease: EASE_SNAP, at: 2.4 }],
      ['.fl-sold', { opacity: [1, 0] }, { duration: 0.5, ease: EASE_IN, at: 4.1 }],
    ];
    const ctrl = animate(seq);

    // Confetti: two bursts falling from the top through the beams. Team colours + ink only.
    let t1 = 0;
    let t2 = 0;
    const cv = canvasRef.current;
    let fire: confetti.CreateTypes | null = null;
    if (cv) {
      fire = confetti.create(cv, { resize: true, useWorker: false });
      // Falls from the top of the beams, behind the type. Portrait: the beams sit under the photo.
      const r = cv.getBoundingClientRect();
      const portrait = r.height > r.width;
      const base = {
        colors: [fill, secondary, FL_INK],
        shapes: ['square' as const],
        flat: true,
        gravity: 0.9,
        drift: 0,
        ticks: 300,
        startVelocity: compact ? 12 : 18,
        spread: 150,
        angle: 270,
        scalar: compact ? 0.9 : portrait ? 1.1 : 1.5,
        disableForReducedMotion: true,
      };
      const y = portrait ? 0.42 : -0.04;
      const xs = compact || portrait ? [0.3, 0.72] : [0.64, 0.9];
      const n = compact ? 36 : 90;
      t1 = window.setTimeout(() => void fire?.({ ...base, particleCount: n, origin: { x: xs[0], y } }), 2400);
      t2 = window.setTimeout(() => void fire?.({ ...base, particleCount: n, origin: { x: xs[1], y } }), 2560);
    }
    return () => {
      ctrl.stop();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      fire?.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hide = (s: React.CSSProperties) => (reduced ? undefined : s);
  const price = fmt(event.price);

  return (
    <motion.div
      ref={scope}
      className="fl-ov fl-sold"
      data-compact={compact ? '' : undefined}
      initial={reduced ? { opacity: 0 } : false}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      aria-live="assertive"
      aria-label={`${player.full_name} sold to ${teamName} for ${price} tokens`}
    >
      <span className="fl-sold-black" style={hide({ opacity: 0 })} />

      {/* crossed beams over the right half */}
      <div className="fl-cross" aria-hidden="true">
        {CROSS.map((b, i) => (
          <span
            key={i}
            className={`fl-cross-pivot fl-cross-${i}`}
            style={{
              left: `${b.corner * 100 - b.w / 2}%`,
              width: `${b.w}%`,
              transform: `rotate(${b.rot}deg)`,
              ...hide({ opacity: 0 }),
            }}
          >
            <i className="fl-beam" style={{ ['--fl-beam-c' as string]: alpha(b.slot === 'p' ? fill : secondary, b.slot === 'p' ? 0.3 : 0.42) }} />
          </span>
        ))}
      </div>

      <canvas ref={canvasRef} className="fl-sold-confetti" aria-hidden="true" />

      <div className="fl-sold-left">
        <div className="fl-sold-photo" style={hide({ opacity: 0 })}>
          {player.photo_url ? (
            <img src={player.photo_url} alt={player.full_name} draggable={false} />
          ) : (
            <div className="fl-photo-none">{(player.full_name || '?').charAt(0)}</div>
          )}
          <span className="fl-sold-photo-fade" />
        </div>
        <div className="fl-sold-name">
          {first && (
            <div className="fl-sold-first" style={hide({ opacity: 0 })}>
              {first}
            </div>
          )}
          <div className="fl-sold-sur" style={hide({ opacity: 0 })}>
            <FitLine min={0.58} fitKey={last}>
              {last}
            </FitLine>
          </div>
        </div>
      </div>

      <div className="fl-sold-right">
        <div className="fl-label fl-sold-to" style={hide({ opacity: 0 })}>
          Sold to
        </div>
        <Crest team={team} className="fl-sold-crest" style={hide({ opacity: 0 })} />
        <div className="fl-sold-team" style={hide({ opacity: 0 })}>
          <FitLine min={0.5} fitKey={teamName}>
            {teamName}
          </FitLine>
        </div>
        <div className="fl-sold-price" style={hide({ opacity: 0 })}>
          <span className="fl-sold-price-num">
            {price}
            {!reduced && (
              <span className="fl-sold-price-white" aria-hidden="true" style={{ opacity: 0 }}>
                {price}
              </span>
            )}
          </span>
          <span className="fl-sold-unit">TKN</span>
        </div>
        {team && (
          <div className="fl-sold-purse" style={hide({ opacity: 0 })}>
            <span className="fl-label">Purse left</span> <b>{fmt(left)}</b>
          </div>
        )}
      </div>
    </motion.div>
  );
};

export default FloodlitSoldCeremony;
