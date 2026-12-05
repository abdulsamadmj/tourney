import React from 'react';
import type { WrappedStats } from '../../../wrapped/contract';
import { summaryCells, summarySquads, summaryTotals, type SummaryCell } from '../../../wrapped/slides';
import { SF_AMBER, SF_INK, SF_MUTED, boardClub, fitTiles, num, tilesEm } from './board';
import { BoardRow } from './flaps';
import { Badge, COL_W, Label, Status } from './parts';

/* =============================================================================
   The stat sheet as the station's full timetable: one board with every number at once.
   A strip of counters (the totals), then the records as departure lines (what, the number
   on flaps, who), then the departures table (club on flaps, pax, fare, top buy). Row heights
   come from one vertical budget so 9 records and 8 clubs fit, and a sparse auction breathes.
   ============================================================================= */

/** Column height (1920 - 262 - 296) and the fixed blocks inside it. */
const COL_H = 1362;
const HEAD_H = 86; // BoardHead: strip + double rule
const STATUS_H = 26 + 52; // margin + flaps
const TOTALS_H = 26 + 24 + 12 + 52; // margin + label + gap + flaps (max)
const FOOT_H = 22 + 4 + 18 + 24; // margin + double rule + gap + mono line
const SEC_GAP = 26; // margin above each section's double rule
const TH_H = 4 + 40; // double rule + table head
const LABEL_W = 214;
const GAP = 20;

/** "480 TKN" -> ["480", "TKN"], "16s" -> ["16", "SEC"], "+130" -> ["+130", ""] (the number stays as given). */
export function splitValue(v: string): [string, string] {
  const m = /^(.*\d)\s*([A-Za-z]+)$/.exec(v.trim());
  if (!m) return [v, ''];
  return [m[1], m[2] === 's' ? 'SEC' : m[2].toUpperCase()];
}

/** Totals strip: silk labels over flap counters, one shared tile size that fits the width. */
const Totals: React.FC<{ stats: WrappedStats; t: number }> = ({ stats, t }) => {
  const totals = summaryTotals(stats);
  const gap = 26;
  const labelPx = (s: string) => s.length * 13 + 4; // silk 24px, upper case, tracked
  let size = 52;
  const width = (s: number) => totals.reduce((w, x) => w + Math.max(tilesEm(x.value.length) * s, labelPx(x.label)), 0) + gap * (totals.length - 1);
  while (size > 24 && width(size) > COL_W) size -= 2;
  return (
    <div style={{ marginTop: 26, display: 'flex', gap, flex: 'none' }}>
      {totals.map((x, i) => (
        <div key={x.key} style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: labelPx(x.label) }}>
          <Label style={{ fontSize: 24 }}>{x.label}</Label>
          <BoardRow text={x.value} size={size} t={t} delay={250 + i * 90} steps={6} stagger={30} ink={i === 0 ? SF_AMBER : SF_INK} label={`${x.value} ${x.label}`} />
        </div>
      ))}
    </div>
  );
};

/** One record as a departure line: label | number on flaps (+ unit) | crest and who. */
const RecordRow: React.FC<{ cell: SummaryCell; h: number; n: number; vs: number; unitW: number; t: number; delay: number; last: boolean }> = ({ cell, h, n, vs, unitW, t, delay, last }) => {
  const [value, unit] = splitValue(cell.value);
  const big = h >= 110;
  const detailSize = big ? 32 : h >= 84 ? 28 : 24;
  return (
    <div className="sfw-tr sfw-sum-rec" style={{ height: h, gap: GAP, borderBottom: last ? 'none' : undefined }}>
      <Label style={{ width: LABEL_W, flex: 'none', fontSize: big ? 28 : 24, color: SF_MUTED }}>{cell.label}</Label>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flex: 'none' }}>
        <BoardRow text={value} length={n} align="right" size={vs} t={t} delay={delay} steps={7} stagger={30} label={cell.value} />
        {unitW > 0 && (
          <span className="sfw-silk" style={{ width: unitW, fontSize: big ? 28 : 22, color: SF_AMBER }}>
            {unit}
          </span>
        )}
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 14, flex: '1 1 auto', minWidth: 0 }}>
        <Badge team={cell.team} size={big ? 46 : 34} />
        <span className="sfw-sum-detail" style={{ fontSize: detailSize }}>
          {cell.detail}
        </span>
      </span>
    </div>
  );
};

