import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, stagger, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import confetti from 'canvas-confetti';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { Chip, EASE_IN, SNAP, fillOf, fmt, glue, inkOn, nameK, splitName, useAutoDone } from './shared';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

const TOTAL_MS = 4400;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rect of a stage anchor relative to `root` (null when the stage has none, e.g. in a console). */
function anchorRect(sel: string, root: HTMLElement): Rect | null {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return null;
  const a = el.getBoundingClientRect();
  const r = root.getBoundingClientRect();
  if (!a.width || !a.height) return null;
  return { x: a.left - r.left, y: a.top - r.top, w: a.width, h: a.height };
}

/** Layout box of `el` inside its offset parent (ignores transforms). */
const boxOf = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });

/**
 * One digit column of the price: spins up from 0 through a full turn and locks on its digit.
 * Spinning digit columns are allowed here only (spec §4).
 */
const SpinDigit: React.FC<{ d: number; lockAt: number; start: number; reduced: boolean }> = ({ d, lockAt, start, reduced }) => {
  const strip = reduced ? [d] : [...Array.from({ length: 10 }, (_, i) => i), ...Array.from({ length: d + 1 }, (_, i) => i)];
  return (
    <span className="pw-spin" aria-hidden="true">
      <motion.span
        className="pw-spin-strip"
        initial={reduced ? false : { y: '0em' }}
        animate={reduced ? undefined : { y: `-${strip.length - 1}em` }}
        transition={{ delay: start, duration: lockAt - start, ease: [0.2, 0.6, 0.35, 1] }}
      >
        {strip.map((n, i) => (
          <span key={i}>{n}</span>
        ))}
      </motion.span>
    </span>
  );
};

/**
 * SOLD (4400ms, skippable by the host).
 * 0     tower rows 2-5, purses, header and telemetry roll down and out (Stage)
 * 300   the leader tower row grows into a team-colour panel on the left 46% (scaleX, then scaleY)
 * 620   SOLD, crest chip, team name roll in from below (60ms stagger)
 * 900   the photo cell expands to the right 54%, full height; the name rolls in on its lower edge
 * 1500  a white cell rises across the bottom; the price digits spin and lock left to right
 * 1900  last digit locks with the red rule flashing; price static from here (2100ms)
 * 2300  PURSE LEFT rolls in; confetti from the bottom corners (team colours + ink, flat squares)
 * 4000  everything rolls up and out while the stage cells roll back in from below
 */
