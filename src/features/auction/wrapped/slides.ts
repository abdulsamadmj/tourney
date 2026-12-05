import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from './contract';

/** True when `kind` has something to show for these stats (intro and outro always do). */
export function hasSlide(stats: WrappedStats, kind: WrappedSlideKind): boolean {
  switch (kind) {
    case 'intro':
    case 'outro':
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
