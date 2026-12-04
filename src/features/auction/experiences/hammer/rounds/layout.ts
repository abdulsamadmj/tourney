/**
 * Lot-card sizes for the Hammer squad reveal (pure, unit tested in __tests__/layout.test.ts).
 * Stage: the baize table on the left (lines as columns, GK to FWD), the bench and the rostrum in
 * a right column. Phone: the table vertical (lines as rows), the bench in a row under it.
 */
export const LOT_ASPECT = 0.74;

export interface LotSizes {
  cardH: number;
  benchH: number;
  benchCols: number;
}

export function lotCardSizes(variant: 'stage' | 'phone', vw: number, vh: number, lineCounts: number[], bench: number): LotSizes {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    const pitchH = vh * 0.74;
    const pitchW = vw * 0.71;
    const cardH = Math.min((pitchH * 0.92) / most - 10, ((pitchW / lines) * 0.8) / LOT_ASPECT, vh * 0.34);
    const benchCols = bench <= 3 ? 1 : 2;
    const benchRows = Math.max(1, Math.ceil(bench / benchCols));
    const benchAreaH = vh * 0.5;
    const benchW = vw * 0.19;
    const benchH = Math.min(benchAreaH / benchRows - 10, (benchW / benchCols - 12) / LOT_ASPECT, cardH * 0.9);
    return { cardH: Math.max(40, Math.round(cardH)), benchH: Math.max(30, Math.round(benchH)), benchCols };
  }
  const pitchH = vh * 0.64;
  const pitchW = vw * 0.88;
  const cardH = Math.min(((pitchW * 0.96) / most - 6) / LOT_ASPECT, (pitchH * 0.94) / lines - 6, vh * 0.2);
  const benchW = vw * 0.64;
  const benchH = Math.min(vh * 0.14, (benchW / Math.max(1, bench) - 6) / LOT_ASPECT, cardH * 0.9);
  return { cardH: Math.max(30, Math.round(cardH)), benchH: Math.max(24, Math.round(benchH)), benchCols: Math.max(1, bench) };
}
