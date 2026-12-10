import type { Match } from '@/types/database.types';

/**
 * The team's next match: live first, else the earliest scheduled one by kick-off (then match
 * number). Null when nothing is left to play.
 */
export function nextTeamMatch<M extends Pick<Match, 'id' | 'status' | 'scheduled_at' | 'match_number' | 'home_team_id' | 'away_team_id'>>(
  matches: readonly M[],
  teamId: string,
): M | null {
  const mine = matches.filter(m => m.home_team_id === teamId || m.away_team_id === teamId);
  const live = mine.find(m => m.status === 'live');
  if (live) return live;
  const at = (m: M) => (m.scheduled_at ? Date.parse(m.scheduled_at) || Infinity : Infinity);
  return [...mine].filter(m => m.status === 'scheduled').sort((a, b) => at(a) - at(b) || a.match_number - b.match_number)[0] ?? null;
}
