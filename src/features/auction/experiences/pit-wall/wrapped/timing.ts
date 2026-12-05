/**
 * Pit Wall Wrapped: pure helpers for the timing-screen story (unit tested).
 */
import { parseHex, relativeLuminance } from '../../../live/teamIdentity';
import type { WrappedSlideKind, WrappedTeam } from '../../../wrapped/contract';

export const PW_BG = '#111213';
export const PW_CELL = '#1A1C1E';
export const PW_CELL_2 = '#26282C';
export const PW_INK = '#EEF2F6';
export const PW_MUTED = '#9098A2';
export const PW_LINE = '#383D42';
export const PW_RED = '#FF2D1A';

/** F1 sector colours: purple = fastest overall, green = personal best, yellow = slower. */
export const SECTOR = { purple: '#A23BEC', green: '#35D46A', yellow: '#FFC61A', red: PW_RED } as const;
export type Sector = keyof typeof SECTOR;

/** Each slide's session name and sector colour. */
export const SESSION: Record<WrappedSlideKind, { title: string; sector: Sector }> = {
  intro: { title: 'Lights out', sector: 'red' },
  topSigning: { title: 'Pole position', sector: 'purple' },
  mostCompetitive: { title: 'Wheel to wheel', sector: 'red' },
  biggestSpender: { title: 'Top speed', sector: 'purple' },
  mostActive: { title: 'Most laps', sector: 'green' },
  rivalry: { title: 'Battle for position', sector: 'red' },
  bargain: { title: 'The undercut', sector: 'green' },
  biggestJump: { title: 'DRS boost', sector: 'purple' },
  longestLot: { title: 'Longest stint', sector: 'yellow' },
  squads: { title: 'Classification', sector: 'purple' },
  outro: { title: 'Chequered flag', sector: 'red' },
  summary: { title: 'Race report', sector: 'red' },
};

/** 1250 -> "1,250" (Indian grouping, like fmtTkn). */
export const num = (n: number) => Math.round(n).toLocaleString('en-IN');

/** Seconds as a lap time: 252 -> "4:12", 7 -> "0:07", 3725 -> "1:02:05". */
export function lapTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Minutes as a race time: 104 -> "1:44:00". */
export const raceTime = (min: number) => lapTime(Math.max(0, min) * 60);

/** Share as a whole percent; accepts a 0..1 fraction or a 0..100 percentage. */
export const pct = (share: number) => Math.round(share <= 1 ? share * 100 : share);

/** "Marcus de Vance" -> first "Marcus", last "de Vance"; one word goes to last. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? 'Player' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** Timing-tower name: surname upper case, shrunk by length so it never wraps. */
export function towerName(full: string | null | undefined): { initial: string; last: string; k: number } {
  const { first, last } = splitName(full);
  const L = last.toUpperCase();
  const k = L.length > 16 ? 0.6 : L.length > 12 ? 0.72 : L.length > 9 ? 0.86 : 1;
  return { initial: first ? `${first.charAt(0).toUpperCase()}.` : '', last: L, k };
}

/** Team name without a trailing FC / SC / United, for tight cells. */
export function shortClub(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const kept = words.filter(w => !['FC', 'SC', 'AFC', 'CF', 'UNITED', 'CLUB'].includes(w.toUpperCase()));
  return (kept.length ? kept : words).join(' ') || 'Team';
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Ink on a fill: whichever of carbon and white contrasts more (same rule as the live stage). */
export function inkOn(hex: string): string {
  const l = relativeLuminance(hex);
  return contrast(l, relativeLuminance(PW_BG)) >= contrast(l, 1) ? PW_BG : '#FFFFFF';
}

/** Team fill on carbon (secondary when the primary would vanish), its ink and the primary edge. */
export function teamPaint(team: Pick<WrappedTeam, 'primary' | 'secondary'> | null | undefined): { fill: string; ink: string; tick: string } {
  const primary = parseHex(team?.primary) ? team!.primary! : null;
  const secondary = parseHex(team?.secondary) ? team!.secondary! : null;
  if (!primary && !secondary) return { fill: PW_CELL_2, ink: PW_INK, tick: PW_LINE };
  const close = primary != null && Math.abs(relativeLuminance(primary) - relativeLuminance(PW_BG)) < 0.12;
  const fill = (close && secondary) || primary || secondary!;
  return { fill, ink: inkOn(fill), tick: close && secondary ? secondary : primary ?? fill };
}

/** Monogram for a chip: first letters of the first two words (no FC / SC / United). */
export function monogram(name: string | null | undefined): string {
  const words = (name ?? '')
    .split(/[\s\-_.]+/)
    .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(w => w && !['FC', 'SC', 'AFC', 'CF', 'UNITED', 'CLUB'].includes(w.toUpperCase()));
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Gap to the leader in the classification: "LEADER" for P1, else "+5,750". */
export const gapTo = (leader: number, v: number, i: number) => (i === 0 ? 'Leader' : `+${num(Math.max(0, leader - v))}`);

/** Font size so a mono string of n characters (plus extra em) fits width px, capped at max. */
export function fitMono(width: number, n: number, max: number, charEm = 0.6, extraEm = 0): number {
  return Math.max(12, Math.floor(Math.min(max, width / (Math.max(1, n) * charEm + extraEm))));
}
