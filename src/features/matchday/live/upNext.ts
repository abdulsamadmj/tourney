import type { Lineup, LineupSpot } from '@/lib/matchday/contract';

/**
 * The lineup an "Up next" post shows for one team: the captain's lineup when one is set, else the
 * squad in its listed order on a 2-2-2-1 (front to back: two, two, two, then the keeper). Pure.
 */
export interface UpNextLineup {
  lineup: Lineup;
  /** The captain set it (else it is the squad laid out 2-2-2-1). */
  set: boolean;
}

/**
 * 2-2-2-1 from the front (1-2-2-2 from the keeper): x/y on the team's half (y 0 = halfway line,
 * 1 = own goal), in list order. The middle two play wide.
 */
export const FALLBACK_SPOTS: ReadonlyArray<Pick<LineupSpot, 'x' | 'y'>> = [
  { x: 0.26, y: 0.1 },
  { x: 0.74, y: 0.1 },
  { x: 0.1, y: 0.37 },
  { x: 0.9, y: 0.37 },
  { x: 0.26, y: 0.64 },
  { x: 0.74, y: 0.64 },
  { x: 0.5, y: 0.92 },
];

export function upNextLineup(captainSet: Lineup | null | undefined, squad: readonly string[], matchId: string, teamId: string): UpNextLineup | null {
  if (captainSet && captainSet.starters.length) return { lineup: captainSet, set: true };
  const ids = squad.slice(0, FALLBACK_SPOTS.length);
  if (!ids.length) return null;
  return {
    set: false,
    lineup: {
      match_id: matchId,
      team_id: teamId,
      starters: ids.map((player_id, i) => ({ player_id, ...FALLBACK_SPOTS[i] })),
      bench: squad.slice(FALLBACK_SPOTS.length),
      captain_player_id: null,
      shape: '2-2-2-1',
      updated_at: '',
      updated_by: null,
    },
  };
}
