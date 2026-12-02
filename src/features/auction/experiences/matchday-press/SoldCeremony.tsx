import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import type { Player } from '@/types/database.types';
import type { OverlayProps, SoldEvent } from '../types';
import { monogram, walletLeft } from '../../live';
import { Crest, EASE, Fit, HalftonePhoto, INK, InkStamp, fillOf, inkOn, nameLines, pad2, useAutoDone, useBox, useFitText } from './shared';

/**
 * SOLD: a flat, full-bleed album spread on opaque stock.
 *   0–300     the sheet slides up; lot and player name are already printed on the right
 *   600–760   the sticker slaps into a double-size slot on the club's album page
 *   1200–1290 rubber SOLD stamp hits the sticker's corner (one-frame paper flash, 4px nudge)
 *   1700–2350 the receipt prints: to · club · for · price (+ vermilion underbar)
 *   2350–4500 level hold
 *   4500–4900 the sheet lifts off
 */
const TOTAL = 5000;
const s = (ms: number) => ms / 1000;
const SLAM: [number, number, number, number] = [0.55, 0, 0.9, 0.5];

const FitLines: React.FC<{ lines: string[]; size: number; className: string; style?: React.CSSProperties }> = ({ lines, size, className, style }) => {
  const ref = useFitText<HTMLDivElement>([lines.join('|')], size);
  return (
    <div ref={ref} className={className} style={{ width: '100%', ...style }}>
      {lines.map((l, i) => (
        <span key={i} data-fit style={{ display: 'block', width: 'max-content', whiteSpace: 'nowrap' }}>
          {l}
        </span>
      ))}
    </div>
  );
};

