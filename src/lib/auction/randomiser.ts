/**
 * The unsold-player randomiser: after the auction, every unsold player goes to a team that still
 * has room, free. Squads are filled evenly: each pick goes to one of the teams with the FEWEST
 * players (chosen uniformly at random among them), and the players come out in a uniformly random
 * order. Randomness is unbiased (fairIndex: Web Crypto + rejection sampling).
 */
import { fairIndex } from '../fairRandom';

export interface SquadCount {
  id: string;
  members: number;
}

export interface Allocation {
  playerId: string;
  teamId: string;
}

/** Fisher-Yates with an unbiased index source. */
export function fairShuffle<T>(items: readonly T[], index: (n: number) => number = fairIndex): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = index(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Allocate `playerIds` to `teams` without exceeding `maxSquad`. Players left over when every team
 * is full are not in the result (they stay unsold).
 */
export function allocateRandomly(
  playerIds: readonly string[],
  teams: readonly SquadCount[],
  maxSquad: number,
  index: (n: number) => number = fairIndex,
): Allocation[] {
  const counts = new Map(teams.map(t => [t.id, t.members]));
  const order = teams.map(t => t.id);
  const out: Allocation[] = [];
  for (const playerId of fairShuffle(playerIds, index)) {
    const open = order.filter(id => (counts.get(id) ?? 0) < maxSquad);
    if (!open.length) break;
    const fewest = Math.min(...open.map(id => counts.get(id) ?? 0));
    const candidates = open.filter(id => counts.get(id) === fewest);
    const teamId = candidates[index(candidates.length)];
    counts.set(teamId, (counts.get(teamId) ?? 0) + 1);
    out.push({ playerId, teamId });
  }
  return out;
}
