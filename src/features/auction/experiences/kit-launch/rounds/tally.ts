/**
 * What the randomiser board shows (pure, unit tested in __tests__/tally.test.ts (same helper as the hammer theme)): picks still
 * queued for their pack opening are hidden, so squad counts never spoil a reveal.
 */
import type { RandomiserPick, RandomiserRoundState, Team } from '@/types/database.types';
import { pickKey } from '@/features/auction/rounds/picks';

export interface BoardTally {
  /** Picks to show, newest first. */
  shownPicks: RandomiserPick[];
  /** Squad size as the board should show it. */
  filled: (teamId: string) => number;
  openOf: (teamId: string) => number;
  /** The next team with open slots after the current turn. */
  nextId: string | null;
  /** Players still in the pot (unsold plus picks not yet shown). */
  left: number;
}

export function boardTally(
  live: { teamsById: Record<string, Pick<Team, 'members'> | undefined>; unsold: readonly unknown[] },
  state: RandomiserRoundState,
  queued: readonly string[],
  maxSquad: number
): BoardTally {
  const waiting = new Set(queued);
  const shownPicks = state.picks.filter(p => !waiting.has(pickKey(state, p))).sort((a, b) => b.seq - a.seq);
  const hidden = state.picks.filter(p => waiting.has(pickKey(state, p)));
  const filled = (teamId: string) => {
    const ids = new Set((live.teamsById[teamId]?.members ?? []).map(m => m.player_id));
    return ids.size - hidden.filter(p => p.team_id === teamId && ids.has(p.player_id)).length;
  };
  const openOf = (id: string) => Math.max(0, maxSquad - filled(id));
  const turnId = state.done ? null : state.order[state.turn] ?? null;
  let nextId: string | null = null;
  if (turnId) {
    const n = state.order.length;
    for (let k = 1; k <= n; k++) {
      const id = state.order[(state.turn + k) % n];
      if (id !== turnId && openOf(id) > 0) {
        nextId = id;
        break;
      }
    }
  }
  return { shownPicks, filled, openOf, nextId, left: live.unsold.length + hidden.length };
}
