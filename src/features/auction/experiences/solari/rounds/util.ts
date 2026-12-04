/**
 * Solari rounds: pure helpers (unit tested in __tests__/util.test.ts).
 */
import type { TeamMember } from '@/types/database.types';

/** Letters the drum shows while it hunts (no Q/X/Z: they read as noise, not names). */
const HUNT = 'ABCDEFGHIJKLMNOPRSTUVWY';

/** Deterministic letters of length `len` for scramble frame `frame` (spaces where `shape` has them). */
export function scramble(len: number, frame: number, shape = ''): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    if (shape[i] === ' ') {
      out += ' ';
      continue;
    }
    const x = Math.sin((i + 1) * 91.7 + frame * 37.3) * 43758.5453;
    out += HUNT[Math.floor((x - Math.floor(x)) * HUNT.length)];
  }
  return out;
}

/** `target` with its first `locked` characters landed and the rest still hunting (frame `frame`). */
export function settle(target: string, locked: number, frame: number): string {
  const chars = Array.from(target);
  const noise = scramble(chars.length, frame, target);
  return chars.map((c, i) => (i < locked || c === ' ' ? c : noise[i])).join('');
}

/** Width in em (of the tile font-size) of n tiles: matches Flap.tsx tilesEm. */
export const tilesW = (n: number, tw = 0.64, tg = 0.07) => n * tw + Math.max(0, n - 1) * tg;

/** Tile font size (px) so `n` tiles (plus `extraEm` of other content) fit `width`, capped at `max`. */
export function fitTiles(width: number, n: number, max: number, extraEm = 0): number {
  const em = tilesW(Math.max(1, n)) + extraEm;
  return Math.max(8, Math.floor(Math.min(max, width / em)));
}

/** Board status of a squad member: the captain, a starter, or on the bench. */
export function boardStatus(m: Pick<TeamMember, 'assignment_type'>, bench: boolean, short = false): string {
  if (m.assignment_type === 'captain') return short ? 'CAPT' : 'CAPTAIN';
  if (bench) return 'BENCH';
  return short ? 'START' : 'STARTING';
}

/** Station clock text, 24 h "HH:MM". */
export function clockText(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Board surname: upper case, accents kept, at most `max` characters (the board never wraps). */
export function boardSurname(full: string | null | undefined, max = 14): string {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  const last = parts.length ? parts[parts.length - 1] : 'PLAYER';
  return Array.from(last.toUpperCase()).slice(0, max).join('');
}
