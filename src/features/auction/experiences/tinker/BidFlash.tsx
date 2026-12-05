import React, { useLayoutEffect, useRef, useState } from 'react';
import { motion, useAnimate } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { ANCHOR, Crest, EASE, elOf, fmt, modeFor, rectOf, useAutoDone, useFitWidth } from './shared';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/* ==========================================================================
   Bid sheet (spec 6). A blank --bg sheet wipes in over the bid column (never
   past the player island), the amount lands exactly where the stage shows it,
   crest and team sit below it, then the sheet wipes back out and the crest and
   name shrink into the leader line underneath (FLIP).
   ========================================================================== */

const HIDE = 'inset(0% 100% 0% 0%)';
const SHOW = 'inset(0% 0% 0% 0%)';
const s = (ms: number) => ms / 1000;

/** The sheet is still down until this time: a bid before it keeps the sheet down (interrupt). */
let sheetDownUntil = 0;

interface Geo {
  tall: boolean;
  sheetW: number;
  /** null = full height (phones); otherwise the sheet stops above the purses. */
  sheetH: number | null;
  amt: { x: number; y: number; fs: number };
  note: { x: number; y: number; fs: number };
  crest: { x: number; y: number; size: number };
  name: { x: number; y: number; fs: number; w: number };
}

function measure(): Geo {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const tall = modeFor(vw, vh) === 'tall';
  const amtEl = elOf(`[${ANCHOR.amount}]`);
  const player = rectOf(`[${ANCHOR.player}]`);
  const labelRow = elOf('.tk-label-row')?.getBoundingClientRect() ?? null;
  const labelFs = parseFloat(getComputedStyle(elOf('.tk-label') ?? document.body).fontSize) || 16;
  // Stops short of the player island: the name and the face always keep a strip of paper.
  const sheetW = tall || !player ? vw : Math.min(player.left - Math.max(12, vw * 0.015), vw * 0.47);
  const purses = rectOf('.tk-purses');
  const sheetH = tall || !purses ? null : Math.round(purses.top - vh * 0.03);
  const crestSize = tall ? Math.min(vh * 0.1, vw * 0.16) : vh * 0.1;
  const nameFs = tall ? Math.min(vh * 0.09, vw * 0.1) : vh * 0.09;
  const gap = tall ? Math.max(24, vh * 0.035) : vh * 0.06;

  if (!amtEl) {
    // No stage on screen (should not happen on /auction): centre it on the sheet.
    const fs = Math.min(vh * 0.22, vw * 0.13);
    const x = vw * 0.07;
    const y = vh * 0.24;
    return {
      tall,
      sheetW,
      sheetH,
      amt: { x, y, fs },
      note: { x, y: y - labelFs * 2, fs: labelFs },
      crest: { x, y: y + fs + gap, size: crestSize },
      name: { x, y: y + fs + gap + crestSize + vh * 0.02, fs: nameFs, w: sheetW - x * 2 },
    };
  }
  const r = amtEl.getBoundingClientRect();
  const fs = parseFloat(getComputedStyle(amtEl).fontSize) || vh * 0.2;
  const x = r.left;
  const crestY = r.bottom + gap;
  const nameY = crestY + crestSize + (tall ? 12 : vh * 0.02);
  const nameW = tall ? vw - x * 2 : sheetW - x - vw * 0.02;
  return {
    tall,
    sheetW,
    sheetH,
    amt: { x, y: r.top, fs },
    note: { x: labelRow?.left ?? x, y: labelRow?.top ?? r.top - labelFs * 1.8, fs: labelFs },
    crest: { x, y: crestY, size: crestSize },
    name: { x, y: nameY, fs: nameFs, w: Math.max(80, nameW) },
  };
}

