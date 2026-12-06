/** Admin console helpers for the live draws (pure). */
import type { DrawState, GroupDrawState, KnockoutDrawState, StageBoardProps } from '@/lib/tournament/format/contract';
import { sourceLabel } from '../bracket/labels';

export interface DrawProgress {
  made: number;
  total: number;
  left: number;
  done: boolean;
}

export function drawProgress(state: DrawState | null | undefined): DrawProgress {
  if (!state) return { made: 0, total: 0, left: 0, done: false };
  const made = state.picks.length;
  const left = state.kind === 'group_draw' ? state.pots.reduce((n, p) => n + p.length, 0) : state.winnersPot.length + state.runnersPot.length;
  const total = state.kind === 'knockout_draw' ? Math.max(made + left, state.ties.length * 2) : made + left;
  return { made, total, left: total - made, done: state.done || (total > 0 && made >= total) };
}

/** "Kerala FC → Group A · 2" / "Kerala FC (Winner Group A) → SF1 home". Null before the first pick. */
export function lastPickText(state: DrawState | null | undefined, nameOf: (teamId: string) => string): string | null {
  const last = state?.picks[state.picks.length - 1];
  if (!state || !last) return null;
  if (state.kind === 'group_draw') {
    const p = last as GroupDrawState['picks'][number];
    return `${nameOf(p.team_id)} → Group ${p.group_name} · ${p.position}`;
  }
  const p = last as KnockoutDrawState['picks'][number];
  return `${nameOf(p.team_id)} (${sourceLabel(p.slot)}) → ${p.tie} ${p.side}`;
}

/** Group draw board: each group's slots by position (team id or null), from the picks. */
export function groupBoard(state: GroupDrawState, sizes: number[]): { id: string; name: string; slots: (string | null)[] }[] {
  return state.groups.map((g, i) => {
    const picks = state.picks.filter(p => p.group_id === g.id);
    const size = Math.max(sizes[i] ?? 0, ...picks.map(p => p.position));
    const slots: (string | null)[] = Array.from({ length: size }, () => null);
    for (const p of picks) slots[p.position - 1] = p.team_id;
    return { id: g.id, name: g.name, slots };
  });
}

/** Played / total of the matches of one stage kind (group or knockout). */
export function playedOf(matches: StageBoardProps['matches'], kind: 'group' | 'knockout'): { played: number; total: number } {
  const ms = matches.filter(m => (kind === 'group' ? m.stage === 'group' : m.stage !== 'group'));
  return { played: ms.filter(m => m.status === 'completed').length, total: ms.length };
}
