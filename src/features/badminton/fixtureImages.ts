/**
 * Badminton fixtures as Instagram images (the admin's Export button, src/features/fixtures/
 * exportImages.ts): the matches still to play, one section per category and round ("Men's Singles ·
 * Round 2"), by time inside; each side is its players' names (doubles: one per line), the court
 * under the time. Byes are not fixtures. When every match is played, the whole draw. Pure.
 */
import type { Match, Team } from '@/types/database.types';
import type { ExportRows } from '@/features/fixtures/exportImages';
import { categoryOf, type BadmintonSettings } from '@/lib/sport/badminton';
import { isBye, roundOf } from '@/lib/sport/badmintonDraw';
import { byTime, entryPlayers } from './shared';

export function badmintonExportSections(matches: readonly Match[], settings: BadmintonSettings, labelOf: (m: Match) => string): { title: string; matches: Match[] }[] {
  const real = matches.filter(m => !isBye(m));
  const open = real.filter(m => m.status !== 'completed');
  const order = new Map(settings.categories.map((c, i) => [c.id, i]));
  const sections = new Map<string, { title: string; matches: Match[]; category: number; round: number }>();
  for (const m of [...(open.length ? open : real)].sort(byTime)) {
    const key = `${m.category ?? ''}|${roundOf(m)}`;
    let sec = sections.get(key);
    if (!sec) {
      const name = categoryOf(settings, m.category)?.name ?? m.category ?? 'Matches';
      sections.set(key, (sec = { title: `${name} · ${labelOf(m)}`, matches: [], category: order.get(m.category ?? '') ?? order.size, round: roundOf(m) }));
    }
    sec.matches.push(m);
  }
  return [...sections.values()].sort((a, b) => a.category - b.category || a.round - b.round).map(({ title, matches: ms }) => ({ title, matches: ms }));
}

/** Each side's player names (the entry's name when it has no squad); the court under the time. */
export function badmintonExportRows(teamById: ReadonlyMap<string, Team>): ExportRows {
  return {
    side: (m, s) => {
      const id = s === 'home' ? m.home_team_id : m.away_team_id;
      const team = id ? teamById.get(id) : undefined;
      if (!team) return [];
      const names = entryPlayers(team).map(p => p.full_name);
      return names.length ? names : [team.name];
    },
    sub: m => m.venue || m.code || `#${m.match_number}`,
  };
}