export const TinkerBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const isBurst = burst >= 3;
  const [interrupted] = useState(() => stageNow() < sheetDownUntil);
  const shift = interrupted ? 180 : 0;
  const lift = isBurst ? 1000 : 900 - shift;
  const total = compact ? 1200 : reduced ? lift + 150 : isBurst ? lift + 180 : lift + 360;
  useAutoDone(onDone, total);

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const [geo, setGeo] = useState<Geo | null>(null);
  const [scope, animate] = useAnimate();
  const crestRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLDivElement>(null);
  const fitRef = useFitWidth<HTMLDivElement>([team?.name, geo?.name.w]);

  useLayoutEffect(() => {
    if (compact) return;
    sheetDownUntil = stageNow() + lift;
    setGeo(measure());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!geo || compact || !scope.current) return;
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(stageTimeout(fn, Math.max(0, ms)));

    if (reduced) {
      animate(scope.current, { opacity: [0, 1] }, { duration: 0.15 });
      at(lift, () => animate(scope.current, { opacity: 0 }, { duration: 0.15 }));
      return () => timers.forEach(stageClearTimeout);
    }

    const t = (ms: number) => s(Math.max(0, ms - shift));
    if (!interrupted) animate('.tk-sheet', { clipPath: [HIDE, SHOW] }, { duration: s(180), ease: EASE });
    // crest and team
    animate('.tk-f-crest', { opacity: [0, 1], scale: interrupted ? 1 : [0.8, 1] }, { duration: interrupted ? s(90) : s(180), delay: t(90), ease: EASE });
    if (!isBurst) animate('.tk-f-name', { opacity: [0, 1], y: interrupted ? 0 : ['2vh', '0vh'] }, { duration: interrupted ? s(90) : s(180), delay: t(90), ease: EASE });
    // amount: hard cut to the latest value, scale 1.18 -> 1 (no scale on an interrupt)
    if (interrupted) animate('.tk-f-amt', { opacity: 1 }, { duration: 0 });
    else {
      animate('.tk-f-amt', { opacity: [0, 1] }, { duration: 0.01, delay: s(180) });
      animate('.tk-f-amt', { scale: [1.18, 1] }, { duration: s(270), delay: s(180), ease: EASE });
    }
    animate('.tk-f-amt .tk-swipe', { scaleX: [0, 1] }, { duration: s(270), delay: t(180), ease: EASE });
    animate('.tk-f-note', { opacity: [0, 1] }, { duration: s(90), delay: t(270) });
    if (!isBurst) at(990 - shift, () => animate('.tk-f-note', { opacity: 0 }, { duration: s(90) }));

    // lift: sheet wipes back to the left; crest and name shrink into the leader line
    at(lift, () => {
      animate('.tk-sheet', { clipPath: HIDE }, { duration: s(180), ease: EASE });
      const lc = rectOf(`[${ANCHOR.leaderCrest}]`);
      const ln = rectOf(`[${ANCHOR.leaderName}]`);
      const cEl = crestRef.current;
      const nEl = nameRef.current;
      if (isBurst || !cEl || !nEl || !lc || !ln) {
        animate('.tk-flyer', { opacity: 0 }, { duration: s(90) });
        return;
      }
      const cr = cEl.getBoundingClientRect();
      const cs = lc.width / cr.width;
      animate(cEl, { x: lc.left - cr.left, y: lc.top - cr.top, scale: cs }, { duration: s(270), ease: EASE });
      const nr = nEl.getBoundingClientRect();
      const leaderFs = parseFloat(getComputedStyle(elOf(`[${ANCHOR.leaderName}]`)!).fontSize) || ln.height;
      const nameFs = parseFloat(getComputedStyle(nEl).fontSize) || nr.height;
      const ns = leaderFs / nameFs;
      animate(
        nEl,
        { x: ln.left - nr.left, y: ln.top + ln.height / 2 - (nr.top + (nr.height * ns) / 2), scale: ns },
        { duration: s(270), ease: EASE }
      );
      at(270, () => animate('.tk-flyer', { opacity: 0 }, { duration: s(90) }));
    });
    return () => timers.forEach(stageClearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo]);

  const amount = fmt(event.amount);
  const note = isBurst ? `${burst} in a row` : event.delta != null && event.delta > 0 ? `+${fmt(event.delta)}` : '';

  if (compact) {
    return (
      <motion.div className="tk-compact" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: s(90) } }}>
        <div className="tk-compact-card">
          <div className="tk-compact-team">
            <Crest team={team} style={{ ['--crest' as string]: '30px' }} />
            <span>{team?.name ?? 'new bid'}</span>
          </div>
          <span className="tk-compact-num">
            <span className="tk-num">
              <span className="tk-swipe" />
              {amount}
            </span>
          </span>
          {note && <span className="tk-sheet-note" style={{ fontSize: 13 }}>{note}</span>}
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      ref={scope}
      className="tk-ov"
      aria-live="polite"
      aria-label={`${team?.name ?? 'New bid'}: ${amount}`}
      exit={{ opacity: 0, transition: { duration: s(90) } }}
      style={{ visibility: geo ? 'visible' : 'hidden' }}
    >
      {geo && (
        <>
          <div
            className="tk-sheet"
            data-full={geo.tall ? '' : undefined}
            data-corner={geo.sheetH != null ? '' : undefined}
            style={{ width: geo.sheetW, height: geo.sheetH ?? undefined, bottom: geo.sheetH != null ? 'auto' : undefined, clipPath: interrupted || reduced ? SHOW : HIDE }}
          >
            {note && (
              <span className="tk-sheet-note tk-f-note" style={{ position: 'absolute', left: geo.note.x, top: geo.note.y, fontSize: geo.note.fs, opacity: reduced ? 1 : 0 }}>
                {note}
              </span>
            )}
            <div
              className="tk-amount tk-f-amt"
              style={{ position: 'absolute', left: geo.amt.x, top: geo.amt.y, fontSize: geo.amt.fs, transformOrigin: '0% 70%', opacity: interrupted || reduced ? 1 : 0 }}
            >
              <span className="tk-num">
                <span className="tk-swipe" style={{ transform: reduced ? 'none' : 'scaleX(0)' }} />
                {amount}
              </span>
            </div>
          </div>
          <div
            ref={crestRef}
            className="tk-fly tk-flyer tk-f-crest"
            style={{ left: geo.crest.x, top: geo.crest.y, opacity: reduced ? 1 : 0, transformOrigin: '0 0' }}
          >
            <Crest team={team} style={{ ['--crest' as string]: `${geo.crest.size}px` }} />
          </div>
          {!isBurst && (
            <div
              ref={fitRef}
              className="tk-fly"
              style={{ left: geo.name.x, top: geo.name.y, width: geo.name.w, transform: 'none' }}
            >
              <div
                ref={nameRef}
                className="tk-sheet-team tk-flyer tk-f-name"
                data-fit-line=""
                style={{ fontSize: `calc(${geo.name.fs}px * var(--fit, 1))`, width: 'max-content', transformOrigin: '0 0', opacity: reduced ? 1 : 0 }}
              >
                {team?.name ?? 'new bid'}
              </div>
            </div>
          )}
        </>
      )}
    </motion.div>
  );
};
