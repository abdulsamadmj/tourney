import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { Crest, EASE, Fit, HalftonePhoto, INK, InkStamp, fillOf, inkOn, useAutoDone, useBox } from './shared';

/**
 * SOLD, minimal: the club's album page (team band: crest + name) slides up, the player's sticker
 * (photo + name) is pressed onto it, a SOLD stamp lands, and the price prints beside it with the
 * team's purse left. Price static from 1.2s to 4.3s. Skippable (host).
 *
 *   0–280     sheet up
 *   450–610   sticker slaps in
 *   900–970   SOLD stamp (one-frame paper flash, 4px nudge)
 *   1100      price prints + vermilion underbar (1250)
 *   1400      purse left
 *   4300–4700 sheet lifts
 */
const TOTAL = 4800;
const SLAM: [number, number, number, number] = [0.55, 0, 0.9, 0.5];

const Print: React.FC<{ at: number; reduced: boolean; children: React.ReactNode; style?: React.CSSProperties }> = ({ at, reduced, children, style }) => (
  <motion.div
    style={{ overflow: 'hidden', ...style }}
    initial={reduced ? false : { clipPath: 'inset(0 0 100% 0)' }}
    animate={{ clipPath: 'inset(0 0 0% 0)' }}
    transition={{ delay: at / 1000, duration: 0.1, ease: 'linear' }}
  >
    {children}
  </motion.div>
);

