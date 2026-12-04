/**
 * Card sizes for the Deadline Day window board (squad reveal). Pure, unit tested
 * (rounds/__tests__/layout.test.ts).
 */
import type { RoundsVariant } from '../../../rounds/contract';

/** Signing card width / height. */
export const CARD_ASPECT = 0.72;

export interface BoardFit {
  /** Starter card height (px). */
  cardH: number;
  /** Bench card height (px). */
  benchH: number;
  /** Bench grid columns. */
  benchCols: number;
}

/**
 * Stage: one column per pitch line (GK → FWD, left to right) under a header and above the news
 * strap, the bench in its own column on the right. Phone: one row per line (FWD on top), the
 * bench in a row at the bottom. Cards never exceed 30 % (stage) / 20 % (phone) of the height.
 */
export function fitBoard(variant: RoundsVariant, vw: number, vh: number, lineCounts: number[], bench: number): BoardFit {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    // header 13vh, news strap 7.5vh, board padding + line tags ≈ 8.5vh; 1.6vh between cards
    const chrome = Math.max(90, vh * 0.13) + Math.max(44, vh * 0.075) + vh * 0.085;
    const boardH = vh - chrome;
    const gap = vh * 0.016;
    const colW = (vw * (bench ? 0.78 : 0.94)) / lines;
    const cardH = Math.min((boardH - gap * (most - 1)) / most, (colW * 0.74) / CARD_ASPECT, vh * 0.3);
    const benchCols = bench <= 3 ? 1 : 2;
    const rows = Math.max(1, Math.ceil(bench / benchCols));
    const benchW = vw * 0.15;
    const benchH = Math.min((boardH - gap * (rows - 1)) / rows, (benchW / benchCols - 16) / CARD_ASPECT, cardH * 0.9);
    return { cardH: Math.max(40, Math.round(cardH)), benchH: Math.max(30, Math.round(benchH)), benchCols };
  }
  const chrome = Math.max(92, vh * 0.13) + Math.max(40, vh * 0.065) + vh * 0.05;
  const benchBand = bench ? vh * 0.16 : 0;
  const pitchH = vh - chrome - benchBand;
  const cardH = Math.min(((vw * 0.84) / most - 10) / CARD_ASPECT, pitchH / lines - 10, vh * 0.2);
  const benchH = Math.min(benchBand * 0.78, ((vw * 0.9) / Math.max(1, bench) - 8) / CARD_ASPECT, cardH * 0.9);
  return { cardH: Math.max(36, Math.round(cardH)), benchH: Math.max(24, Math.round(benchH)), benchCols: Math.max(1, bench) };
}