/** The full timetable: every stat on one board. */
export function SummaryBoard({ stats, t }: { stats: WrappedStats; t: number }) {
  const cells = summaryCells(stats);
  const nS = cells.length;
  const hasTotals = summaryTotals(stats).length > 0;
  // what is left for the two tables once the fixed blocks are placed
  const fixed = HEAD_H + STATUS_H + (hasTotals ? TOTALS_H : 0) + FOOT_H + (nS ? SEC_GAP + 4 : 0) + SEC_GAP + TH_H;
  const avail = COL_H - fixed;
  const MIN_S = 60;
  const MIN_Q = 44;
  const maxLines = Math.max(3, Math.min(12, Math.floor((avail - nS * MIN_S) / MIN_Q)));
  const { rows, more } = summarySquads(stats, maxLines);
  const lines = Math.max(1, rows.length + (more ? 1 : 0));
  // few records: let them breathe (bigger rows), many: share the budget
  const rowS = nS ? Math.min(nS <= 4 ? 128 : 96, Math.floor((avail - lines * MIN_Q) / nS)) : 0;
  const rowQ = Math.min(60, Math.floor((avail - nS * rowS) / lines));
  // a sparse board keeps its unused lines, blank, like a real one (never when clubs overflow)
  const blank = more ? 0 : Math.max(0, Math.floor((avail - nS * rowS - lines * rowQ) / rowQ));

  // records: one fixed tile count so the numbers line up right-aligned like a fare column
  const parts = cells.map(c => splitValue(c.value));
  const n = Math.max(3, ...parts.map(([v]) => Array.from(v).length));
  const unitW = parts.some(([, u]) => u) ? Math.max(...parts.map(([, u]) => u.length)) * (rowS >= 110 ? 16 : 13) + 6 : 0;
  const vs = rowS >= 110 ? Math.min(Math.floor(rowS * 0.6), fitTiles(300, n, 80)) : Math.min(Math.floor(rowS * 0.64), fitTiles(260, n, 56));

  // departures table: club | pax | fare | top buy
  const f = Math.max(20, Math.min(34, Math.floor(rowQ * 0.6)));
  const L = Math.max(6, ...rows.map(r => boardClub(r.team.name, 12).length));
  const PL = Math.max(2, ...rows.map(r => String(r.signings).length));
  const FL = Math.max(3, ...rows.map(r => num(r.spent).length));
  const gq = 22;
  const nameW = f + 12 + tilesEm(L) * f;
  const paxW = Math.max(tilesEm(PL) * f, 56);
  const fareW = Math.max(tilesEm(FL) * f, 60);

  return (
    <>
      <Status text="FULL TIMETABLE" t={t} max={52} style={{ marginTop: 26 }} />
      {hasTotals && <Totals stats={stats} t={t} />}
      {nS > 0 && (
        <>
          <div className="sfw-dbl" style={{ marginTop: SEC_GAP }} />
          <div className="sfw-table">
            {cells.map((c, i) => (
              <RecordRow key={c.key} cell={c} h={rowS} n={n} vs={vs} unitW={unitW} t={t} delay={500 + i * 110} last={i === nS - 1} />
            ))}
          </div>
        </>
      )}
      <div className="sfw-table" style={{ marginTop: SEC_GAP }}>
        <div className="sfw-tr sfw-th" style={{ height: 44, gap: gq, borderTop: '4px double #2B2822', borderBottom: '1px solid #2B2822', paddingTop: 10, paddingBottom: 0, alignItems: 'center' }}>
          <Label style={{ width: nameW, fontSize: 24 }}>Destination</Label>
          <Label style={{ width: paxW, fontSize: 24, textAlign: 'right' }}>Pax</Label>
          <Label style={{ width: fareW, fontSize: 24, textAlign: 'right' }}>Fare</Label>
          <Label style={{ flex: '1 1 auto', fontSize: 24 }}>Top buy</Label>
        </div>
        {rows.map((r, i) => {
          const d = 1400 + i * 90;
          return (
            <div key={r.team.id} className="sfw-tr" style={{ height: rowQ, gap: gq }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, width: nameW, flex: 'none' }}>
                <Badge team={r.team} size={f} />
                <BoardRow text={boardClub(r.team.name, 12)} length={L} size={f} t={t} delay={d} steps={4} stagger={20} label={r.team.name} />
              </span>
              <span style={{ width: paxW, flex: 'none', display: 'inline-flex', justifyContent: 'flex-end' }}>
                <BoardRow text={String(r.signings)} length={PL} align="right" size={f} t={t} delay={d + 120} steps={5} stagger={20} label={`${r.signings} signings`} />
              </span>
              <span style={{ width: fareW, flex: 'none', display: 'inline-flex', justifyContent: 'flex-end' }}>
                <BoardRow text={num(r.spent)} length={FL} align="right" size={f} t={t} delay={d + 160} steps={6} stagger={20} ink={i === 0 ? SF_AMBER : SF_INK} label={`${num(r.spent)} tokens`} />
              </span>
              <span className="sfw-sum-top" style={{ fontSize: Math.min(28, Math.max(22, f * 0.85)), color: r.topBuy ? SF_INK : SF_MUTED }}>
                {r.topBuy ? r.topBuy.player.name : '–'}
              </span>
            </div>
          );
        })}
        {Array.from({ length: blank }, (_, i) => (
          <div key={`blank${i}`} className="sfw-tr sfw-sum-blank" style={{ height: rowQ, gap: gq }} aria-hidden="true">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, width: nameW, flex: 'none' }}>
              <span style={{ width: f, flex: 'none' }} />
              <BoardRow text="" length={L} size={f} t={t} label="" />
            </span>
            <span style={{ width: paxW, flex: 'none', display: 'inline-flex', justifyContent: 'flex-end' }}>
              <BoardRow text="" length={PL} size={f} t={t} label="" />
            </span>
            <span style={{ width: fareW, flex: 'none', display: 'inline-flex', justifyContent: 'flex-end' }}>
              <BoardRow text="" length={FL} size={f} t={t} label="" />
            </span>
          </div>
        ))}
        {more > 0 && (
          <div className="sfw-tr" style={{ height: rowQ, borderBottom: 'none' }}>
            <Label style={{ fontSize: 24 }}>
              + {more} more {more === 1 ? 'club' : 'clubs'}
            </Label>
          </div>
        )}
        {rows.length === 0 && (
          <div className="sfw-tr" style={{ height: rowQ, borderBottom: 'none' }}>
            <Label style={{ fontSize: 24 }}>No departures today</Label>
          </div>
        )}
      </div>
      <div style={{ flex: '1 1 0' }} />
      <div className="sfw-dbl" style={{ marginTop: 22 }} />
      <div style={{ marginTop: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24, flex: 'none' }}>
        <span className="sfw-mono" style={{ fontSize: 22, color: SF_AMBER, display: 'inline-flex', alignItems: 'center', gap: 12 }}>
          <span className="sfw-sq" style={{ fontSize: 22 }} />
          End of board
        </span>
        <span className="sfw-mono" style={{ fontSize: 22, color: SF_MUTED }}>Auction Wrapped</span>
      </div>
    </>
  );
}
