import React from 'react';
import type { WrappedStats } from '../../../wrapped/contract';
import { fmtNum, summaryCells, summarySquads, summaryTotals, type SummaryCell, type SummaryCellKey } from '../../../wrapped/slides';
import { COL_W, Cell, Chequer, Chip, Photo, Roll } from './parts';
import { PW_BG, PW_INK, PW_MUTED, SECTOR, SESSION, type Sector, fitMono, shortClub, teamPaint } from './timing';

/* =============================================================================
   The stat sheet as the race report on the pit wall: every timing screen at once.
   A compact session cell, a strip of timing cells for the totals (the first one white,
   like the leader's row), the nine records as a grid of sector cells (team tick on the
   left, the number in the sector colour of its record), then the classification tower
   with the top buy per team. Heights come from one vertical budget so 9 records and
   8 teams fit; a sparse report grows its cells (photo or chip on top) and finishes on
   the chequered flag.
   ============================================================================= */

/** Column height (1920 - 262 - 296); children of .pww-col sit 6px apart. */
const COL_H = 1362;
const G = 6;
const HEAD_H = 92 + G + 6 + G; // head cell, rule
const SESSION_H = 100 + G;
const TOTALS_H = 116 + G;
const TH_H = 40 + G;

/** Each record's sector colour (same meaning as its own slide; the quickest sale is the fastest lap). */
const CELL_SECTOR: Record<SummaryCellKey, Sector> = {
  topSigning: SESSION.topSigning.sector,
  mostCompetitive: SESSION.mostCompetitive.sector,
  biggestSpender: SESSION.biggestSpender.sector,
  mostActive: SESSION.mostActive.sector,
  rivalry: SESSION.rivalry.sector,
  bargain: SESSION.bargain.sector,
  biggestJump: SESSION.biggestJump.sector,
  longestLot: SESSION.longestLot.sector,
  quickestSale: 'purple',
};

/** "480 TKN" -> ["480", "TKN"], "27 bids" -> ["27", "BIDS"], "+130" -> ["+130", ""] (the number stays as given). */
export function splitValue(v: string): [string, string] {
  const m = /^(.*\d)\s+([A-Za-z]+)$/.exec(v.trim());
  return m ? [m[1], m[2].toUpperCase()] : [v, ''];
}

/** Totals strip: one timing cell per total, sized to their content, the first white like P1. */
const Totals: React.FC<{ stats: WrappedStats; still: boolean }> = ({ stats, still }) => {
  const totals = summaryTotals(stats);
  const labelPx = (s: string) => s.length * 14.4; // mono 20px, tracked
  const pad = 44;
  let size = 52;
  const width = (s: number) => totals.reduce((w, x) => w + Math.max(x.value.length * 0.6 * s, labelPx(x.label)) + pad, 0) + G * (totals.length - 1);
  while (size > 24 && width(size) > COL_W) size -= 2;
  return (
    <div style={{ display: 'flex', gap: G, height: TOTALS_H - G }}>
      {totals.map((x, i) => {
        const lead = i === 0;
        return (
          <Cell
            key={x.key}
            i={2 + i}
            still={still}
            style={{ flex: `1 1 ${Math.max(x.value.length * 0.6 * size, labelPx(x.label)) + pad}px`, minWidth: 0 }}
            inStyle={{ padding: '22px 20px 0 22px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', paddingBottom: 22, background: lead ? PW_INK : undefined }}
          >
            <span className="pww-label" style={{ fontSize: 20, color: lead ? '#4A5058' : PW_MUTED }}>{x.label}</span>
            <Roll text={x.value} still={still} delay={300 + i * 80} className="pww-mono" style={{ fontSize: size, color: lead ? PW_BG : PW_INK }} />
          </Cell>
        );
      })}
    </div>
  );
};

