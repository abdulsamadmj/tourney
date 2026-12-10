/**
 * Badminton draws on the screens (docs/design/BADMINTON.md): a category's matches by round in
 * bracket order, byes, and the rounds still to come. The draw itself and the next rounds are made
 * by src/lib/sport/badmintonProgress.ts (Worker and demo). Pure.
 */
import { roundOf } from './badmintonProgress';
import { roundLabel } from './luckyLoser';

export { roundOf };

/** Round 1 order: entries as entered, or shuffled. */
export type DrawOrder = 'as_entered' | 'shuffle';

/* ------------------------------------------------------------------ rounds for the screens */

export interface RoundMatchLike {
  id: string;
  category?: string | null;
  round?: number | null;
  code?: string | null;
  match_number: number;
  home_team_id: string | null;
  away_team_id: string | null;
}

/** Position inside the round from the code ("MS-R2-3" -> 2), else the match number. */
export function positionOf(m: Pick<RoundMatchLike, 'code' | 'match_number'>): number {
  const r = /-R\d+-(\d+)$/.exec(m.code ?? '');
  return r ? Number(r[1]) - 1 : m.match_number;
}

export interface CategoryRound<M> {
  round: number;
  title: string;
  matches: M[];
}

/** A category's matches by round, in bracket order; titled "Round 1", "Semi-finals", "Final". */
export function categoryRounds<M extends RoundMatchLike>(matches: readonly M[], category: string): CategoryRound<M>[] {
  const mine = matches.filter(m => m.category === category);
  const rounds = [...new Set(mine.map(roundOf))].sort((a, b) => a - b);
  return rounds.map(round => {
    const ms = mine.filter(m => roundOf(m) === round).sort((a, b) => positionOf(a) - positionOf(b) || a.match_number - b.match_number);
    return { round, title: roundLabel(round, ms.length), matches: ms };
  });
}

/** A bye: one side only. */
export const isBye = (m: Pick<RoundMatchLike, 'home_team_id' | 'away_team_id'>) => !!m.home_team_id !== !!m.away_team_id;

/**
 * The rounds still to come after a round of `matches` matches (byes included: each sends one entry
 * on), as match counts: an odd number of winners gets the lucky loser, one winner is the champion.
 * 5 entries: round 1 has 3 (one a bye) -> [2, 1] (semi-finals, final).
 */
export function projectRounds(matches: number): number[] {
  const out: number[] = [];
  let m = matches;
  while (m > 1) {
    m = (m % 2 ? m + 1 : m) / 2;
    out.push(m);
  }
  return out;
}
