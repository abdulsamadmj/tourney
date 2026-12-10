import type { MatchEventRecord } from '@/lib/matchday/contract';

/** What a player did in a match, for the badges on their lineup token. */
export interface PlayerMatchStats {
  goals: number;
  ownGoals: number;
  assists: number;
  yellow: number;
  red: number;
}

export type MatchStats = Record<string, PlayerMatchStats>;

const blank = (): PlayerMatchStats => ({ goals: 0, ownGoals: 0, assists: 0, yellow: 0, red: 0 });

/** Goals, assists and cards per player from a match's events (shoot-out kicks are not goals). Pure. */
export function matchStats(events: readonly Pick<MatchEventRecord, 'kind' | 'player_id' | 'assist_player_id'>[] | null | undefined): MatchStats {
  const out: MatchStats = {};
  const of = (id: string) => (out[id] ??= blank());
  for (const e of events ?? []) {
    const p = e.player_id;
    switch (e.kind) {
      case 'goal':
      case 'penalty_goal':
        if (p) of(p).goals++;
        if (e.kind === 'goal' && e.assist_player_id) of(e.assist_player_id).assists++;
        break;
      case 'own_goal':
        if (p) of(p).ownGoals++;
        break;
      case 'yellow_card':
        if (p) of(p).yellow++;
        break;
      case 'second_yellow':
        if (p) {
          of(p).yellow = Math.max(1, of(p).yellow);
          of(p).red++;
        }
        break;
      case 'red_card':
        if (p) of(p).red++;
        break;
    }
  }
  return out;
}
