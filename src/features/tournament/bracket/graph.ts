/**
 * Knockout bracket from the match graph (next_match_id / loser_next_match_id), so any bracket size
 * the engine generates draws itself: columns from the first round to the final, the losers' final
 * (third place) on its own. Matches without links (older data) fall back to columns by stage.
 */
import type { Team } from '@/types/database.types';
import { STAGE_ORDER, stageTitle, type FormatMatch } from './labels';

export interface BracketColumn {
  title: string;
  matches: FormatMatch[];
}

export interface BracketModel {
  columns: BracketColumn[];
  third: FormatMatch | null;
  final: FormatMatch | null;
  champion: Team | null;
  runnerUp: Team | null;
}

const isThird = (m: FormatMatch) => m.stage === 'third_place' || m.code === '3P';
export const isKnockoutMatch = (m: FormatMatch) => m.stage !== 'group' && !(m.code ?? '').startsWith('L-') && !(m.code ?? '').startsWith('G-');

const bySlotThenNumber = (a: FormatMatch, b: FormatMatch) =>
  (a.next_match_slot === 'home' ? 0 : a.next_match_slot === 'away' ? 1 : 2) - (b.next_match_slot === 'home' ? 0 : b.next_match_slot === 'away' ? 1 : 2) ||
  a.match_number - b.match_number;

export function buildBracket(all: FormatMatch[]): BracketModel {
  const ko = all.filter(isKnockoutMatch);
  const third = ko.find(isThird) ?? null;
  const main = ko.filter(m => !isThird(m));
  const ids = new Set(main.map(m => m.id));
  const roots = main.filter(m => !m.next_match_id || !ids.has(m.next_match_id));
  const final = roots.find(m => m.stage === 'final' || m.code === 'F') ?? (roots.length === 1 ? roots[0] : null);

  let columns: BracketColumn[] = [];
  const linked = main.some(m => m.next_match_id && ids.has(m.next_match_id));
  if (final && linked) {
    const seen = new Set<string>([final.id]);
    const cols: FormatMatch[][] = [[final]];
    for (;;) {
      const prev = cols[cols.length - 1];
      const next = prev.flatMap(p => main.filter(m => m.next_match_id === p.id && !seen.has(m.id)).sort(bySlotThenNumber));
      if (!next.length) break;
      next.forEach(m => seen.add(m.id));
      cols.push(next);
    }
    // Anything the walk did not reach (a broken link) goes in front, by stage.
    const rest = main.filter(m => !seen.has(m.id));
    columns = cols.reverse().map(ms => ({ title: stageTitle(ms[0].stage), matches: ms }));
    if (rest.length) columns.unshift({ title: 'Other matches', matches: rest.sort((a, b) => a.match_number - b.match_number) });
  } else {
    columns = STAGE_ORDER.filter(s => s !== 'group' && s !== 'third_place')
      .map(stage => ({ title: stageTitle(stage), matches: main.filter(m => m.stage === stage).sort((a, b) => a.match_number - b.match_number) }))
      .filter(c => c.matches.length);
  }

  const done = final?.status === 'completed' && final.winner_team_id ? final : null;
  const champion = done ? (done.winner_team_id === done.home_team_id ? done.home_team : done.away_team) ?? done.winner_team ?? null : null;
  const runnerUp = done ? (done.winner_team_id === done.home_team_id ? done.away_team : done.home_team) ?? null : null;
  return { columns, third, final, champion, runnerUp };
}

/**
 * Where the winner and the loser of a knockout match go: "Final", "Losers’ final" or a match code.
 * Null when the match feeds nothing (the final).
 */
export function progression(match: FormatMatch, all: FormatMatch[]): { winnerTo: FormatMatch | null; loserTo: FormatMatch | null } {
  const find = (id: string | null | undefined) => (id ? all.find(m => m.id === id) ?? null : null);
  return { winnerTo: find(match.next_match_id), loserTo: find(match.loser_next_match_id) };
}

/** Winner side of a completed or decided match: by score, then penalties, then winner_team_id. */
export function winnerSide(m: Pick<FormatMatch, 'home_score' | 'away_score' | 'home_pens' | 'away_pens' | 'winner_team_id' | 'home_team_id' | 'away_team_id'>): 'home' | 'away' | null {
  if (m.winner_team_id && m.winner_team_id === m.home_team_id) return 'home';
  if (m.winner_team_id && m.winner_team_id === m.away_team_id) return 'away';
  if (m.home_score !== m.away_score) return m.home_score > m.away_score ? 'home' : 'away';
  if (m.home_pens != null && m.away_pens != null && m.home_pens !== m.away_pens) return m.home_pens > m.away_pens ? 'home' : 'away';
  return null;
}
