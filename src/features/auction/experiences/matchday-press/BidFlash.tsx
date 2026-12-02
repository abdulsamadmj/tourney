import React, { useId, useLayoutEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { Team } from '@/types/database.types';
import type { BidEvent, OverlayProps } from '../types';
import { Crest, EASE, INK, InkStamp, fillOf, inkOn, pad2, readAnchor, useAutoDone, useBox, useFitText, type AnchorRect } from './shared';

/** Angles a rapid stack cycles through (kept within ±4°). */
const ANGLES = [-4, 3, -2, 4];
const angleFor = (seq: number, max: number) => {
  const a = ANGLES[((seq % 4) + 4) % 4];
  return Math.max(-max, Math.min(max, a));
};
const SLAM: [number, number, number, number] = [0.55, 0, 0.9, 0.5];

interface TicketData {
  key: string;
  team: Team | null;
  amount: number;
  seq: number;
}

type Mode = 'enter' | 'slap' | 'burst' | 'static' | 'still';

function ticketPath(w: number, h: number) {
  const r = h * 0.1;
  return `M0 0 H${w} V${h / 2 - r} A${r} ${r} 0 0 0 ${w} ${h / 2 + r} V${h} H0 V${h / 2 + r} A${r} ${r} 0 0 0 0 ${h / 2 - r} Z`;
}

const FitOne: React.FC<{ text: string; max: number; className: string; color: string }> = ({ text, max, className, color }) => {
  const ref = useFitText<HTMLDivElement>([text], max);
  return (
    <div ref={ref} className={className} style={{ color, minWidth: 0, flex: 1 }}>
      <span data-fit style={{ display: 'block', width: 'max-content', whiteSpace: 'nowrap' }}>
        {text}
      </span>
    </div>
  );
};

const Ticket: React.FC<{ t: TicketData; w: number; h: number; mode: Mode; lotNo: number; bidNo: number; burst: number; reduced: boolean }> = ({
  t,
  w,
  h,
  mode,
  lotNo,
  bidNo,
  burst,
  reduced,
}) => {
  const clip = useId().replace(/:/g, '');
  const fill = fillOf(t.team);
  const ink = inkOn(t.team);
  const d = ticketPath(w, h);
  const live = mode !== 'static' && mode !== 'still' && !reduced;
  const showName = mode !== 'burst';
  const nameAt = mode === 'enter' ? 0.14 : 0.06;
  const valueAt = mode === 'enter' ? 0.22 : mode === 'slap' ? 0.12 : 0.05;
  const stubX = w * 0.86;
  const mono = Math.max(12, h * 0.065);
  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <clipPath id={`tk${clip}`}>
            <path d={d} />
          </clipPath>
        </defs>
        <path d={d} transform="translate(6 6)" fill={INK} />
        <path d={d} fill={fill} />
        <line x1={stubX} x2={stubX} y1={h * 0.06} y2={h * 0.94} stroke={ink} strokeWidth={2} strokeDasharray="2 7" strokeLinecap="round" />
        <path d={d} fill="none" stroke={INK} strokeWidth={1.5} />
      </svg>
      <div className="mp-ticket-speck" style={{ clipPath: `path('${d}')` }} />
      <div className="mp-tk">
        <div className="mp-tk-main" style={{ width: stubX, padding: `${h * 0.08}px ${w * 0.035}px ${h * 0.06}px ${w * 0.06}px` }}>
          <span className="mp-mono" style={{ color: ink, fontSize: mono }}>
            Admit one · bid No. {bidNo}
          </span>
          <motion.div
            className="mp-tk-row"
            style={{ gap: h * 0.05 }}
            initial={live ? { opacity: 0, x: -12 } : false}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: nameAt, duration: 0.12, ease: EASE }}
          >
            <Crest team={t.team} size={`${Math.round(h * 0.24)}px`} style={{ borderColor: ink }} />
            {showName ? (
              <FitOne text={t.team?.name ?? 'Bid'} max={h * 0.25} className="mp-tk-name" color={ink} />
            ) : (
              <FitOne text={t.team?.name ?? 'Bid'} max={h * 0.13} className="mp-tk-name" color={ink} />
            )}
          </motion.div>
          <div className="mp-tk-row" style={{ alignItems: 'flex-end', gap: h * 0.06 }}>
            <em className="mp-serif" style={{ color: ink, fontSize: Math.max(18, h * 0.16), lineHeight: 1, paddingBottom: h * 0.05 }}>
              bids
            </em>
            <motion.div
              style={{ flex: 1, minWidth: 0, rotate: 2, transformOrigin: '0% 80%' }}
              initial={live ? { scale: 1.5, opacity: 0 } : false}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: valueAt, duration: 0.1, ease: SLAM, opacity: { delay: valueAt, duration: 0.01 } }}
            >
              <FitOne text={String(t.amount)} max={h * 0.6} className="mp-tk-val" color={ink} />
            </motion.div>
          </div>
        </div>
        <div className="mp-tk-stub" style={{ left: stubX, width: w - stubX }}>
          {mode === 'burst' ? (
            <motion.div
              style={{ width: h * 0.82, rotate: -90 }}
              initial={reduced ? false : { scale: 1.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.04, duration: 0.08, ease: SLAM, opacity: { delay: 0.04, duration: 0.01 } }}
            >
              <InkStamp text={`${burst} BIDS`} color="var(--mp-petrol)" plate="var(--surface)" style={{ width: '100%' }} seed={burst} />
            </motion.div>
          ) : (
            <span className="mp-mono mp-tk-stubtext" style={{ color: ink, fontSize: mono }}>
              Lot {pad2(lotNo)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export const PressBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact, burst = 1 }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  const isBurst = burst >= 3;

  // Freeze the stack at mount: this bid on top of up to two earlier bids still on screen.
  const tickets = useMemo<TicketData[]>(() => {
    const top: TicketData = { key: event.id, team: event.team, amount: event.amount, seq: event.seq };
    if (burst < 2) return [top];
    const list = live.currentBids;
    const idx = list.findIndex(b => b.id === event.bid.id);
    const older: TicketData[] = [];
    if (idx >= 0) {
      let t = Date.parse(list[idx].created_at);
      for (let j = idx + 1; j < list.length && older.length < 2; j++) {
        const tj = Date.parse(list[j].created_at);
        if (!(t - tj < 1000) && !isBurst) break;
        if (isBurst && older.length >= Math.min(burst, 3) - 1) break;
        const b = list[j];
        older.push({ key: b.id, team: b.team ?? live.teamsById[b.team_id] ?? null, amount: b.amount, seq: event.seq - 1 - older.length });
        t = tj;
      }
    }
    return [...older.reverse(), top];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const stacked = tickets.length > 1;
  const total = isBurst ? 600 : stacked ? 1000 : 1240;
  useAutoDone(onDone, total);

  // Land over the stats block (never over the clock, ledger, name, photo or bid band).
  const [zone, setZone] = useState<AnchorRect | null>(null);
  useLayoutEffect(() => {
    if (compact) return;
    const z = readAnchor('ticket-zone', true);
    const r = ref.current?.getBoundingClientRect();
    if (z && r) setZone({ x: z.x - r.left, y: z.y - r.top, w: z.w, h: z.h });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lotIdx = live.auctionPlayers.findIndex(ap => ap.player_id === (event.player?.id ?? live.currentPlayer?.id));
  const lotNo = lotIdx >= 0 ? lotIdx + 1 : 1;
  const bidCount = live.currentBids.length || 1;

  const W = box.w;
  const H = box.h;
  const phone = W > 0 && (W < 720 || H > W * 1.15);
  let tw: number, th: number, cx: number, cy: number, maxAngle = 4;
  if (compact) {
    tw = Math.min(W * 0.86, 480);
    th = tw * 0.42;
    cx = W / 2;
    cy = H * 0.46;
  } else if (phone) {
    tw = W - 24 - 14;
    th = Math.min(H * 0.21, tw * 0.48);
    cx = W / 2 - 4;
    cy = H * 0.8;
    maxAngle = 2;
  } else if (zone) {
    tw = zone.w;
    th = Math.min(Math.max(zone.h, H * 0.26), tw * 0.5);
    cx = zone.x + zone.w / 2;
    cy = zone.y + zone.h / 2;
  } else {
    tw = W * 0.34;
    th = H * 0.26;
    cx = W * 0.55;
    cy = H * 0.47;
  }
  const n = tickets.length;
  const step = phone ? 6 : 12;
  const baseX = cx - tw / 2 - (n - 1) * (step / 2);
  const baseY = cy - th / 2 - (n - 1) * (step / 2);
  const far = W + tw;
  const tearAt = isBurst ? 0.38 : 0.7;
  const tearDur = isBurst ? 0.22 : 0.3;

  const containerAnim = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.15 } }
    : stacked
      ? {
          initial: { x: 0, rotate: 0 },
          animate: { x: [0, 0, -far], rotate: [0, 0, -5] },
          transition: { duration: tearAt + tearDur, times: [0, tearAt / (tearAt + tearDur), 1], ease: ['linear', [0.5, 0, 0.9, 0.4]] as never },
        }
      : { initial: false as const, animate: {} };

  return (
    <div ref={ref} className="mp-ov">
      {W > 0 && (
        <motion.div className="absolute inset-0" style={{ transformOrigin: `${cx}px ${cy}px` }} {...containerAnim} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
          {tickets.map((t, i) => {
            const top = i === n - 1;
            const mode: Mode = !top ? 'static' : reduced ? 'still' : isBurst ? 'burst' : stacked ? 'slap' : 'enter';
            const angle = angleFor(t.seq, maxAngle);
            const x0 = baseX + i * step;
            const y0 = baseY + i * step;
            let anim: Record<string, unknown>;
            if (mode === 'enter') {
              const from = -(x0 + tw + 60);
              anim = {
                initial: { x: from, y: 0, rotate: angle },
                animate: { x: [from, 12, 0, 0, -far], rotate: [angle, angle, angle, angle, angle - 5] },
                transition: { duration: 1.24, times: [0, 0.145, 0.177, 0.758, 1], ease: [EASE, EASE, 'linear', [0.5, 0, 0.9, 0.4]] },
              };
            } else if (mode === 'slap' || mode === 'burst') {
              anim = {
                initial: { scale: 1.14, rotate: angle + 2, y: -12 },
                animate: { scale: 1, rotate: angle, y: 0 },
                transition: { duration: mode === 'burst' ? 0.09 : 0.11, ease: SLAM },
              };
            } else {
              anim = { initial: false, animate: { rotate: angle } };
            }
            return (
              <motion.div key={t.key} className="mp-ticket" style={{ left: x0, top: y0, width: tw, height: th }} {...anim}>
                <motion.div
                  className="absolute inset-0"
                  initial={{ y: 0 }}
                  animate={mode === 'enter' || mode === 'slap' ? { y: [0, 0, 4, 0] } : {}}
                  transition={mode === 'enter' ? { duration: 0.41, times: [0, 0.805, 0.9, 1] } : { duration: 0.3, times: [0, 0.75, 0.87, 1] }}
                >
                  <Ticket t={t} w={tw} h={th} mode={mode} lotNo={lotNo} bidNo={top ? bidCount : Math.max(1, bidCount - (n - 1 - i))} burst={burst} reduced={reduced} />
                </motion.div>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
};
