import React, { useLayoutEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { motion, useAnimate } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { memberCount, walletLeft } from '../../live';
import { ANCHOR, Crest, EASE, EASE_OVER, PhotoImg, fillOf, fmt, modeFor, rectOf, useAutoDone, useFitWidth } from './shared';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/* ==========================================================================
   Sold ceremony (spec 7, 4500ms, skippable by the host).
   0     clear: paper over everything; the photo straightens and glides to 30%
   450   SOLD reveals upward, one lime swipe behind it
   990   crest pops, "to <team>"
   1530  price lands with the yellow swipe; 1800 one confetti burst behind the photo
   2250  hold: four things on screen (player, team, price, purse left)
   4050  out: text fades, the photo flies into the team's purse cell
   ========================================================================== */

const TOTAL = 4500;
const OUT = 4050;
const s = (ms: number) => ms / 1000;

interface Layout {
  mode: 'wide' | 'tall' | 'short';
  start: { x: number; y: number; w: number; h: number };
  photo: { cx: number; cy: number; k: number };
  name: { cx: number; y: number; fs: number };
  col: { x: number; y: number; w: number; h: number; center: boolean };
  fs: { sold: number; team: number; crest: number; price: number; label: number; body: number; gap: number };
}

function layoutFor(): Layout {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const mode = modeFor(vw, vh);
  const slot = rectOf(`[${ANCHOR.photo}]`);
  const fallbackW = mode === 'tall' ? Math.min(vw * 0.42, vh * 0.224) : Math.min(vw * 0.215, vh * 0.384);
  const start = slot
    ? { x: slot.left, y: slot.top, w: slot.width, h: slot.height }
    : { x: vw * 0.3 - fallbackW / 2, y: vh * 0.44 - fallbackW * 0.625, w: fallbackW, h: fallbackW * 1.25 };

  if (mode === 'tall') {
    const targetW = Math.min(vw * 0.46, vh * 0.24);
    const k = targetW / start.w;
    const h = start.h * k;
    const top = vh * 0.07;
    const nameFs = Math.min(vh * 0.045, vw * 0.08);
    const nameY = top + h + vh * 0.025;
    const colY = nameY + nameFs + vh * 0.03;
    return {
      mode,
      start,
      photo: { cx: vw / 2, cy: top + h / 2, k },
      name: { cx: vw / 2, y: nameY, fs: nameFs },
      col: { x: vw * 0.06, y: colY, w: vw * 0.88, h: vh * 0.95 - colY, center: true },
      fs: {
        sold: Math.min(vh * 0.17, vw * 0.34),
        team: Math.min(vh * 0.042, vw * 0.075),
        crest: Math.min(vh * 0.06, vw * 0.11),
        price: Math.min(vh * 0.1, vw * 0.19),
        label: 13,
        body: Math.max(14, vh * 0.019),
        gap: Math.max(14, vh * 0.022),
      },
    };
  }
  if (mode === 'short') {
    const k = Math.min(1.25, (vh * 0.68) / start.h);
    const h = start.h * k;
    const cy = vh * 0.06 + h / 2;
    const nameFs = vh * 0.06;
    return {
      mode,
      start,
      photo: { cx: vw * 0.25, cy, k },
      name: { cx: vw * 0.25, y: cy + h / 2 + vh * 0.035, fs: nameFs },
      col: { x: vw * 0.48, y: vh * 0.06, w: vw * 0.46, h: vh * 0.88, center: false },
      fs: { sold: Math.min(vh * 0.3, vw * 0.2), team: vh * 0.07, crest: vh * 0.1, price: vh * 0.16, label: 13, body: Math.max(13, vh * 0.034), gap: vh * 0.035 },
    };
  }
  const k = Math.min(1.25, (vh * 0.6) / start.h);
  const h = start.h * k;
  const cy = vh * 0.44;
  return {
    mode,
    start,
    photo: { cx: vw * 0.3, cy, k },
    name: { cx: vw * 0.3, y: cy + h / 2 + vh * 0.03, fs: vh * 0.06 },
    col: { x: vw * 0.52, y: vh * 0.08, w: vw * 0.41, h: vh * 0.84, center: false },
    fs: {
      sold: Math.min(vh * 0.34, vw * 0.2),
      team: vh * 0.08,
      crest: vh * 0.12,
      price: Math.min(vh * 0.2, vw * 0.11),
      label: Math.max(13, vh * 0.022),
      body: vh * 0.03,
      gap: vh * 0.035,
    },
  };
}

export const TinkerSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  useAutoDone(onDone, TOTAL);
  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const player = event.player;
  const fill = team ? fillOf(team) : 'var(--ink)';
  const max = live.settings?.max_squad_size ?? 10;
  const left = walletLeft(team, live.settings?.token_budget_per_team ?? 0);
  const signed = memberCount(team);
  const body = team ? (
    <>
      {team.name} have <b>{fmt(left)}</b> left · <b>{signed}</b> of <b>{max}</b> signed
    </>
  ) : (
    <>sold for {fmt(event.price)}</>
  );

  const [L, setL] = useState<Layout | null>(null);
  const [scope, animate] = useAnimate();
  const photoRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const teamFit = useFitWidth<HTMLDivElement>([team?.name, L?.col.w]);

  useLayoutEffect(() => {
    if (!compact) setL(layoutFor());
  }, [compact]);

  useLayoutEffect(() => {
    if (!L || compact || !scope.current) return;
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(stageTimeout(fn, ms));
    const { start, photo } = L;
    const dx = photo.cx - (start.x + start.w / 2);
    const dy = photo.cy - (start.y + start.h / 2);

    const flyOut = () => {
      const el = photoRef.current;
      if (!el) return;
      const pr = team ? rectOf(`[${ANCHOR.purse}="${team.id}"] .tk-crest`) : null;
      if (pr) {
        const ex = pr.left + pr.width / 2 - (start.x + start.w / 2);
        const ey = pr.top + pr.height / 2 - (start.y + start.h / 2);
        const mx = (dx + ex) / 2;
        const my = Math.min(dy, ey) - window.innerHeight * 0.08;
        animate(
          el,
          { x: [dx, mx, ex], y: [dy, my, ey], scale: [photo.k * 1.28, photo.k * 0.5, pr.width / start.w], rotate: [0, -3, -3], opacity: [1, 1, 0] },
          { duration: s(360), ease: EASE, times: [0, 0.45, 1] }
        );
      } else {
        animate(el, { scale: photo.k * 0.6, opacity: 0 }, { duration: s(270), ease: EASE });
      }
    };

    if (reduced) {
      animate(scope.current, { opacity: [0, 1] }, { duration: 0.15 });
      at(OUT, () => animate(scope.current, { opacity: 0 }, { duration: 0.15 }));
      return () => timers.forEach(stageClearTimeout);
    }

    // 0: clear, photo straightens and glides
    animate('.tk-sold-paper', { opacity: [0, 1] }, { duration: s(180) });
    animate(photoRef.current!, { x: [0, dx], y: [0, dy], rotate: [-3, 0], scale: [1, photo.k] }, { duration: s(450), ease: EASE });
    animate('.tk-s-name', { opacity: [0, 1], y: ['1.5vh', '0vh'] }, { duration: s(270), delay: s(270), ease: EASE });
    // 450: SOLD
    animate('.tk-s-word', { clipPath: ['inset(100% 0% 0% 0%)', 'inset(-10% -5% -10% -5%)'], y: ['18%', '0%'] }, { duration: s(270), delay: s(450), ease: EASE });
    animate('.tk-s-word .tk-sold-lime', { scaleX: [0, 1] }, { duration: s(270), delay: s(630), ease: EASE });
    // 990: team
    animate('.tk-s-crest', { scale: [0.6, 1], opacity: [0, 1] }, { duration: s(360), delay: s(990), ease: EASE_OVER });
    animate('.tk-s-team', { opacity: [0, 1], y: ['1.5vh', '0vh'] }, { duration: s(270), delay: s(1080), ease: EASE });
    // 1530: price
    animate('.tk-s-price', { opacity: [0, 1] }, { duration: 0.01, delay: s(1530) });
    animate('.tk-s-price .tk-num', { scale: [1.2, 1] }, { duration: s(270), delay: s(1530), ease: EASE });
    animate('.tk-s-price .tk-swipe', { scaleX: [0, 1] }, { duration: s(270), delay: s(1620), ease: EASE });
    // 1800: one burst from behind the photo
    at(1800, () => {
      if (!canvasRef.current) return;
      const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
      const colors = [fill.startsWith('#') ? fill : '#000000', team?.secondary_color || '#000000', '#000000'];
      void fire({
        particleCount: 120,
        spread: 160,
        startVelocity: 46,
        ticks: 220,
        gravity: 1.1,
        scalar: 0.95,
        shapes: ['square'],
        colors,
        origin: { x: photo.cx / window.innerWidth, y: photo.cy / window.innerHeight },
      });
    });
    // 2250: hold, the photo breathes 1.25 -> 1.28
    at(2250, () => {
      if (photoRef.current) animate(photoRef.current, { scale: photo.k * 1.024 }, { duration: s(1800), ease: 'linear' });
    });
    animate('.tk-s-body', { opacity: [0, 1] }, { duration: s(270), delay: s(2340) });
    // 4050: out
    at(OUT, () => {
      animate('.tk-s-text', { opacity: 0 }, { duration: s(180) });
      animate('.tk-sold-paper', { opacity: 0 }, { duration: s(270), delay: s(90) });
      flyOut();
    });
    return () => {
      timers.forEach(stageClearTimeout);
      confetti.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L]);

  const price = fmt(event.price);

  if (compact) {
    return (
      <motion.div className="tk-compact" style={{ background: 'var(--bg)' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <div className="tk-compact-card" style={{ border: 0 }}>
          <span className="tk-compact-word">Sold</span>
          <div className="tk-compact-team">
            <Crest team={team} style={{ ['--crest' as string]: '30px' }} />
            <span>to {team?.name ?? 'a team'}</span>
          </div>
          <span className="tk-compact-num">
            <span className="tk-num">
              <span className="tk-swipe" />
              {price}
            </span>
          </span>
          <span className="tk-sold-body" style={{ fontSize: 14 }}>
            {player.full_name}
          </span>
        </div>
      </motion.div>
    );
  }

  const done = reduced; // reduced motion: render the final frame, the root fades
  return (
    <motion.div ref={scope} className="tk-ov" exit={{ opacity: 0, transition: { duration: s(150) } }} style={{ visibility: L ? 'visible' : 'hidden' }}>
      <div className="tk-sold-paper" style={{ opacity: done ? 1 : 0 }} />
      {L && (
        <>
          <canvas ref={canvasRef} className="tk-confetti" />
          <div
            ref={photoRef}
            className="tk-sold-photo"
            style={{
              left: L.start.x,
              top: L.start.y,
              width: L.start.w,
              height: L.start.h,
              boxShadow: `0.9vh 0.9vh 0 ${fill}`,
              transform: done
                ? `translate(${L.photo.cx - (L.start.x + L.start.w / 2)}px, ${L.photo.cy - (L.start.y + L.start.h / 2)}px) scale(${L.photo.k})`
                : 'rotate(-3deg)',
            }}
          >
            <PhotoImg player={player} />
            <span className="tk-tape" aria-hidden="true" />
          </div>
          <div
            className="tk-sold-name tk-s-text tk-s-name"
            style={{ left: L.name.cx, top: L.name.y, fontSize: L.name.fs, translate: '-50% 0', opacity: done ? 1 : 0 }}
          >
            {player.full_name}
          </div>
          <div
            className="tk-sold-col tk-s-text"
            style={{
              left: L.col.x,
              top: L.col.y,
              width: L.col.w,
              height: L.col.h,
              justifyContent: 'center',
              alignItems: L.col.center ? 'center' : 'flex-start',
              gap: L.fs.gap,
            }}
          >
            <span className="tk-sold-word tk-s-word" style={{ fontSize: L.fs.sold, clipPath: done ? 'none' : 'inset(100% 0% 0% 0%)' }}>
              <span className="tk-sold-lime" style={{ transform: done ? 'none' : 'scaleX(0)' }} />
              Sold
            </span>
            <div ref={teamFit} style={{ width: '100%', display: 'flex', justifyContent: L.col.center ? 'center' : 'flex-start' }}>
              <div className="tk-sold-team" data-fit-line="" style={{ fontSize: `calc(${L.fs.team}px * var(--fit, 1))` }}>
                <span className="tk-s-crest" style={{ display: 'inline-flex', opacity: done ? 1 : 0 }}>
                  <Crest team={team} style={{ ['--crest' as string]: `calc(${L.fs.crest}px * var(--fit, 1))` }} />
                </span>
                <span className="tk-s-team" style={{ opacity: done ? 1 : 0 }}>
                  to {team?.name ?? 'a team'}
                </span>
              </div>
            </div>
            <div className="tk-sold-price tk-s-price" style={{ opacity: done ? 1 : 0, gap: L.fs.price * 0.16 }}>
              <span className="tk-num" style={{ fontSize: L.fs.price, transformOrigin: '0% 70%' }}>
                <span className="tk-swipe" style={{ transform: done ? 'none' : 'scaleX(0)' }} />
                {price}
              </span>
              <span className="tk-label" style={{ fontSize: L.fs.label, color: 'var(--muted)' }}>
                tokens
              </span>
            </div>
            <p className="tk-sold-body tk-s-body" style={{ fontSize: L.fs.body, opacity: done ? 1 : 0, textAlign: L.col.center ? 'center' : 'left' }}>
              {body}
            </p>
          </div>
        </>
      )}
    </motion.div>
  );
};