export const PitWallSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, TOTAL_MS);
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(reduced || Boolean(compact));

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const secondary = team?.secondary_color || fill;
  const player = event.player;
  const { first, last } = splitName(player.full_name);
  const left = walletLeft(team, live.settings?.token_budget_per_team ?? 0);
  const price = fmt(event.price);
  const digits = price.split('');
  const nDigits = digits.filter(c => /\d/.test(c)).length;

  useLayoutEffect(() => {
    if (reduced || compact) return;
    const root = scope.current;
    if (!root) return;
    const panel = root.querySelector('.pw-sold-panel') as HTMLElement;
    const photo = root.querySelector('.pw-sold-photo') as HTMLElement;
    const P = boxOf(panel);
    const F = boxOf(photo);
    const rowRaw = anchorRect('.pw-stage [data-pw-anchor="top-row"] .pw-trow-line', root);
    const cell = anchorRect('.pw-stage [data-pw-anchor="photo"]', root) ?? { x: F.x + F.w * 0.2, y: F.y + F.h * 0.1, w: F.w * 0.8, h: F.h * 0.6 };
    // The tower row must sit inside the panel's box (it does on landscape stages); otherwise start mid-panel.
    const inside = (r: Rect | null) => r && r.x >= P.x - 1 && r.x + r.w <= P.x + P.w + 1 && r.y >= P.y - 1 && r.y + r.h <= P.y + P.h + 1;
    const row = inside(rowRaw) ? rowRaw! : { x: P.x + P.w * 0.08, y: P.y + P.h * 0.42, w: P.w * 0.84, h: Math.max(32, P.h * 0.08) };

    // Clip from a rect (in root coordinates) inside a box.
    const insetIn = (B: Rect, r: Rect) =>
      `inset(${Math.max(0, r.y - B.y)}px ${Math.max(0, B.x + B.w - (r.x + r.w))}px ${Math.max(0, B.y + B.h - (r.y + r.h))}px ${Math.max(0, r.x - B.x)}px round 4px)`;
    const full = 'inset(0px 0px 0px 0px round 4px)';
    // Panel: the leader tower row grows sideways first, then to full height.
    const rowWide = { x: P.x, y: row.y, w: P.w, h: row.h };

    const seq: AnimationSequence = [
      [panel, { opacity: [0, 1] }, { duration: 0.001, at: 0.3 }],
      [panel, { clipPath: [insetIn(P, row), insetIn(P, rowWide), full] }, { duration: 0.32, times: [0, 0.5, 1], ease: [SNAP, SNAP], at: 0.3 }],
      ['.pw-sold-team > * > *', { y: ['110%', '0%'] }, { duration: 0.24, ease: SNAP, at: 0.62, delay: stagger(0.06) }],
      ['.pw-ov-bg', { opacity: [0, 1] }, { duration: 0.001, at: 0.9 }],
      [photo, { opacity: [0, 1], clipPath: [insetIn(F, cell), full] }, { duration: 0.32, ease: SNAP, at: 0.9 }],
      ['.pw-sold-name > div > *', { y: ['110%', '0%'] }, { duration: 0.24, ease: SNAP, at: 1.1, delay: stagger(0.06) }],
      ['.pw-sold-price', { y: ['105%', '0%'] }, { duration: 0.2, ease: SNAP, at: 1.5 }],
      ['.pw-sold-rule i', { opacity: [0, 1, 1, 0] }, { duration: 0.32, times: [0, 0.1, 0.5, 1], at: 1.9 }],
      ['.pw-sold-purse > *', { y: ['110%', '0%'] }, { duration: 0.22, ease: SNAP, at: 2.3, delay: stagger(0.05) }],
      // 4000: everything rolls up and out
      ['.pw-sold-price', { y: ['0%', '-101%'], opacity: [1, 0] }, { duration: 0.34, ease: EASE_IN, at: 4.0 }],
      [photo, { y: ['0%', '-101%'] }, { duration: 0.38, ease: EASE_IN, at: 4.04 }],
      ['.pw-sold-team', { y: ['0%', '-101%'] }, { duration: 0.38, ease: EASE_IN, at: 4.04 }],
      [panel, { y: ['0%', '-101%'] }, { duration: 0.38, ease: EASE_IN, at: 4.04 }],
      ['.pw-ov-bg', { opacity: [1, 0] }, { duration: 0.3, at: 4.06 }],
    ];
    setReady(true);
    const ctrl = animate(seq);
    return () => ctrl.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Confetti: two flat bursts from the bottom corners at 2300ms, team colours + ink only.
  useEffect(() => {
    if (reduced || compact || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false });
    const base = {
      shapes: ['square' as const],
      colors: [fill, secondary, '#EEF2F6'],
      flat: true,
      ticks: 170,
      gravity: 1.1,
      scalar: 1.5,
      spread: 55,
      startVelocity: 58,
      disableForReducedMotion: true,
    };
    const t1 = stageTimeout(() => void fire({ ...base, particleCount: 45, angle: 62, origin: { x: 0, y: 1 } }), 2300);
    const t2 = stageTimeout(() => void fire({ ...base, particleCount: 45, angle: 118, origin: { x: 1, y: 1 } }), 2360);
    return () => {
      stageClearTimeout(t1);
      stageClearTimeout(t2);
      fire.reset();
    };
  }, [reduced, compact, fill, secondary]);

  const rootExit = { opacity: 0, transition: { duration: 0.15 } };

  /* ------------------------------ consoles ------------------------------ */
  if (compact) {
    return (
      <motion.div
        className="pw-ov"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: 0.15 } }}
        exit={rootExit}
        aria-live="assertive"
      >
        <div className="pw-compact">
          <motion.div
            className="pw-compact-team"
            style={{ background: fill, color: ink }}
            initial={reduced ? false : { y: '100%' }}
            animate={{ y: '0%', transition: { duration: 0.24, ease: SNAP } }}
          >
            <span className="pw-label" style={{ color: ink, letterSpacing: '0.3em' }}>
              Sold
            </span>
            <Chip team={team} />
            <div className="pw-compact-name">{team?.name ?? 'Team'}</div>
          </motion.div>
          <div className="pw-compact-main">
            <div className="pw-compact-name">{player.full_name}</div>
            <div>
              <div className="pw-compact-big">
                {price}
                <small>TKN</small>
              </div>
              <div className="pw-compact-rule" />
            </div>
            {team && (
              <div className="pw-compact-meta">
                <span className="pw-label">Purse left</span>
                <b>{fmt(left)}</b>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    );
  }

  /* ------------------------------ full stage ------------------------------ */
  const hide = (s: React.CSSProperties) => (reduced ? undefined : s);
  let col = 0;
  const lockAt = (i: number) => 1.5 + (0.4 * (i + 1)) / Math.max(1, nDigits);

  return (
    <motion.div
      ref={scope}
      className="pw-ov pw-sold"
      initial={reduced ? { opacity: 0 } : false}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={rootExit}
      aria-live="assertive"
      aria-label={`Sold: ${player.full_name} to ${team?.name ?? 'a team'} for ${price} tokens`}
      style={{ visibility: ready ? undefined : 'hidden' }}
    >
      <div className="pw-ov-bg" style={hide({ opacity: 0 })} />

      {/* team panel (grows out of the leader tower row) */}
      <div className="pw-sold-panel" style={{ background: fill, ...hide({ opacity: 0 }) }} />
      <div className="pw-sold-team" style={{ color: ink }}>
        <div>
          <div className="pw-sold-word" style={hide({ transform: 'translateY(110%)' })}>
            Sold
          </div>
        </div>
        <div>
          <div style={hide({ transform: 'translateY(110%)' })}>
            <Chip team={team} className="pw-sold-crest" style={{ boxShadow: `inset 0 0 0 0.06em ${ink === '#FFFFFF' ? 'rgb(255 255 255 / .9)' : 'rgb(17 18 19 / .85)'}` }} />
          </div>
        </div>
        <div>
          <div className="pw-sold-teamname" style={{ ['--k' as string]: nameK(team?.name ?? '', 12, 16), ...hide({ transform: 'translateY(110%)' }) }}>
            {glue(team?.name ?? 'Unknown team')}
          </div>
        </div>
      </div>

      {/* player (expands out of the photo cell) */}
      <div className="pw-sold-photo" style={hide({ opacity: 0 })}>
        {player.photo_url ? <img src={player.photo_url} alt="" draggable={false} /> : <div className="pw-photo-fallback">{(player.full_name || '?').charAt(0)}</div>}
        <div className="pw-sold-photo-fade" />
        <div className="pw-sold-name">
          {first && (
            <div>
              <div className="pw-sold-first" style={hide({ transform: 'translateY(110%)' })}>
                {first}
              </div>
            </div>
          )}
          <div>
            <div className="pw-sold-sur" style={{ ['--k' as string]: nameK(last, 9, 13), ...hide({ transform: 'translateY(110%)' }) }}>
              {last}
            </div>
          </div>
        </div>
      </div>

      {/* price: white cell across the bottom */}
      <div className="pw-sold-price" style={hide({ transform: 'translateY(105%)' })}>
        <div className="pw-sold-pricewrap">
          <span className="pw-sold-num" aria-label={price}>
            {digits.map((c, i) => {
              if (!/\d/.test(c)) return <span key={i}>{c}</span>;
              const at = lockAt(col++);
              return <SpinDigit key={i} d={Number(c)} start={1.5} lockAt={at} reduced={reduced} />;
            })}
          </span>
          <div className="pw-sold-rule">
            <i />
          </div>
        </div>
        <span className="pw-sold-unit">TKN</span>
        {team && (
          <div className="pw-sold-purse">
            <span className="pw-label" style={hide({ transform: 'translateY(110%)' })}>
              Purse left
            </span>
            <b style={hide({ transform: 'translateY(110%)' })}>{fmt(left)}</b>
          </div>
        )}
      </div>

      {!reduced && <canvas ref={canvasRef} className="pw-confetti" />}
    </motion.div>
  );
};

export default PitWallSoldCeremony;
