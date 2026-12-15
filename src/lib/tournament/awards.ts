/**
 * Season awards (owner, 2026-12-14): when the season ends the organisers hand out individual
 * awards. Each one is suggested from the player stats (lib/matchday/stats.ts: most goals, most
 * assists, most clean sheets, goals + assists) and every part is editable: the winner (any player of
 * the tournament), the title, the line under it; awards can be added and removed.
 *
 * Stored in `tournament_settings.extra_settings.awards` (no migration; the settings PATCH merges it
 * and the public bundle carries it, so the awards page reads it like the theme). Kept compact (the
 * shared extra_settings budget is 4000 characters): ids and short text only.
 *
 *   { published: boolean, published_at: string | null,
 *     items: [{ id, title, player_id | null, stat: AwardStat | null, note: string | null }] }
 */
import type { PlayerStats } from '@/lib/matchday/contract';
import { leaderboard } from '@/lib/matchday/stats';

export const AWARDS_SETTINGS_KEY = 'awards';
export const MAX_AWARDS = 10;
export const MAX_TITLE = 40;
export const MAX_NOTE = 80;

/** What an award's stat line counts ('goal_involvements' = goals + assists). */
export type AwardStat = 'goals' | 'assists' | 'clean_sheets' | 'goal_involvements';
export const AWARD_STATS: readonly AwardStat[] = ['goals', 'assists', 'clean_sheets', 'goal_involvements'];

export interface Award {
  id: string;
  title: string;
  player_id: string | null;
  stat: AwardStat | null;
  note: string | null;
}

export interface SeasonAwards {
  published: boolean;
  published_at: string | null;
  items: Award[];
}

export const NO_AWARDS: SeasonAwards = { published: false, published_at: null, items: [] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || null;
};
const isStat = (v: unknown): v is AwardStat => typeof v === 'string' && (AWARD_STATS as readonly string[]).includes(v);

/** Awards cleaned for storing (and reading): known fields, short text, unique ids, at most MAX_AWARDS. */
export function cleanAwards(v: unknown): SeasonAwards {
  if (!isObj(v)) return NO_AWARDS;
  const seen = new Set<string>();
  const items: Award[] = [];
  for (const raw of Array.isArray(v.items) ? v.items : []) {
    if (!isObj(raw) || items.length >= MAX_AWARDS) continue;
    const title = text(raw.title, MAX_TITLE);
    if (!title) continue;
    let id = text(raw.id, 24)?.replace(/[^a-z0-9_-]/gi, '') || `a${items.length + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    items.push({ id, title, player_id: text(raw.player_id, 64), stat: isStat(raw.stat) ? raw.stat : null, note: text(raw.note, MAX_NOTE) });
  }
  const published = v.published === true;
  return { published, published_at: published ? text(v.published_at, 40) : null, items };
}

/** The tournament's awards (none when not set). */
export function awardsOf(settings: { extra_settings?: unknown } | null | undefined): SeasonAwards {
  const extra = settings?.extra_settings;
  return isObj(extra) ? cleanAwards(extra[AWARDS_SETTINGS_KEY]) : NO_AWARDS;
}

/** A player's count for an award's stat. */
export function statValue(stats: PlayerStats | undefined, stat: AwardStat | null): number {
  if (!stats || !stat) return 0;
  return stat === 'goal_involvements' ? stats.goals + stats.assists : stats[stat];
}

/** "12 goals", "3 clean sheets", "9 goals + assists" (empty when zero or no stat). */
export function statLine(stats: PlayerStats | undefined, stat: AwardStat | null): string {
  const n = statValue(stats, stat);
  if (!n || !stat) return '';
  const label: Record<AwardStat, [string, string]> = {
    goals: ['goal', 'goals'],
    assists: ['assist', 'assists'],
    clean_sheets: ['clean sheet', 'clean sheets'],
    goal_involvements: ['goal + assist', 'goals + assists'],
  };
  return `${n} ${label[stat][n === 1 ? 0 : 1]}`;
}

/** The leader on a stat (ties: the leaderboard's tie-breaks), or null when nobody has any. */
export function leaderOn(stats: readonly PlayerStats[], stat: AwardStat): string | null {
  if (stat === 'goal_involvements') {
    const best = stats
      .filter(s => s.goals + s.assists > 0)
      .sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || b.goals - a.goals || a.matches - b.matches || (a.player_id < b.player_id ? -1 : 1))[0];
    return best?.player_id ?? null;
  }
  return leaderboard(stats, stat, 1)[0]?.stats.player_id ?? null;
}

/** The awards a season starts with, each suggested from the stats (winners may be null: no data). */
export function suggestedAwards(stats: readonly PlayerStats[]): Award[] {
  const award = (id: string, title: string, stat: AwardStat): Award => ({ id, title, player_id: leaderOn(stats, stat), stat, note: null });
  return [
    award('player', 'Player of the Tournament', 'goal_involvements'),
    award('boot', 'Golden Boot', 'goals'),
    award('playmaker', 'Playmaker', 'assists'),
    award('glove', 'Golden Glove', 'clean_sheets'),
  ];
}