/** One record: team tick, label, the number in its sector colour (+ unit), who. Big cells get the photo or chip on top. */
const RecordCell: React.FC<{ cell: SummaryCell; h: number; w: number; i: number; still: boolean }> = ({ cell, h, w, i, still }) => {
  const sector = SECTOR[CELL_SECTOR[cell.key]];
  const paint = teamPaint(cell.team);
  const [value, unit] = splitValue(cell.value);
  const big = h >= 300;
  const innerW = w - 30 - 22;
  const unitEm = unit ? 0.3 + unit.length * 0.36 : 0;
  const size = fitMono(innerW, Array.from(value).length, big ? 96 : h >= 200 ? 64 : 50, 0.6, unitEm);
  const detailSize = big ? 30 : h >= 200 ? 26 : 23;
  const visual = big ? Math.max(0, h - 270) : 0;
  return (
    <Cell i={5 + i} still={still} style={{ height: h, flex: '1 1 0', minWidth: 0 }} inStyle={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <span className="pww-tick" style={{ width: big ? 12 : 8, zIndex: 1, background: cell.team ? paint.tick : '#383D42' }} />
      {visual > 0 && (
        <div style={{ position: 'relative', height: visual, flex: 'none', background: '#1A1C1E', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {cell.player ? <Photo player={cell.player} team={cell.team} still={still} /> : <Chip team={cell.team} size={Math.min(visual - 40, 220)} />}
        </div>
      )}
      <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 0, padding: big ? '26px 22px 22px 34px' : '20px 18px 16px 30px', display: 'flex', flexDirection: 'column', justifyContent: big ? 'flex-end' : 'flex-start' }}>
        <span className="pww-label" style={{ fontSize: big ? 22 : 20 }}>{cell.label}</span>
        <span style={{ display: 'flex', alignItems: 'flex-end', gap: size * 0.2, marginTop: big ? 18 : h >= 200 ? 16 : 12, marginBottom: big ? 16 : h >= 200 ? 14 : 10 }}>
          <Roll text={value} still={still} delay={500 + i * 60} className="pww-mono" style={{ fontSize: size, color: sector }} />
          {unit && (
            <span className="pww-mono" style={{ fontSize: Math.max(20, Math.round(size * 0.4)), color: PW_MUTED, fontWeight: 700, paddingBottom: size * 0.06 }}>
              {unit}
            </span>
          )}
        </span>
        <span className="pww-sum-detail" style={{ fontSize: detailSize }}>{cell.detail}</span>
      </div>
    </Cell>
  );
};

/** The race report: every stat on one timing screen. */
export function SummaryScreen({ stats, still }: { stats: WrappedStats; still: boolean }) {
  const cells = summaryCells(stats);
  const n = cells.length;
  const cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  const gridRows = n ? Math.ceil(n / cols) : 0;
  const hasTotals = summaryTotals(stats).length > 0;
  const avail = COL_H - HEAD_H - SESSION_H - (hasTotals ? TOTALS_H : 0) - TH_H - (n ? G : 0);
  const MIN_C = 170;
  const MIN_Q = 44;
  const gridMin = gridRows ? gridRows * MIN_C + (gridRows - 1) * G : 0;
  const maxLines = Math.max(3, Math.min(12, Math.floor((avail - gridMin) / (MIN_Q + G))));
  const { rows, more } = summarySquads(stats, maxLines);
  const lines = Math.max(1, rows.length + (more ? 1 : 0));
  // few records: taller cells (a photo or chip on top); many: share the budget
  const cellCap = n <= 2 ? 600 : n <= 4 ? 400 : 230;
  const cellH = gridRows ? Math.min(cellCap, Math.floor((avail - lines * (MIN_Q + G) - (gridRows - 1) * G) / gridRows)) : 0;
  const gridH = gridRows ? gridRows * cellH + (gridRows - 1) * G : 0;
  const rowQ = Math.min(72, Math.floor((avail - gridH) / lines) - G);
  const left = avail - gridH - lines * (rowQ + G);
  // a sparse report finishes on the chequered flag
  const flagH = left >= 70 ? Math.min(156, left - G) : 0;
  const cellW = (COL_W - (cols - 1) * G) / cols;

  const f = Math.max(22, Math.min(34, Math.round(rowQ * 0.5)));
  const plateW = Math.round(rowQ * 0.95);
  const sigW = 96;
  const spentW = Math.max(90, Math.max(4, ...rows.map(r => fmtNum(r.spent).length)) * f * 0.62 + 6);
  const topW = 250;
  const s = SESSION.summary;

  return (
    <>
      <Cell i={1} still={still} style={{ height: SESSION_H - G }} inStyle={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24, padding: '0 34px 0 50px' }}>
        <span className="pww-tick" style={{ background: SECTOR[s.sector], width: 14 }} />
        <span className="pww-wide" style={{ fontSize: 68, whiteSpace: 'nowrap' }}>{s.title}</span>
        <span className="pww-label" style={{ fontSize: 20, textAlign: 'right' }}>All the stats</span>
      </Cell>
      {hasTotals && <Totals stats={stats} still={still} />}
      {gridRows > 0 && (
        <div className="pww-sum-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {cells.map((c, i) => (
            <RecordCell key={c.key} cell={c} h={cellH} w={cellW} i={i} still={still} />
          ))}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: TH_H - G, paddingBottom: 8 }}>
        <span className="pww-label" style={{ width: plateW + 14 + 8, fontSize: 20 }}>Pos</span>
        <span className="pww-label" style={{ flex: '1 1 auto', minWidth: 0, fontSize: 20 }}>Team</span>
        <span className="pww-label" style={{ width: sigW, textAlign: 'right', fontSize: 20 }}>Signed</span>
        <span className="pww-label" style={{ width: spentW, textAlign: 'right', fontSize: 20 }}>Spent</span>
        <span className="pww-label" style={{ width: topW, paddingLeft: 12, paddingRight: 20, fontSize: 20 }}>Top buy</span>
      </div>
      {rows.map((r, i) => {
        const lead = i === 0;
        const paint = teamPaint(r.team);
        const name = shortClub(r.team.name).toUpperCase();
        const k = name.length > 20 ? 0.72 : name.length > 16 ? 0.84 : 1;
        return (
          <div key={r.team.id} className="pww-cell" style={{ height: rowQ }}>
            <div className="pww-in pww-trow" data-lead={lead ? '' : undefined} data-anim={still ? undefined : ''} style={{ '--i': 6 + Math.min(n, 9) + i, height: '100%', gap: 14 } as React.CSSProperties}>
              <span className="pww-plate" style={{ width: plateW, alignSelf: 'stretch', fontSize: f, background: lead ? '#D5DAE0' : '#26282C', color: lead ? PW_BG : PW_INK, borderRadius: '4px 0 0 4px' }}>
                {i + 1}
              </span>
              <span style={{ width: 8, alignSelf: 'stretch', background: paint.tick, flex: 'none' }} />
              <Chip team={r.team} size={Math.round(rowQ * 0.64)} />
              <span className="pww-name" style={{ flex: '1 1 auto', minWidth: 0, fontSize: f * k, overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
              <span className="pww-mono" style={{ width: sigW, textAlign: 'right', fontSize: f * 0.9, fontWeight: 700, color: lead ? '#4A5058' : PW_MUTED }}>{fmtNum(r.signings)}</span>
              <span className="pww-mono" style={{ width: spentW, textAlign: 'right', fontSize: f, color: lead ? PW_BG : PW_INK }}>{fmtNum(r.spent)}</span>
              <span className="pww-sum-top" style={{ width: topW, fontSize: Math.max(22, Math.round(f * 0.82)), color: lead ? '#3A4048' : r.topBuy ? PW_INK : PW_MUTED }}>
                {r.topBuy ? r.topBuy.player.name : '–'}
              </span>
            </div>
          </div>
        );
      })}
      {rows.length === 0 && (
        <Cell still={still} style={{ height: rowQ }} inStyle={{ display: 'flex', alignItems: 'center', padding: '0 30px' }}>
          <span className="pww-label">No classified finishers</span>
        </Cell>
      )}
      {more > 0 && (
        <Cell still={still} i={6 + Math.min(n, 9) + rows.length} style={{ height: rowQ }} inStyle={{ display: 'flex', alignItems: 'center', padding: '0 30px', background: 'transparent' }}>
          <span className="pww-label" style={{ fontSize: 22 }}>
            +{more} more {more === 1 ? 'team' : 'teams'}
          </span>
        </Cell>
      )}
      {flagH > 0 && (
        <>
          <div style={{ flex: '1 1 0' }} />
          <Cell i={7 + Math.min(n, 9) + rows.length} still={still} style={{ height: flagH }} inStyle={{ background: PW_BG }}>
            <Chequer w={COL_W} h={flagH} sq={flagH >= 100 ? 52 : 26} />
          </Cell>
        </>
      )}
    </>
  );
}
