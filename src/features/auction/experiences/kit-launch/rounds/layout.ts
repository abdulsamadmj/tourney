/**
 * Kit-card sizes for the Kit Launch squad reveal (pure, unit tested in __tests__/layout.test.ts).
 * Stage: the set on the left (lines as columns, GK to FWD, a label over each), the bench in a
 * grey block on the right. Phone: lines as rows (GK at the bottom), the bench in a row under it.
 */
export const KIT_ASPECT = 0.72;

export interface KitSizes {
  cardH: number;
  /** Stage: most cards stacked in one column; a longer line wraps into a second column. */
  rowsMax: number;
  benchH: number;
  benchCols: number;
}

export function kitCardSizes(variant: 'stage' | 'phone', vw: number, vh: number, lineCounts: number[], bench: number): KitSizes {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    const setH = vh * 0.7;
    const setW = vw * (bench ? 0.74 : 0.92);
    // Pick the stack height that gives the biggest cards (a line of 3 may wrap into 2 + 1).
    let cardH = 0;
    let rowsMax = most;
    for (let r = most; r >= 1; r--) {
      const cols = lineCounts.reduce((n, c) => n + Math.ceil(c / r), 0) || 1;
      const gutters = lines * 1.6 * (vw / 100) + (cols - lines) * 10;
      const h = Math.min((setH * 0.97) / r - 12, (((setW - gutters) / cols) * 0.9) / KIT_ASPECT, vh * 0.36);
      if (h > cardH + 1) {
        cardH = h;
        rowsMax = r;
      }
    }
    const benchCols = bench <= 3 ? 1 : 2;
    const benchRows = Math.max(1, Math.ceil(bench / benchCols));
    const benchH = Math.min((vh * 0.72) / benchRows - 12, ((vw * 0.15) / benchCols - 12) / KIT_ASPECT, cardH * 0.92);
    return { cardH: Math.max(40, Math.round(cardH)), rowsMax, benchH: Math.max(30, Math.round(benchH)), benchCols };
  }
  const setH = vh * 0.66;
  const setW = vw * 0.92;
  const cardH = Math.min(((setW * 0.96) / most - 6) / KIT_ASPECT, (setH * 0.94) / lines - 6, vh * 0.2);
  const benchH = Math.min(vh * 0.14, ((vw * 0.92) / Math.max(1, bench) - 6) / KIT_ASPECT, cardH * 0.9);
  return { cardH: Math.max(30, Math.round(cardH)), rowsMax: most, benchH: Math.max(24, Math.round(benchH)), benchCols: Math.max(1, bench) };
}
