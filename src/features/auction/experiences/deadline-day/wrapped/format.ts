/**
 * Pure formatting for the Deadline Day Wrapped skin. No measuring: every slide renders at a fixed
 * 1080 x 1920, so type is sized from the character count (deterministic, export-safe).
 */
import type { WrappedTeam } from '../../../wrapped/contract';

/** 1250 -> "1,250" (Indian grouping, same as fmtTkn). */
export const num = (n: number) => Math.round(n).toLocaleString('en-IN');

/** Seconds -> hero value + unit: 48 -> ["48", "SEC"], 272 -> ["4:32", "MIN"]. */
export function duration(seconds: number): [string, string] {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return [String(s), s === 1 ? 'SEC' : 'SECS'];
  const m = Math.floor(s / 60);
  if (m >= 60) return [`${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, 'HRS'];
  return [`${m}:${String(s % 60).padStart(2, '0')}`, 'MINS'];
}

/** Share of all money spent: accepts 0..1 or 0..100. */
export function percent(share: number | null | undefined): number | null {
  if (share == null || !Number.isFinite(share)) return null;
  return Math.round(share <= 1 ? share * 100 : share);
}

/** "2026-12-05" -> "5 DEC 2026"; null or unparseable -> null. */
export function dateLabel(date: string | null | undefined): string | null {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(/^\d{4}-\d{2}-\d{2}$/.test(date) ? { timeZone: 'UTC' } : {}) }).toUpperCase();
}

/** "Marcus Vance" -> first "Marcus", last "Vance"; one word goes to `last`. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/**
 * Font size (px) for a single line of `text` to fit `box` px: `ratio` is the face's average glyph
 * width in em (Sofia Sans Extra Condensed 900 italic caps ~0.42).
 */
export function fitPx(text: string, max: number, box: number, ratio = 0.42, min = 24): number {
  const n = Math.max(1, text.length);
  return Math.max(min, Math.min(max, Math.floor(box / (n * ratio))));
}

/** Team colours with theme fallbacks (stats may carry null colours). */
/* never the theme's volt or hot: those mean "hero" and "breaking" */
const FALLBACK = ['#3DDC84', '#4FC3F7', '#B388FF', '#FFB300', '#2F6BFF', '#00BFA5'];
export function teamColours(team: WrappedTeam | null | undefined): { name: string; primary_color: string; secondary_color: string } {
  if (!team) return { name: '', primary_color: '#1B2347', secondary_color: '#1B2347' };
  let h = 0;
  for (const c of team.id || team.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const p = team.primary ?? FALLBACK[h % FALLBACK.length];
  return { name: team.name, primary_color: p, secondary_color: team.secondary ?? '#F4F6FF' };
}

export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
