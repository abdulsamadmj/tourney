import React, { useLayoutEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { Team } from '@/types/database.types';
import type { BidEvent, OverlayProps } from '../types';
import { Crest, EASE, INK, fillOf, inkOn, nameLines, readAnchor, useAutoDone, useBox, useFitText, type AnchorRect } from './shared';

/**
 * BID: a slim team-colour ticket slides in (220ms), the amount is stamped on (110ms), it tears
 * away at 940ms. Team (crest + name) and amount only. Rapid bids stack (max 3), bursts show
 * crest + amount. It lands over the ledger (never the face, the clock or the hero bid).
 */
const ANGLES = [-3, 2, -2, 3];
const angleFor = (seq: number) => ANGLES[((seq % 4) + 4) % 4];
const SLAM: [number, number, number, number] = [0.55, 0, 0.9, 0.5];

interface TicketData {
  key: string;
  team: Team | null;
  amount: number;
  seq: number;
}
type Mode = 'enter' | 'slap' | 'burst' | 'static' | 'still';

function ticketPath(w: number, h: number) {
  const r = h * 0.12;
  return `M0 0 H${w} V${h / 2 - r} A${r} ${r} 0 0 0 ${w} ${h / 2 + r} V${h} H0 V${h / 2 + r} A${r} ${r} 0 0 0 0 ${h / 2 - r} Z`;
}

const FitOne: React.FC<{ text: string; max: number; className: string; color: string; split?: boolean }> = ({ text, max, className, color, split }) => {
  const ref = useFitText<HTMLDivElement>([text], max);
  const lines = split ? nameLines(text) : [text];
  return (
    <div ref={ref} className={className} style={{ color, minWidth: 0, flex: 1 }}>
      {lines.map((l, i) => (
        <span key={i} data-fit style={{ display: 'block', width: 'max-content', whiteSpace: 'nowrap' }}>
          {l}
        </span>
      ))}
    </div>
  );
};

const Ticket: React.FC<{ t: TicketData; w: number; h: number; mode: Mode; reduced: boolean }> = ({ t, w, h, mode, reduced }) => {
  const fill = fillOf(t.team);
  const ink = inkOn(t.team);
  const d = ticketPath(w, h);
  const live = mode !== 'static' && mode !== 'still' && !reduced;
  const nameAt = mode === 'enter' ? 0.14 : 0.04;
  const valueAt = mode === 'enter' ? 0.22 : 0.06;
  const cut = w * 0.6;
  return (
    <div className="absolute inset-0">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="absolute inset-0" style={{ overflow: 'visible' }}>
        <path d={d} transform="translate(6 6)" fill={INK} />
        <path d={d} fill={fill} />
        <line x1={cut} x2={cut} y1={h * 0.1} y2={h * 0.9} stroke={ink} strokeWidth={2} strokeDasharray="2 7" strokeLinecap="round" />
        <path d={d} fill="none" stroke={INK} strokeWidth={1.5} />
      </svg>
      <div className="mp-tk" style={{ gridTemplateColumns: `${cut}px minmax(0, 1fr)` }}>
        <motion.div
          className="mp-tk-team"
          style={{ gap: h * 0.08, paddingLeft: h * 0.24, paddingRight: h * 0.12 }}
          initial={live ? { opacity: 0, x: -12 } : false}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: nameAt, duration: 0.12, ease: EASE }}
        >
          <Crest team={t.team} size={`${Math.round(h * 0.36)}px`} style={{ borderColor: ink }} />
          {mode !== 'burst' && <FitOne text={t.team?.name ?? 'Bid'} max={h * 0.24} className="mp-tk-name" color={ink} split />}
        </motion.div>
        <motion.div
          className="mp-tk-val-wrap"
          style={{ padding: `0 ${h * 0.24}px 0 ${h * 0.12}px` }}
          initial={live ? { scale: 1.5, opacity: 0 } : false}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: valueAt, duration: 0.1, ease: SLAM, opacity: { delay: valueAt, duration: 0.01 } }}
        >
          <FitOne text={String(t.amount)} max={h * 0.58} className="mp-tk-val" color={ink} />
        </motion.div>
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
        older.push({ key: b.id, team: live.teamsById[b.team_id] ?? b.team ?? null, amount: b.amount, seq: event.seq - 1 - older.length });
        t = tj;
      }
    }
    return [...older.reverse(), top];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const stacked = tickets.length > 1;
  const total = isBurst ? 600 : stacked ? 1000 : 1240;
  useAutoDone(onDone, total);

  // Where to land: the ledger, else over the name block (below the face).
  const [zone, setZone] = useState<AnchorRect | null>(null);
  useLayoutEffect(() => {
    if (compact) return;
    const z = readAnchor('ticket-zone', true) ?? readAnchor('info', true);
    const r = ref.current?.getBoundingClientRect();
    if (z && r) setZone({ x: z.x - r.left, y: z.y - r.top, w: z.w, h: z.h });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const W = box.w;
  const H = box.h;
  let tw: number, th: number, cx: number, cy: number;
  if (compact || !zone) {
    tw = Math.min(W * 0.86, 520);
    th = tw * 0.34;
    cx = W / 2;
    cy = H * 0.5;
  } else {
    tw = Math.max(Math.min(W - 24, 300), zone.w);
    th = Math.min(tw * 0.36, Math.max(zone.h * 0.9, 64));
    cx = Math.min(W - tw / 2 - 12, Math.max(tw / 2 + 12, zone.x + zone.w / 2));
    cy = Math.min(H - th / 2 - 14, zone.y + zone.h / 2);
  }
  const n = tickets.length;
  const step = Math.max(6, th * 0.06);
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
            const angle = angleFor(t.seq);
            const x0 = baseX + i * step;
            const y0 = baseY + i * step;
            let anim: Record<string, unknown>;
            if (mode === 'enter') {
              const from = -(x0 + tw + 60);
              anim = {
                initial: { x: from, rotate: angle },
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
                  <Ticket t={t} w={tw} h={th} mode={mode} reduced={reduced} />
                </motion.div>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
};