export const PressSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  useAutoDone(onDone, TOTAL);

  const team = (event.team && live.teamsById[event.team.id]) || event.team;
  const includesNew = (team?.members ?? []).some(m => m.player_id === event.player.id);
  const purseLeft = includesNew ? walletLeft(team) : Math.max(0, walletLeft(team) - event.price);

  const W = box.w;
  const H = box.h;
  const landscape = W > H * 1.1;

  const geo = useMemo(() => {
    if (!W || !H) return null;
    const M = landscape ? Math.max(16, Math.min(56, W * 0.03)) : 14;
    const pageW = landscape ? Math.min(W * 0.46, (H - 2 * M) * 0.82) : W - 2 * M;
    const pageH = landscape ? H - 2 * M : Math.min(H * 0.6, pageW * 1.3);
    const band = Math.max(40, pageH * 0.12);
    const inner = pageH - band;
    let sh = inner * 0.7;
    let sw = sh * 0.78;
    if (sw > pageW * 0.8) {
      sw = pageW * 0.8;
      sh = sw / 0.78;
    }
    const sx = (pageW - sw) / 2;
    const sy = band + inner * 0.07;
    const right = landscape
      ? { x: M + pageW + W * 0.05, y: M, w: W - (M + pageW + W * 0.05) - M, h: H - 2 * M }
      : { x: M + 4, y: M + pageH + 12, w: W - 2 * M - 8, h: H - (M + pageH + 12) - M };
    return { M, pageW, pageH, band, sw, sh, sx, sy, right };
  }, [W, H, landscape]);

  if (!geo) return <div ref={ref} className="mp-ov" />;

  const fill = team ? fillOf(team) : 'var(--mp-verm)';
  const bandInk = team ? inkOn(team) : INK;
  const { right } = geo;
  const digits = String(event.price).length;
  const priceSize = Math.min(landscape ? H * 0.3 : H * 0.14, (right.w * 0.82) / (digits * 0.82));
  const l2 = landscape ? Math.max(18, H * 0.056) : Math.max(18, H * 0.035);
  const stampW = Math.min(geo.sw * 1.05, geo.pageW * 0.7);
  const stampH = stampW * (150 / (4 * 84 + 80));
  const stampLeft = Math.min(geo.sx + geo.sw * 0.72 - stampW / 2, geo.pageW - stampW * 0.92);
  const stampTop = geo.sy + geo.sh + stampW * 0.5 * Math.sin((8 * Math.PI) / 180) + 2;

  return (
    <div ref={ref} className="mp-ov">
      <motion.div
        className="mp-sheet"
        initial={reduced ? { opacity: 0 } : { y: H }}
        animate={reduced ? { opacity: 1 } : { y: [H, 0, 0, -H * 1.06] }}
        exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: -H * 1.06, transition: { duration: 0.26, ease: SLAM } }}
        transition={reduced ? { duration: 0.15 } : { duration: TOTAL / 1000, times: [0, 0.28 / 4.8, 4.3 / 4.8, 4.7 / 4.8], ease: [EASE, 'linear', SLAM] }}
      >
        {!reduced && (
          <motion.div
            className="absolute inset-0 pointer-events-none"
            style={{ background: '#FFFDF6', zIndex: 30 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0, 0.55, 0] }}
            transition={{ duration: 1.0, times: [0, 0.9, 0.93, 1] }}
          />
        )}
        <motion.div
          className="absolute inset-0"
          initial={{ x: 0 }}
          animate={reduced ? {} : { x: [0, 0, 4, -2, 0] }}
          transition={{ duration: 1.06, times: [0, 0.9 / 1.06, 0.93 / 1.06, 0.97 / 1.06, 1] }}
        >
          {/* the album page */}
          <div className="mp-album" style={{ left: geo.M, top: geo.M, width: geo.pageW, height: geo.pageH }}>
            <div className="mp-album-band" style={{ height: geo.band, background: fill, color: bandInk, fontSize: geo.band * 0.46 }}>
              <Crest team={team} size="1.4em" style={{ borderColor: bandInk }} />
              <Fit className="mp-album-name">{team?.name ?? 'Unknown team'}</Fit>
            </div>
            <div className="mp-slot" style={{ left: geo.sx, top: geo.sy, width: geo.sw, height: geo.sh }} />

            {/* the sticker */}
            <motion.div
              className="absolute"
              style={{ left: geo.sx, top: geo.sy, width: geo.sw, height: geo.sh, zIndex: 2 }}
              initial={reduced ? false : { scale: 1.45, rotate: -6, y: -geo.sh * 0.1, opacity: 0 }}
              animate={{ scale: 1, rotate: 1.2, y: 0, opacity: 1 }}
              transition={reduced ? { duration: 0 } : { delay: 0.45, duration: 0.16, ease: SLAM, opacity: { delay: 0.45, duration: 0.01 } }}
            >
              <motion.div
                className="absolute inset-0"
                style={{ background: INK }}
                initial={reduced ? { x: 6, y: 6 } : { x: 18, y: 18 }}
                animate={{ x: 6, y: 6 }}
                transition={{ delay: reduced ? 0 : 0.45, duration: 0.16, ease: SLAM }}
              />
              <div className="mp-hero-sticker" style={{ position: 'absolute', inset: 0, padding: geo.sh * 0.03 }}>
                <HalftonePhoto player={event.player} pitch={Math.max(3.5, geo.sh / 110)} />
                <div className="mp-hs-strip" style={{ height: geo.sh * 0.15, padding: `0 ${geo.sh * 0.04}px` }}>
                  <Fit className="mp-strip-name" max={geo.sh * 0.085} style={{ display: 'flex', justifyContent: 'center' }}>
                    {event.player.full_name}
                  </Fit>
                </div>
              </div>
            </motion.div>

            {/* SOLD, below the name strip, over the slot edge */}
            <motion.div
              className="absolute"
              style={{ left: stampLeft, top: Math.min(stampTop, geo.pageH - stampH * 0.9), width: stampW, rotate: -8, zIndex: 3 }}
              initial={reduced ? false : { scale: 1.25, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={reduced ? { duration: 0 } : { delay: 0.9, duration: 0.07, ease: SLAM, opacity: { delay: 0.9, duration: 0.01 } }}
            >
              <InkStamp text="SOLD" color="var(--mp-verm)" plate="var(--surface)" style={{ width: '100%' }} seed={event.seq} />
            </motion.div>
          </div>

          {/* price + purse left */}
          <div className="mp-receipt" style={{ left: right.x, top: right.y, width: right.w, height: right.h, justifyContent: 'center', gap: l2 * 0.5 }}>
            <Print at={1100} reduced={reduced} style={{ overflow: 'visible' }}>
              <div className="flex items-end" style={{ gap: '0.3em' }}>
                <span className="mp-rc-price" style={{ fontSize: priceSize }}>
                  <motion.span
                    className="mp-hl"
                    style={{ left: 0, right: '-0.04em', bottom: '0.05em', height: '0.4em' }}
                    initial={reduced ? false : { clipPath: 'inset(0 100% 0 0)' }}
                    animate={{ clipPath: 'inset(0 0% 0 0)' }}
                    transition={{ delay: reduced ? 0 : 1.25, duration: 0.2, ease: EASE }}
                  />
                  <span style={{ position: 'relative' }}>{event.price}</span>
                </span>
                <em className="mp2-serif" style={{ fontSize: l2, lineHeight: 1.3 }}>
                  tkn
                </em>
              </div>
            </Print>
            <Print at={1400} reduced={reduced}>
              <div className="mp-rc-purse" style={{ fontSize: l2 }}>
                <b>{purseLeft}</b>
                <em className="mp2-serif">tkn left</em>
              </div>
            </Print>
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
};
