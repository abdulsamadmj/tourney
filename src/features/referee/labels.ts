/** Words of the referee console (periods, actions, kinds) and small helpers. */
import type { LiveAction } from '@/lib/matchday/clock';
import type { LiveMatch, MatchEventKind } from '@/lib/matchday/contract';
import { EVENT_LABELS } from '@/lib/matchday/events';
import type { BoardTeam } from '@/lib/matchday/refereeTypes';
import { roundOf } from '@/lib/sport/badmintonProgress';
import { roundLabel } from '@/lib/sport/luckyLoser';

export function periodLabel(m: Pick<LiveMatch, 'status' | 'clock'>): string {
  const p = m.clock.period;
  if (m.status === 'scheduled') return 'Not started';
  if (m.status === 'completed') return 'Full time';
  if (m.status === 'half_time') return p === 1 ? 'Half time' : p === 2 ? 'End of normal time' : p === 3 ? 'Extra time: half time' : 'Break';
  return p === 1 ? '1st half' : p === 2 ? '2nd half' : p === 3 ? 'Extra time 1' : p === 4 ? 'Extra time 2' : p === 5 ? 'Penalty shoot-out' : 'Live';
}

export function actionLabel(a: LiveAction, m: Pick<LiveMatch, 'clock' | 'status'>): string {
  switch (a) {
    case 'start':
      return 'Kick off';
    case 'pause':
      return 'Pause';
    case 'resume':
      return 'Resume';
    case 'half_time':
      return 'Half time';
    case 'second_half':
      return 'Second half';
    case 'extra_time':
      return m.clock.period === 3 ? 'ET second half' : 'Extra time';
    case 'shootout':
      return 'Shoot-out';
    case 'end':
      return 'Full time';
    case 'reopen':
      return 'Reopen';
  }
}

/** Short labels for the quick event buttons. */
export const QUICK_KINDS: { kind: MatchEventKind; label: string }[] = [
  { kind: 'goal', label: 'Goal' },
  { kind: 'penalty_goal', label: 'Pen goal' },
  { kind: 'own_goal', label: 'Own goal' },
  { kind: 'penalty_miss', label: 'Pen miss' },
  { kind: 'yellow_card', label: 'Yellow' },
  { kind: 'red_card', label: 'Red' },
  { kind: 'substitution', label: 'Sub' },
  { kind: 'save', label: 'Save' },
  { kind: 'chance', label: 'Chance' },
  { kind: 'foul', label: 'Foul' },
  { kind: 'corner', label: 'Corner' },
  { kind: 'offside', label: 'Offside' },
  { kind: 'injury', label: 'Injury' },
];

export const kindLabel = (k: MatchEventKind) => EVENT_LABELS[k] ?? k;

/** Kinds whose player is asked for (the picker opens). */
export const ASKS_PLAYER: ReadonlySet<MatchEventKind> = new Set<MatchEventKind>([
  'goal', 'penalty_goal', 'own_goal', 'penalty_miss', 'yellow_card', 'second_yellow', 'red_card', 'substitution', 'save', 'chance', 'foul', 'offside', 'injury',
]);

export const teamName = (teams: Map<string, BoardTeam>, id: string | null, fallback = 'TBD') => (id ? teams.get(id)?.name ?? fallback : fallback);

/** Kick-off time in the viewer's locale: "Sat 14:30". */
export function kickoff(iso: string | null | undefined): string {
  if (!iso) return 'Time to be set';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

export const stageName = (stage: string | undefined) =>
  stage === 'final' ? 'Final' : stage === 'semi_final' ? 'Semi-final' : stage === 'quarter_final' ? 'Quarter-final' : stage === 'third_place' ? 'Third place' : stage === 'group' ? 'Group' : '';

/** Badminton: "Round 1", "Quarter-finals", "Semi-finals", "Final" from the match's code and its round's size. */
export function badmintonRoundName(m: Pick<LiveMatch, 'code' | 'category'>, all: readonly Pick<LiveMatch, 'code' | 'category'>[]): string {
  if (!m.code) return '';
  const round = roundOf({ code: m.code });
  const size = all.filter(x => x.category === m.category && x.code && roundOf({ code: x.code }) === round).length;
  return roundLabel(round, size || 1);
}
