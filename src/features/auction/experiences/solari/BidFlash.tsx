import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { monogram } from '../../live';
import { CrestTile, FlapRow, ReducedCtx, boardName, later, tilesEm, useBox } from './Flap';
import { AMBER, fillOf } from './parts';

/**
 * The bid slat (spec 2): a solid team-colour bar wipes across the stage over the player's
 * lower info rows (snapped to the stage's `data-sf-slat` anchor, so it never slices a row).
 * On it, the board's own black tiles: a full-height crest chip, the team name resolving left to
 * right from blank, then the increment and the value. The value flips forward from the old
 * price on the changed digits only and locks within ~300ms. Burst: same slat, no entry, `x3`.
 */

let lastSlat: { value: string; until: number } = { value: '', until: 0 };

const EASE: [number, number, number, number] = [0.3, 0, 0.1, 1];

interface Geo {
  top: number;
  height: number;
  twoRow: boolean;
}

function useSlatGeometry(compact: boolean | undefined, box: { w: number; h: number }): Geo | null {
  const [geo, setGeo] = useState<Geo | null>(null);
  useLayoutEffect(() => {
    if (!box.w) return;
    const read = () => {
      const el = compact ? null : document.querySelector<HTMLElement>('[data-sf-slat]');
      if (el) {
        const r = el.getBoundingClientRect();
        if (el.dataset.sfSlat === 'phone') {
          const h = Math.max(r.height * 0.5, 104);
          setGeo({ top: r.bottom - h, height: h, twoRow: true });
        } else {
          const pad = Math.round(window.innerHeight * 0.011);
          setGeo({ top: Math.round(r.top - pad), height: Math.round(r.height + pad * 2), twoRow: false });
        }
        return;
      }
      const h = Math.max(56, box.h * 0.3);
      setGeo({ top: box.h * 0.35 - h / 2, height: h, twoRow: box.w < 520 });
    };
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [compact, box.w, box.h]);
  return geo;
}

export const SolariBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, onDone, reducedMotion, compact, burst = 1 }) => {
  const isBurst = burst >= 3;
  const total = isBurst ? 600 : 1160;
  const exitAt = isBurst ? 470 : 900;

  const team = event.team;
  const name = boardName(team?.name ?? 'BID');
  const valueStr = String(Math.max(0, Math.round(event.amount)));
  const fill = team ? fillOf(team) : 'var(--accent)';

  // continuity with a slat still on screen; otherwise flip from the board's previous price
  const prev = useMemo(() => (performance.now() < lastSlat.until ? lastSlat : null), []);
  const inPlace = isBurst || Boolean(prev);
  const fromValue = prev?.value ?? (event.previousAmount != null ? String(event.previousAmount) : '');

  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    lastSlat = { value: valueStr, until: performance.now() + exitAt };
    const a = later(exitAt, () => setLeaving(true));
    const b = window.setTimeout(onDone, total);
    return () => {
      a();
      window.clearTimeout(b);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [rootRef, box] = useBox<HTMLDivElement>();
  const geo = useSlatGeometry(compact, box);

  const vLen = Math.max(valueStr.length, fromValue.length);
  const delta = event.delta != null && event.delta > 0 ? `+${event.delta}` : '';
  const burstTxt = isBurst ? `X${burst}` : '';
  const nameLen = Array.from(name).length;

  // sizes: value tiles 1.6x the name tiles; the chip is the full content height
  let Fv = 0;
  let Fn = 0;
  if (geo) {
    const W = box.w;
    const padX = W * 0.03;
    if (geo.twoRow) {
      Fv = geo.height * 0.42;
      Fn = Fv * 0.72;
      const row1 = Fn * (1 + 0.25) + tilesEm(nameLen) * Fn;
      const row2 = tilesEm(Array.from(burstTxt + delta).length + (burstTxt ? 1 : 0)) * Fn + tilesEm(vLen) * Fv + Fv * 0.3;
      const k = Math.min(1, (W - padX * 2) / Math.max(row1, row2));
      Fv *= k;
      Fn *= k;
    } else {
      Fv = geo.height * 0.74;
      Fn = Fv / 1.6;
      const need =
        Fv * 1.25 +
        tilesEm(nameLen) * Fn +
        Fn * 1.2 +
        (burstTxt ? tilesEm(burstTxt.length) * Fn + Fn * 0.4 : 0) +
        (delta ? tilesEm(delta.length) * Fn + Fn * 0.4 : 0) +
        tilesEm(vLen) * Fv;
      const k = Math.min(1, (W - padX * 2) / need);
      Fv *= k;
      Fn *= k;
    }
  }

  const clipIn = 'inset(0% 100% 0% 0%)';
  const clipOn = 'inset(0% 0% 0% 0%)';
  const clipOut = 'inset(0% 0% 0% 100%)';
  const slatAnim = reducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: leaving ? 0 : 1 }, transition: { duration: 0.15, ease: 'linear' as const } }
    : {
        initial: { clipPath: inPlace ? clipOn : clipIn },
        animate: { clipPath: leaving ? clipOut : clipOn },
        transition: { duration: leaving ? (isBurst ? 0.12 : 0.26) : 0.16, ease: EASE },
      };

  const tile = { bg: 'var(--flap)', ink: 'var(--ink)', fast: true, weight: 7 as const };
  const chip = team ? (
    <span className="shrink-0 inline-flex" style={{ fontSize: geo?.twoRow ? Fn : Fv }}>
      <CrestTile label={monogram(team.name)} fill="var(--flap)" ink="var(--ink)" style={{ boxShadow: `inset 0.1em 0 0 ${fill}` }} />
    </span>
  ) : null;
  const nameRow = (
    <span style={{ fontSize: Fn }}>
      <FlapRow text={name} length={nameLen} delay={inPlace ? 0 : 50} stagger={15} steps={0} {...tile} label={team?.name ?? 'Bid'} />
    </span>
  );
  const right = (
    <span className="flex items-center shrink-0" style={{ gap: Fn * 0.4 }}>
      {burstTxt && (
        <span style={{ fontSize: Fn }}>
          <FlapRow text={burstTxt} length={burstTxt.length} steps={0} stagger={0} {...tile} ink={AMBER} label={`${burst} bids in a burst`} />
        </span>
      )}
      {delta && (
        <span style={{ fontSize: Fn }}>
          <FlapRow text={delta} length={delta.length} delay={inPlace ? 0 : 120} steps={0} stagger={20} {...tile} label={`raised by ${event.delta}`} />
        </span>
      )}
      <span style={{ fontSize: Fv }}>
        <FlapRow
          text={valueStr}
          length={vLen}
          align="right"
          kind="digits"
          from={fromValue}
          delay={inPlace ? 0 : 40}
          stagger={20}
          {...tile}
          ink={AMBER}
          label={`${event.amount} tokens`}
        />
      </span>
    </span>
  );

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div
        ref={rootRef}
        className="sf-ov sf-root"
        initial={{ opacity: 1 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.08, ease: 'linear' } }}
        aria-live="polite"
        aria-label={`${team?.name ?? 'Bid'} bids ${event.amount}`}
      >
        {geo && Fv > 0 && (
          <motion.div
            {...slatAnim}
            className="absolute left-0 right-0"
            style={{
              top: geo.top,
              height: geo.height,
              background: fill,
              borderTop: '2px solid #000',
              borderBottom: '2px solid #000',
              padding: `0 ${box.w * 0.03}px`,
            }}
          >
            {geo.twoRow ? (
              <div className="h-full flex flex-col justify-center" style={{ gap: Fv * 0.12 }}>
                <div className="flex items-center" style={{ gap: Fn * 0.25 }}>
                  {chip}
                  {nameRow}
                </div>
                <div className="flex justify-end">{right}</div>
              </div>
            ) : (
              <div className="h-full flex items-center" style={{ gap: Fn * 0.35 }}>
                {chip}
                {nameRow}
                <span className="flex-1" />
                {right}
              </div>
            )}
          </motion.div>
        )}
      </motion.div>
    </ReducedCtx.Provider>
  );
};
