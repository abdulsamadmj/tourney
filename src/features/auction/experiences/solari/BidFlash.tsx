import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { monogram } from '../../live';
import { useTeamBadge } from '../../console/TeamBadge';
import { CrestTile, FlapRow, ReducedCtx, boardName, later, tilesEm, useBox } from './Flap';
import { AMBER, fillOf } from './parts';
import { stageClearTimeout, stagePerfNow, stageTimeout } from '../../live/stageClock';

/**
 * The bid slat: the bidding team's colour wipes across the name block (never the photo, never
 * the hero bid). On it, the board's black tiles: crest chip, team name, amount. Nothing else.
 * The amount flips forward from the previous price on the changed digits only (~300ms).
 */

let lastSlat: { value: string; until: number } = { value: '', until: 0 };
const EASE: [number, number, number, number] = [0.3, 0, 0.1, 1];

interface Geo {
  top: number;
  height: number;
  left: number;
  width: number;
  twoRow: boolean;
}

function useSlatGeometry(compact: boolean | undefined, box: { w: number; h: number }): Geo | null {
  const [geo, setGeo] = useState<Geo | null>(null);
  useLayoutEffect(() => {
    if (!box.w) return;
    const read = () => {
      const W = window.innerWidth;
      const anchor = compact ? null : document.querySelector<HTMLElement>('[data-sf-slat]');
      if (anchor) {
        const a = anchor.getBoundingClientRect();
        const photo = document.querySelector<HTMLElement>('[data-sf-photo]')?.getBoundingClientRect();
        const pad = Math.round(Math.min(window.innerHeight, W) * 0.012);
        let left = 0;
        let right = W;
        if (photo && photo.width > 0) {
          if (photo.left >= a.right - 1) right = photo.left; // photo to the right: run from the left edge
          else if (photo.right <= a.left + 1) left = photo.right + pad; // photo to the left: run to the right edge
        }
        const height = Math.max(a.height + pad * 2, 64);
        const top = Math.max(0, a.bottom + pad - height);
        const width = right - left;
        setGeo({ top, height, left, width, twoRow: width < 640 });
        return;
      }
      const h = Math.max(56, box.h * 0.3);
      setGeo({ top: box.h * 0.35 - h / 2, height: h, left: 0, width: box.w, twoRow: box.w < 520 });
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
  const badge = useTeamBadge(team);

  const prev = useMemo(() => (stagePerfNow() < lastSlat.until ? lastSlat : null), []);
  const inPlace = isBurst || Boolean(prev);
  const fromValue = prev?.value ?? (event.previousAmount != null ? String(event.previousAmount) : '');

  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    lastSlat = { value: valueStr, until: stagePerfNow() + exitAt };
    const a = later(exitAt, () => setLeaving(true));
    const b = stageTimeout(onDone, total);
    return () => {
      a();
      stageClearTimeout(b);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [rootRef, box] = useBox<HTMLDivElement>();
  const geo = useSlatGeometry(compact, box);

  const vLen = Math.max(valueStr.length, fromValue.length);
  const nameLen = Array.from(name).length;

  let Fv = 0;
  let Fn = 0;
  if (geo) {
    const padX = Math.min(48, geo.width * 0.04);
    const avail = geo.width - padX * 2;
    if (geo.twoRow) {
      Fv = geo.height * 0.4;
      Fn = Fv * 0.66;
      // Phones: the crest chip (1.1em) + gap is wider than the 1.3em allowance; keep the name inside.
      const chipEm = window.innerWidth < 700 ? 1.75 : 1.3;
      const k = Math.min(1, avail / Math.max(Fn * chipEm + tilesEm(nameLen) * Fn, tilesEm(vLen) * Fv));
      Fv *= k;
      Fn *= k;
    } else {
      Fv = geo.height * 0.72;
      Fn = Fv / 1.6;
      const need = Fv * 1.3 + tilesEm(nameLen) * Fn + Fn * 1.2 + tilesEm(vLen) * Fv;
      const k = Math.min(1, avail / need);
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
    <span className="shrink-0 inline-flex" style={{ fontSize: geo?.twoRow ? Fn * 1.1 : Fv }}>
      <CrestTile label={monogram(team.name)} fill="var(--flap)" ink="var(--ink)" badge={badge} style={badge.kind === 'logo' ? undefined : { boxShadow: `inset 0.1em 0 0 ${fill}` }} />
    </span>
  ) : null;
  const nameRow = (
    <span style={{ fontSize: Fn }}>
      <FlapRow text={name} length={nameLen} delay={inPlace ? 0 : 50} stagger={15} steps={0} {...tile} label={team?.name ?? 'Bid'} />
    </span>
  );
  const value = (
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
            className="absolute"
            style={{
              top: geo.top,
              height: geo.height,
              left: geo.left,
              width: geo.width,
              background: fill,
              borderTop: '2px solid #000',
              borderBottom: '2px solid #000',
              padding: `0 ${Math.min(48, geo.width * 0.04)}px`,
            }}
          >
            {geo.twoRow ? (
              <div className="h-full flex flex-col justify-center" style={{ gap: Fv * 0.12 }}>
                <div className="flex items-center" style={{ gap: Fn * 0.25 }}>
                  {chip}
                  {nameRow}
                </div>
                <div className="flex justify-end">{value}</div>
              </div>
            ) : (
              <div className="h-full flex items-center" style={{ gap: Fn * 0.35 }}>
                {chip}
                {nameRow}
                <span className="flex-1" />
                {value}
              </div>
            )}
          </motion.div>
        )}
      </motion.div>
    </ReducedCtx.Provider>
  );
};