const Print: React.FC<{ at: number; reduced: boolean; children: React.ReactNode; style?: React.CSSProperties }> = ({ at, reduced, children, style }) => (
  <motion.div
    style={{ overflow: 'hidden', ...style }}
    initial={reduced || at === 0 ? false : { clipPath: 'inset(0 0 100% 0)' }}
    animate={{ clipPath: 'inset(0 0 0% 0)' }}
    transition={{ delay: s(at), duration: 0.1, ease: 'linear' }}
  >
    {children}
  </motion.div>
);

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const PressSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  useAutoDone(onDone, TOTAL);

  const team = (event.team && live.teamsById[event.team.id]) || event.team;
  const maxSquad = Math.max(2, Math.min(18, live.settings?.max_squad_size ?? 10));
  const members = team?.members ?? [];
  const includesNew = members.some(mm => mm.player_id === event.player.id);
  const others = members.filter(mm => mm.player_id !== event.player.id);
  const before = Math.min(maxSquad - 1, others.length);
  const tokensLeft = includesNew ? walletLeft(team) : Math.max(0, walletLeft(team) - event.price);
  const lotIdx = live.auctionPlayers.findIndex(ap => ap.player_id === event.player.id);

  const playersById = useMemo(() => {
    const map: Record<string, Player | undefined> = {};
    live.auctionPlayers.forEach(ap => {
      if (ap.player) map[ap.player_id] = ap.player;
    });
    return map;
  }, [live.auctionPlayers]);

  const W = box.w;
  const H = box.h;
  const landscape = W > H * 1.15;
  const cols = Math.max(4, Math.ceil((maxSquad - 1 + 6) / 3));

  const geo = useMemo(() => {
    if (!W || !H) return null;
    const M = landscape ? Math.max(20, Math.min(48, W * 0.025)) : 12;
    const unit = Math.min(H, W * 0.75);
    const gap = Math.max(6, unit * 0.013);
    const pad = Math.max(10, unit * 0.022);
    const band = landscape ? Math.max(48, H * 0.1) : 44;
    const maxPageW = landscape ? (W - 2 * M) * 0.56 : W - 2 * M;
    const maxPageH = landscape ? H - 2 * M : H * 0.42;
    let cellH = (maxPageH - band - pad * 2 - gap * 2) / 3;
    let cellW = cellH * 0.78;
    if (cols * cellW + (cols - 1) * gap + pad * 2 > maxPageW) {
      cellW = (maxPageW - pad * 2 - (cols - 1) * gap) / cols;
      cellH = cellW / 0.78;
    }
    const pageW = cols * cellW + (cols - 1) * gap + pad * 2;
    const pageH = band + pad * 2 + gap * 2 + cellH * 3;
    const pageX = M;
    const pageY = landscape ? (H - pageH) / 2 : M;
    const at = (col: number, row: number, cw = 1, rh = 1): Cell => ({
      x: pad + col * (cellW + gap),
      y: band + pad + row * (cellH + gap),
      w: cw * cellW + (cw - 1) * gap,
      h: rh * cellH + (rh - 1) * gap,
    });
    const badge = at(0, 0, 2, 1);
    const hero = at(cols - 2, 0, 2, 2);
    const small: Cell[] = [];
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < cols; col++) {
        if (row === 0 && col < 2) continue;
        if (row < 2 && col >= cols - 2) continue;
        small.push(at(col, row));
      }
    const rc = landscape
      ? { x: pageX + pageW + W * 0.035, y: M, w: W - M - (pageX + pageW + W * 0.035), h: H - 2 * M }
      : { x: M + 6, y: pageY + pageH + 14, w: W - 2 * M - 12, h: H - (pageY + pageH + 14) - M };
    return { M, gap, pad, band, cellW, cellH, pageW, pageH, pageX, pageY, badge, hero, small, rc };
  }, [W, H, landscape, cols]);

  if (!geo) return <div ref={ref} className="mp-ov" />;

  const fill = team ? fillOf(team) : 'var(--mp-verm)';
  const bandInk = team ? inkOn(team) : INK;
  const { hero, rc } = geo;
  const heroAbs = { x: geo.pageX + hero.x, y: geo.pageY + hero.y };
  const squadOthers = Array.from({ length: maxSquad }, (_, k) => k).filter(k => k !== before);
  const rcUnit = landscape ? Math.min(H, rc.w * 1.35) : Math.min(H * 0.62, W * 1.15);
  const priceMax = Math.min(landscape ? H * 0.26 : H * 0.11, (rc.w * 0.8) / (String(event.price).length * 0.8));
  const stampW = hero.w * 1.12;
  const stampH = stampW * (150 / (4 * 84 + 80));

  return (
    <div ref={ref} className="mp-ov">
      <motion.div
        className="mp-sheet"
        initial={reduced ? { opacity: 0 } : { y: H }}
        animate={reduced ? { opacity: 1 } : { y: [H, 0, 0, -H * 1.06] }}
        exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: -H * 1.06, transition: { duration: 0.26, ease: SLAM } }}
        transition={reduced ? { duration: 0.15 } : { duration: s(TOTAL), times: [0, 0.3 / 5, 4.5 / 5, 4.9 / 5], ease: [EASE, 'linear', SLAM] }}
      >
        {/* one-frame paper flash as the stamp lands */}
        {!reduced && (
          <motion.div
            className="absolute inset-0 pointer-events-none"
            style={{ background: '#FFFDF6', zIndex: 30 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0, 0.6, 0] }}
            transition={{ duration: 1.31, times: [0, 1.2 / 1.31, 1.24 / 1.31, 1] }}
          />
        )}

        {/* 4px nudge on impact */}
        <motion.div
          className="absolute inset-0"
          initial={{ x: 0, y: 0 }}
          animate={reduced ? {} : { x: [0, 0, 4, -2, 0], y: [0, 0, 2, 0, 0] }}
          transition={{ duration: 1.38, times: [0, 1.27 / 1.38, 1.3 / 1.38, 1.34 / 1.38, 1] }}
        >
          {/* ---------- album page ---------- */}
          <motion.div
            className="mp-album"
            style={{ left: geo.pageX, top: geo.pageY, width: geo.pageW, height: geo.pageH }}
            initial={{ y: 0 }}
            animate={reduced ? {} : { y: [0, 0, 5, 0] }}
            transition={{ duration: 0.86, times: [0, 0.76 / 0.86, 0.8 / 0.86, 1] }}
          >
            <div className="mp-album-band" style={{ height: geo.band, background: fill, color: bandInk }}>
              <Crest team={team} size={`${geo.band * 0.64}px`} />
              <Fit className="mp-album-name" max={geo.band * 0.5}>{team?.name ?? 'Unknown team'}</Fit>
              <span className="mp-mono" style={{ fontSize: Math.max(11, geo.band * 0.16), textAlign: 'right', lineHeight: 1.25, whiteSpace: 'nowrap' }}>
                Squad
                <br />
                {pad2(before + 1)} of {pad2(maxSquad)}
              </span>
            </div>

            {/* club badge card */}
            <div className="mp-badge-card" style={{ left: geo.badge.x, top: geo.badge.y, width: geo.badge.w, height: geo.badge.h, gap: geo.cellW * 0.1, padding: geo.cellW * 0.08 }}>
              <Crest team={team} size={`${Math.min(geo.badge.h * 0.66, geo.cellW * 0.9)}px`} />
              <div className="flex flex-col" style={{ minWidth: 0, gap: 4 }}>
                <span className="mp-mono" style={{ fontSize: Math.max(11, geo.cellH * 0.06) }}>No. 01 · club badge</span>
                <span className="mp-serif" style={{ fontSize: Math.max(14, geo.cellH * 0.13), lineHeight: 1 }}>the squad</span>
                <span className="font-display mp-x" style={{ fontWeight: 900, fontSize: Math.max(16, geo.cellH * 0.17), lineHeight: 1, letterSpacing: '-0.03em' }}>{monogram(team?.name)}</span>
              </div>
            </div>

            {geo.small.slice(0, squadOthers.length).map((c, i) => {
              const k = squadOthers[i];
              if (k < before) {
                const mem = others[k];
                const p = mem?.player ?? (mem ? playersById[mem.player_id] : undefined);
                return (
                  <div key={k} className="mp-slot-filled" style={{ left: c.x, top: c.y, width: c.w, height: c.h }}>
                    <HalftonePhoto player={p ?? { photo_url: null, full_name: '?' }} pitch={3} muted misreg={false} />
                    <span className="mp-mono">{pad2(k + 2)} {p ? p.full_name.split(' ').slice(-1)[0] : ''}</span>
                  </div>
                );
              }
              return (
                <div key={k} className="mp-slot" style={{ left: c.x, top: c.y, width: c.w, height: c.h, fontSize: c.h * 0.2 }}>
                  {pad2(k + 2)}
                </div>
              );
            })}

            {/* the empty double slot, waiting */}
            <div className="mp-slot" data-next="" style={{ left: hero.x, top: hero.y, width: hero.w, height: hero.h, fontSize: hero.h * 0.16 }}>
              {pad2(before + 2)}
            </div>
          </motion.div>

          {/* ---------- the sticker ---------- */}
          <motion.div
            className="absolute"
            style={{ left: heroAbs.x, top: heroAbs.y, width: hero.w, height: hero.h, zIndex: 5 }}
            initial={reduced ? false : { scale: 1.5, rotate: -6, y: -hero.h * 0.12, opacity: 0 }}
            animate={{ scale: 1, rotate: 1.2, y: 0, opacity: 1 }}
            transition={reduced ? { duration: 0 } : { delay: 0.6, duration: 0.16, ease: SLAM, opacity: { delay: 0.6, duration: 0.01 } }}
          >
            <motion.div
              className="absolute inset-0"
              style={{ background: INK }}
              initial={reduced ? { x: 6, y: 6 } : { x: 18, y: 18 }}
              animate={{ x: 6, y: 6 }}
              transition={{ delay: reduced ? 0 : 0.6, duration: 0.16, ease: SLAM }}
            />
            <div className="mp-hero-sticker" style={{ position: 'absolute', inset: 0, padding: hero.h * 0.03, border: '1.5px solid var(--ink)' }}>
              <HalftonePhoto player={event.player} pitch={Math.max(3.5, hero.h / 95)} drift={false} />
              <div className="mp-hs-strip" style={{ height: hero.h * 0.13 }}>
                <Fit className="mp-strip-name" max={hero.h * 0.075} style={{ textAlign: 'center', padding: `0 ${hero.h * 0.03}px` }}>
                  {event.player.full_name}
                </Fit>
              </div>
              <span className="mp-hs-corner" style={{ left: hero.h * 0.05, top: hero.h * 0.05, fontSize: hero.h * 0.065 }}>{event.player.position.replace('_', '-')}</span>
              <span className="mp-hs-corner" style={{ right: hero.h * 0.05, top: hero.h * 0.05, fontSize: hero.h * 0.065, background: 'var(--mp-verm)' }}>
                {event.player.rating}
              </span>
            </div>
          </motion.div>

          {/* ---------- SOLD: lower-right corner, across the slot border, clear of eyes and name ---------- */}
          <motion.div
            className="absolute"
            style={{
              left: Math.min(heroAbs.x + hero.w * 0.62 - stampW / 2, geo.pageX + geo.pageW - stampW * 0.9),
              top: heroAbs.y + hero.h + stampW * 0.5 * Math.sin((8 * Math.PI) / 180) + 2,
              width: stampW,
              rotate: -8,
              zIndex: 6,
            }}
            initial={reduced ? false : { scale: 1.25, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={reduced ? { duration: 0 } : { delay: 1.2, duration: 0.07, ease: SLAM, opacity: { delay: 1.2, duration: 0.01 } }}
          >
            <InkStamp text="SOLD" color="var(--mp-verm)" plate="var(--surface)" style={{ width: '100%' }} seed={event.seq} />
          </motion.div>

          {/* ---------- the receipt column ---------- */}
          <div className="mp-receipt" style={{ left: rc.x, top: rc.y, width: rc.w, height: rc.h, justifyContent: 'center', gap: rcUnit * 0.006 }}>
            <Print at={0} reduced={reduced}>
              <div className="mp-rc-head mp-mono" style={{ fontSize: Math.max(12, rcUnit * 0.02) }}>
                <span style={{ color: 'var(--mp-verm)' }}>Sold</span>
                <span>
                  Lot {pad2(lotIdx + 1)} · {event.bidCount} bid{event.bidCount === 1 ? '' : 's'}
                </span>
              </div>
            </Print>
            <Print at={0} reduced={reduced} style={{ paddingTop: rcUnit * 0.016 }}>
              <FitLines lines={nameLines(event.player.full_name)} size={landscape ? Math.min(H * 0.12, rcUnit * 0.13) : rcUnit * 0.1} className="mp-rc-big" />
            </Print>
            <Print at={1700} reduced={reduced}>
              <em className="mp-serif" style={{ fontSize: landscape ? H * 0.06 : 30, lineHeight: 1.05 }}>to</em>
            </Print>
            <Print at={1800} reduced={reduced}>
              <div className="mp-rc-team">
                <Crest team={team} size={`${landscape ? Math.round(H * 0.067) : 40}px`} />
                <Fit className="mp-rc-teamname" max={landscape ? H * 0.067 : 32}>{team?.name ?? 'Unknown team'}</Fit>
              </div>
            </Print>
            <Print at={1900} reduced={reduced}>
              <em className="mp-serif" style={{ fontSize: landscape ? H * 0.06 : 30, lineHeight: 1.05 }}>for</em>
            </Print>
            <Print at={2000} reduced={reduced} style={{ overflow: 'visible' }}>
              <div className="flex items-end" style={{ gap: '0.5em' }}>
                <span className="mp-rc-price" style={{ fontSize: priceMax }}>
                  <motion.span
                    className="mp-hl"
                    style={{ left: 0, right: '-0.04em', bottom: '0.04em', height: '0.42em' }}
                    initial={reduced ? false : { clipPath: 'inset(0 100% 0 0)' }}
                    animate={{ clipPath: 'inset(0 0% 0 0)' }}
                    transition={{ delay: reduced ? 0 : 2.15, duration: 0.2, ease: EASE }}
                  />
                  <motion.span
                    aria-hidden
                    style={{ position: 'absolute', left: 0, top: 0, color: 'var(--mp-verm)', mixBlendMode: 'multiply' }}
                    initial={reduced ? { opacity: 0 } : { x: 7, y: 7, opacity: 1 }}
                    animate={{ x: 0, y: 0 }}
                    transition={{ delay: reduced ? 0 : 2.3, duration: 0.04 }}
                  >
                    {event.price}
                  </motion.span>
                  <span style={{ position: 'relative' }}>{event.price}</span>
                </span>
                <em className="mp-serif" style={{ fontSize: Math.max(20, priceMax * 0.22), lineHeight: 1.3 }}>tokens</em>
              </div>
            </Print>
            <Print at={2300} reduced={reduced} style={{ paddingTop: rcUnit * 0.02 }}>
              <div className="mp-rc-foot mp-mono" style={{ fontSize: Math.max(12, rcUnit * 0.019) }}>
                <span>{team?.name}: {tokensLeft} tokens left</span>
                <span>Squad {before + 1}/{maxSquad}</span>
              </div>
            </Print>
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
};
