/**
 * Solari Wrapped: pure helpers for the departure-board story (unit tested).
 */
import { parseHex, relativeLuminance } from '../../../live/teamIdentity';
import type { WrappedTeam } from '../../../wrapped/contract';

export const SF_BG = '#0C0B09';
export const SF_FLAP = '#1C1A16';
export const SF_INK = '#F2EBDD';
export const SF_MUTED = '#8C8472';
export const SF_AMBER = '#FFC20A';
export const SF_LINE = '#2B2822';

/** Tile width and gap in em of the tile font size (matches the live board, Flap.tsx). */
export const TILE_W = 0.64;
export const TILE_G = 0.07;
/** Width in em of n tiles. */
export const tilesEm = (n: number) => n * TILE_W + Math.max(0, n - 1) * TILE_G;
/** Tile font size so n tiles (plus extraEm of other content) fit width px, capped at max. */
export function fitTiles(width: number, n: number, max: number, extraEm = 0): number {
  return Math.max(10, Math.floor(Math.min(max, width / (tilesEm(Math.max(1, n)) + extraEm))));
}

/** Letters the drum shows while it hunts (no Q/X/Z: they read as noise). */
const HUNT = 'ABCDEFGHIJKLMNOPRSTUVWY';
const DIGITS = '0123456789';

/** Deterministic noise character for tile i at drum step k, shaped like the target (digit / letter). */
export function huntChar(target: string, i: number, k: number): string {
  const x = Math.sin((i + 1) * 91.7 + k * 37.3) * 43758.5453;
  const r = x - Math.floor(x);
  if (/[0-9]/.test(target)) return DIGITS[Math.floor(r * DIGITS.length)];
  if (/[A-Z]/.test(target)) return HUNT[Math.floor(r * HUNT.length)];
  return target; // spaces and punctuation land at once
}

/**
 * The character tile i shows at time t (ms since the row started). Tiles start `stagger` ms apart,
 * hunt for `steps` drum steps of `stepMs`, then land on the target. t = Infinity: final state.
 */
export function tileAt(target: string, i: number, t: number, stagger: number, steps: number, stepMs: number): { ch: string; k: number } {
  if (!Number.isFinite(t)) return { ch: target, k: steps };
  const start = i * stagger;
  if (t < start) return { ch: ' ', k: -1 };
  const k = Math.floor((t - start) / stepMs);
  if (k >= steps || target === ' ') return { ch: target, k: steps };
  return { ch: huntChar(target, i, k), k };
}

/** Time (ms) by which a row of n tiles has landed. */
export const rowDoneAt = (n: number, stagger: number, steps: number, stepMs: number) => Math.max(0, n - 1) * stagger + (steps + 1) * stepMs;

/** Board text: upper case, accents stripped, only characters the drum carries. */
export function boardText(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 \-.:>/+'&,%]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Surname for the board (the last word), at most max characters: the board never wraps. */
export function boardSurname(full: string | null | undefined, max = 12): string {
  const words = boardText(full).split(' ').filter(Boolean);
  return (words[words.length - 1] ?? 'PLAYER').slice(0, max);
}

/** First name(s), plain case, for the silk-screened line under the surname. */
export function firstNames(full: string | null | undefined): string {
  const words = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, -1).join(' ');
}

/** Club name for the board: drop FC / SC / United style suffixes, cut to max characters. */
export function boardClub(name: string | null | undefined, max = 14): string {
  const words = boardText(name).split(' ').filter(Boolean);
  const kept = words.filter(w => !['FC', 'SC', 'AFC', 'CF', 'UNITED', 'CLUB'].includes(w));
  const use = kept.length ? kept : words;
  let out = '';
  for (const w of use) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > max) break;
    out = next;
  }
  return out || (use[0] ?? '').slice(0, max) || 'TBC';
}

/** 1250 -> "1,250" (Indian grouping, like fmtTkn). */
export const num = (n: number) => Math.round(n).toLocaleString('en-IN');

/** Seconds as a board time: 252 -> "4:12", 42 -> "0:42". */
export function boardTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Minutes as "1H 44M" / "38M". */
export function boardDuration(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h ? `${h}H ${String(m % 60).padStart(2, '0')}M` : `${m}M`;
}

/** Share as a whole percent; accepts a 0..1 fraction or a 0..100 percentage. */
export const pct = (share: number) => Math.round(share <= 1 ? share * 100 : share);

export const two = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

/** Team fill on the board ground (secondary when the primary would vanish into it), and its ink. */
export function teamPaint(team: Pick<WrappedTeam, 'primary' | 'secondary'> | null | undefined): { fill: string; ink: string; edge: string | null } {
  const primary = parseHex(team?.primary) ? team!.primary! : null;
  const secondary = parseHex(team?.secondary) ? team!.secondary! : null;
  if (!primary && !secondary) return { fill: '#3A362E', ink: SF_INK, edge: null };
  const close = primary != null && Math.abs(relativeLuminance(primary) - relativeLuminance(SF_BG)) < 0.12;
  const fill = (close && secondary) || primary || secondary!;
  const ink = relativeLuminance(fill) > 0.42 ? SF_BG : '#FFFFFF';
  return { fill, ink, edge: fill !== primary ? primary : null };
}

/** Initials for a crest or photo fallback. */
export function initials(name: string | null | undefined): string {
  const words = boardText(name).split(' ').filter(w => w && !['FC', 'SC', 'AFC', 'CF', 'UNITED', 'CLUB'].includes(w));
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2);
  return words[0][0] + words[1][0];
}
