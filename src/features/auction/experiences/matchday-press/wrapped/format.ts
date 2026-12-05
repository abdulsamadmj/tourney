/**
 * Pure formatting for the Matchday Press Wrapped skin. Slides are a fixed 1080 x 1920, so type is
 * sized from the character count (deterministic, export-safe; no measuring).
 */
import type { WrappedTeam } from '../../../wrapped/contract';
import { teamFill } from '../../../live';
import { INK, PAPER, inkFor, riso } from '../shared';

/** 1250 -> "1,250" (Indian grouping, same as fmtTkn). */
export const num = (n: number) => Math.round(n).toLocaleString('en-IN');

export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** Seconds as the paper writes them: 48 -> "48 sec", 142 -> "2 min 22 sec". */
export function durationWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} sec`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} sec` : `${m} min`;
}

/** Seconds as a hero value + unit: 48 -> ["48", "SEC"], 142 -> ["2:22", "MIN"]. */
export function durationHero(seconds: number): [string, string] {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return [String(s), 'SEC'];
  const m = Math.floor(s / 60);
  if (m >= 60) return [`${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, 'HRS'];
  return [`${m}:${String(s % 60).padStart(2, '0')}`, 'MIN'];
}

/** Share of all money spent: accepts 0..1 or 0..100. */
export function percent(share: number | null | undefined): number | null {
  if (share == null || !Number.isFinite(share)) return null;
  return Math.round(share <= 1 ? share * 100 : share);
}

/** "2026-12-05" -> "Saturday, 5 December 2026"; null or unparseable -> null. */
export function dateline(date: string | null | undefined): string | null {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', ...(/^\d{4}-\d{2}-\d{2}$/.test(date) ? { timeZone: 'UTC' } : {}) });
}

/**
 * Font size (px) for one line of `text` to fit `box` px; `ratio` is the face's average glyph width
 * in em (Archivo 900 caps at 100% width ~0.7, at 125% ~0.84).
 */
export function fitPx(text: string, max: number, box: number, ratio = 0.7, min = 22): number {
  const n = Math.max(1, text.length);
  return Math.max(min, Math.min(max, Math.floor(box / (n * ratio))));
}

/** Split a name over two headline lines at the word nearest the middle. */
export function twoLines(text: string): string[] {
  const w = text.trim().split(/\s+/).filter(Boolean);
  if (w.length <= 1) return [text.trim()];
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < w.length; i++) {
    const diff = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return [w.slice(0, best).join(' '), w.slice(best).join(' ')];
}

/** "Marcus Vance" -> "M. Vance"; one word stays. */
export function shortName(full: string): string {
  const w = full.trim().split(/\s+/);
  return w.length < 2 ? full : `${w[0][0]}.\u00A0${w.slice(1).join(' ')}`;
}

/* Colourless teams get a stable spot ink from the press (never our vermilion). */
const SPOT = ['#096071', '#2F5D3A', '#B8860B', '#3B3F8C', '#6B2D5C', '#16130F'];

/** A team's colour as this press prints it (riso spot ink on cream) and the ink to put on it. */
export function printColours(team: WrappedTeam | null | undefined): { fill: string; ink: string } {
  if (!team) return { fill: '#E6DECB', ink: INK };
  let h = 0;
  for (const c of team.id || team.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const primary = team.primary ?? SPOT[h % SPOT.length];
  const fill = riso(teamFill({ primary_color: primary, secondary_color: team.secondary ?? '#FFFDF8' }, PAPER));
  return { fill, ink: inkFor(fill) };
}
