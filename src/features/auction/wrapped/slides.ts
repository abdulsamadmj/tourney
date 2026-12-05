import { WRAPPED_SLIDES, fmtTkn, type WrappedPlayer, type WrappedSlideKind, type WrappedStats, type WrappedTeam } from './contract';

/** True when `kind` has something to show for these stats (intro and outro always do). */
export function hasSlide(stats: WrappedStats, kind: WrappedSlideKind): boolean {
  switch (kind) {
    case 'intro':
    case 'outro':
    case 'summary':
      return true;
    case 'longestLot':
      return stats.longestLot !== null || stats.quickestSale !== null;
    case 'squads':
      return stats.squads.some(s => s.signings > 0);
    default:
      return stats[kind] !== null;
  }
}

/** The slides shown for these stats, in WRAPPED_SLIDES order (null stats skipped). */
export function slidesFor(stats: WrappedStats): WrappedSlideKind[] {
  return WRAPPED_SLIDES.filter(k => hasSlide(stats, k));
}

/** True when the auction had at least one real sale (the page has a story to tell). */
export function hasStory(stats: WrappedStats | null | undefined): boolean {
  return !!stats && stats.totals.playersSold > 0;
}

/** 142 -> "2:22", 45 -> "45s", 3725 -> "1:02:05". */
export function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** 94 -> "1h 34m", 40 -> "40 min". */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export const fmtNum = (n: number) => Math.round(n).toLocaleString('en-IN');

/** File-name safe slug for exported PNGs. */
export function exportName(stats: WrappedStats, kind: WrappedSlideKind, index: number): string {
  const base = (stats.tournament.slug || 'tourney').replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  return `${base}-wrapped-${String(index + 1).padStart(2, '0')}-${kind}.png`;
}

/** File name of a slide's video: `spacebar-cup-wrapped-03-top-signing.mp4`. */
export function videoName(stats: WrappedStats, kind: WrappedSlideKind, index: number, ext: 'mp4' | 'webm' = 'mp4'): string {
  const base = (stats.tournament.slug || 'tourney').replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  const slug = kind.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
  return `${base}-wrapped-${String(index + 1).padStart(2, '0')}-${slug}.${ext}`;
}

// ---- the stat sheet ('summary' slide) ---------------------------------------------------------
// Shared, null-safe data for every skin's summary slide, so the numbers and wording match across
// themes. Skins choose the look; they should not recompute the stats.

export interface SummaryTotal {
  key: 'playersSold' | 'bids' | 'spent' | 'averagePrice' | 'duration';
  label: string;
  value: string;
}

/** The headline totals (players sold, bids, tokens, average price, bidding time); unknown ones left out. */
export function summaryTotals(stats: WrappedStats): SummaryTotal[] {
  const t = stats.totals;
  const out: SummaryTotal[] = [
    { key: 'playersSold', label: 'Sold', value: fmtNum(t.playersSold) },
    { key: 'bids', label: 'Bids', value: fmtNum(t.bids) },
    { key: 'spent', label: 'Tokens', value: fmtNum(t.spent) },
  ];
  if (t.averagePrice !== null && Number.isFinite(t.averagePrice)) out.push({ key: 'averagePrice', label: 'Avg price', value: fmtNum(t.averagePrice) });
  if (t.durationMin !== null && t.durationMin > 0) out.push({ key: 'duration', label: 'Bidding', value: fmtMinutes(t.durationMin) });
  return out;
}

export type SummaryCellKey =
  | 'topSigning'
  | 'mostCompetitive'
  | 'biggestSpender'
  | 'mostActive'
  | 'rivalry'
  | 'bargain'
  | 'biggestJump'
  | 'longestLot'
  | 'quickestSale';

export interface SummaryCell {
  key: SummaryCellKey;
  /** Short label ("Top signing"). */
  label: string;
  /** The number, formatted ("480 TKN", "27 bids", "2:22"). */
  value: string;
  /** The who ("Arjun Menon to Calicut Cobras"). */
  detail: string;
  /** The cell's club (tint / badge), and player (photo), when there is one. */
  team: WrappedTeam | null;
  player: WrappedPlayer | null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;

/** The nine headline stats in story order; null stats are left out (so 0..9 cells). */
export function summaryCells(stats: WrappedStats): SummaryCell[] {
  const out: SummaryCell[] = [];
  const s = stats;
  if (s.topSigning) {
    const x = s.topSigning;
    out.push({ key: 'topSigning', label: 'Top signing', value: fmtTkn(x.price), detail: `${x.player.name} to ${x.team.name}`, team: x.team, player: x.player });
  }
  if (s.mostCompetitive) {
    const x = s.mostCompetitive;
    out.push({ key: 'mostCompetitive', label: 'Most fought-over', value: plural(x.bids, 'bid'), detail: `${x.player.name} · ${plural(x.clubs, 'club')}`, team: x.team, player: x.player });
  }
  if (s.biggestSpender) {
    const x = s.biggestSpender;
    out.push({ key: 'biggestSpender', label: 'Biggest spender', value: fmtTkn(x.spent), detail: `${x.team.name} · ${plural(x.signings, 'signing')}`, team: x.team, player: null });
  }
  if (s.mostActive) {
    const x = s.mostActive;
    out.push({ key: 'mostActive', label: 'Most active', value: plural(x.bids, 'bid'), detail: `${x.team.name} · ${plural(x.lotsBidOn, 'lot')}`, team: x.team, player: null });
  }
  if (s.rivalry) {
    const x = s.rivalry;
    out.push({ key: 'rivalry', label: 'Rivalry', value: plural(x.lots, 'lot'), detail: `${x.a.name} v ${x.b.name}`, team: x.a, player: null });
  }
  if (s.bargain) {
    const x = s.bargain;
    out.push({ key: 'bargain', label: 'Bargain', value: fmtTkn(x.price), detail: `${x.player.name} to ${x.team.name}`, team: x.team, player: x.player });
  }
  if (s.biggestJump) {
    const x = s.biggestJump;
    out.push({ key: 'biggestJump', label: 'Biggest jump', value: `+${fmtNum(x.to - x.from)}`, detail: `${x.player.name} · ${fmtNum(x.from)} → ${fmtNum(x.to)}`, team: x.team, player: x.player });
  }
  if (s.longestLot) {
    const x = s.longestLot;
    out.push({ key: 'longestLot', label: 'Longest lot', value: fmtDuration(x.seconds), detail: x.team ? `${x.player.name} to ${x.team.name}` : `${x.player.name} · unsold`, team: x.team, player: x.player });
  }
  if (s.quickestSale) {
    const x = s.quickestSale;
    out.push({ key: 'quickestSale', label: 'Quickest sale', value: fmtDuration(x.seconds), detail: `${x.player.name} · ${fmtTkn(x.price)}`, team: x.team, player: x.player });
  }
  return out;
}

export interface SummarySquads {
  /** The clubs shown (most spent first, clubs with signings only), at most `max`. */
  rows: WrappedStats['squads'];
  /** Clubs with signings not shown ("+3 more"). */
  more: number;
}

/**
 * The squads table: clubs that signed someone, most spent first, in at most `max` lines (default
 * 8) counting the "+N more" line: 10 clubs with max 8 -> 7 rows and `more: 3`.
 */
export function summarySquads(stats: WrappedStats, max = 8): SummarySquads {
  const all = stats.squads.filter(s => s.signings > 0);
  const lines = Math.max(1, Math.floor(max));
  if (all.length <= lines) return { rows: all, more: 0 };
  const rows = all.slice(0, Math.max(1, lines - 1));
  return { rows, more: all.length - rows.length };
}
