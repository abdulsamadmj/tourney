import type { Team } from '@/types/database.types';

const DROP_WORDS = new Set(['FC', 'SC', 'UNITED', 'AFC', 'CF', 'CLUB']);

/**
 * Crest monogram from a team name (spec 0.2):
 * first letters of the first two words, ignoring FC / SC / United;
 * a single word gives its first two letters. "Neon Strikers FC" → "NS", "Apex" → "AP".
 */
export function monogram(name: string | null | undefined): string {
  const words = (name ?? '')
    .split(/[\s\-_.]+/)
    .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  const kept = words.filter(w => !DROP_WORDS.has(w.toUpperCase()));
  const use = kept.length ? kept : words;
  if (use.length === 0) return '?';
  if (use.length === 1) return use[0].slice(0, 2).toUpperCase();
  return (use[0][0] + use[1][0]).toUpperCase();
}

/** Parse #rgb / #rrggbb into 0..255 channels (null if not a hex colour). */
export function parseHex(hex: string | null | undefined): [number, number, number] | null {
  if (!hex) return null;
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** WCAG relative luminance (0 = black, 1 = white). Unknown colours count as 0. */
export function relativeLuminance(hex: string | null | undefined): number {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Text colour to put ON a team-colour fill (spec 0.2): luminance > 0.42 → darkInk, else white. */
export function readableInk(hex: string | null | undefined, darkInk = '#0A0A0A'): string {
  return relativeLuminance(hex) > 0.42 ? darkInk : '#FFFFFF';
}

/**
 * Fill colour for a team on a given background (spec 0.2): if the primary colour is within
 * 12% luminance of the background, use the secondary colour for fills (keep primary as an edge).
 */
export function teamFill(team: Pick<Team, 'primary_color' | 'secondary_color'>, bgHex: string): string {
  const close = Math.abs(relativeLuminance(team.primary_color) - relativeLuminance(bgHex)) < 0.12;
  return close && team.secondary_color ? team.secondary_color : team.primary_color;
}

/** Tokens left in the team wallet (allocated − spent); falls back to `fallback` when no wallet. */
export function walletLeft(team: Team | null | undefined, fallback = 0): number {
  const w = team?.wallet;
  return w ? w.allocated_tokens - w.spent_tokens : fallback;
}

/** Squad size (members as returned by dataService.getTeams). */
export function memberCount(team: Team | null | undefined): number {
  return team?.members?.length ?? 0;
}
