/**
 * Sticker sizes for the Matchday Press back page (squad reveal). Pure, unit tested
 * (rounds/__tests__/layout.test.ts).
 */
import type { RoundsVariant } from '../../../rounds/contract';

/** Album sticker width / height. */
export const STICKER_ASPECT = 0.78;

export interface SheetFit {
  cardH: number;
  benchH: number;
  benchCols: number;
}

/**
 * Stage: the back page with the pitch (one column per line, GK → FWD), a substitutes column and
 * the typeset team sheet on the right. Phone: one row per line (FWD on top) and a substitutes row.
 */
export function fitSheet(variant: RoundsVariant, vw: number, vh: number, lineCounts: number[], bench: number): SheetFit {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    // page insets 4.8vh, header ≈ 19vh, pitch padding + labels ≈ 7vh; 1.8vh between stickers
    const boardH = vh - Math.max(110, vh * 0.19) - vh * 0.118;
    const gap = vh * 0.018;
    const pitchW = vw * (bench ? 0.54 : 0.64);
    const cardH = Math.min((boardH - gap * (most - 1)) / most, ((pitchW / lines) * 0.72) / STICKER_ASPECT, vh * 0.28);
    const benchCols = bench <= 3 ? 1 : 2;
    const rows = Math.max(1, Math.ceil(bench / benchCols));
    const benchH = Math.min((boardH - gap * (rows - 1)) / rows, (vw * 0.095 - 12) / STICKER_ASPECT, cardH * 0.9);
    return { cardH: Math.max(40, Math.round(cardH)), benchH: Math.max(30, Math.round(benchH)), benchCols };
  }
  const chrome = Math.max(100, vh * 0.15) + vh * 0.06;
  const benchBand = bench ? vh * 0.16 : 0;
  const pitchH = vh - chrome - benchBand;
  const cardH = Math.min(((vw * 0.82) / most - 12) / STICKER_ASPECT, pitchH / lines - 12, vh * 0.19);
  const benchH = Math.min(benchBand * 0.76, ((vw * 0.86) / Math.max(1, bench) - 10) / STICKER_ASPECT, cardH * 0.9);
  return { cardH: Math.max(36, Math.round(cardH)), benchH: Math.max(24, Math.round(benchH)), benchCols: Math.max(1, bench) };
}
