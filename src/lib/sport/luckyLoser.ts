/**
 * The badminton knockout's next round (docs/design/BADMINTON.md): the winners of a finished round,
 * in bracket order, play on; when that leaves an odd number, the best loser of the round (the
 * "lucky loser": the closest defeat by points, then the most points won) joins at the end so every
 * round pairs up. A lone entry (a bye, `away` empty) goes through without playing. One winner left
 * is the category's champion. Pure.
 */
import type { Side } from './badminton';

export interface RoundMatch {
  id: string;
  /** Bracket order inside the round (0-based). */
  position: number;
  home: string | null;
  away: string | null;
  winner: string | null;
  /** Points won over the whole match (all games). */
  home_points: number;
  away_points: number;
}

export interface NextRound {
  /** The entries of the next round in order: pairs (0,1), (2,3)... */
  entrants: string[];
  /** Who got in as lucky loser (at most one per round). */
  lucky: string[];
  pairs: [string, string][];
  /** The winner when only one entry is left. */
  champion: string | null;
}

/** Whether every match of the round has a winner (a bye counts as won by its entry). */
export const roundDone = (round: readonly RoundMatch[]) => round.length > 0 && round.every(m => !!(m.winner || (m.home && !m.away) || (!m.home && m.away)));

const winnerOf = (m: RoundMatch): string | null => m.winner ?? (m.home && !m.away ? m.home : !m.home && m.away ? m.away : null);

export function nextRound(round: readonly RoundMatch[]): NextRound {
  const ordered = [...round].sort((a, b) => a.position - b.position);
  const winners = ordered.map(winnerOf).filter((x): x is string => !!x);
  if (winners.length <= 1) return { entrants: winners, lucky: [], pairs: [], champion: winners[0] ?? null };
  const entrants = [...winners];
  const lucky: string[] = [];
  if (entrants.length % 2 === 1) {
    const losers = ordered
      .filter(m => m.home && m.away && m.winner)
      .map(m => {
        const lostSide: Side = m.winner === m.home ? 'away' : 'home';
        const own = lostSide === 'home' ? m.home_points : m.away_points;
        const opp = lostSide === 'home' ? m.away_points : m.home_points;
        return { id: (lostSide === 'home' ? m.home : m.away) as string, beatenBy: m.winner as string, margin: opp - own, points: own, position: m.position };
      })
      .sort((a, b) => a.margin - b.margin || b.points - a.points || a.position - b.position);
    const best = losers[0];
    if (best) {
      lucky.push(best.id);
      entrants.push(best.id);
      // Never straight back against the entry who just beat them: swap with the pair before.
      const n = entrants.length;
      if (n >= 4 && entrants[n - 2] === best.beatenBy) [entrants[n - 2], entrants[n - 3]] = [entrants[n - 3], entrants[n - 2]];
    } else {
      // No loser to bring in (every match a bye): the last entry waits a round.
    }
  }
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < entrants.length; i += 2) pairs.push([entrants[i], entrants[i + 1]]);
  return { entrants, lucky, pairs, champion: null };
}

/** matches.stage for a knockout round of `matches` matches (the CHECK has no earlier rounds: their code tells them apart). */
export const stageForRound = (matches: number): 'final' | 'semi_final' | 'quarter_final' => (matches <= 1 ? 'final' : matches === 2 ? 'semi_final' : 'quarter_final');

/** "Final", "Semi-finals", "Quarter-finals", "Round 2". */
export function roundLabel(round: number, matches: number): string {
  if (matches <= 1) return 'Final';
  if (matches === 2) return 'Semi-finals';
  if (matches <= 4 && round > 1) return 'Quarter-finals';
  return `Round ${round}`;
}

/** Match code: "MS-R2-3" (category, round, 1-based position). */
export const matchCode = (category: string, round: number, position: number) => `${category}-R${round}-${position + 1}`;
