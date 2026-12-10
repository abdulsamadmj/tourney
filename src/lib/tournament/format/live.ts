/**
 * What the tournament dashboard, admin console and captain phones read (TournamentLive minus
 * `loading`): built the same way by the Worker (live snapshot and GET /api/tournaments/:id/flow)
 * and by the offline demo store.
 */
import type { FormatConfig, StageBoardProps, TournamentFlow, TournamentLive } from './contract';
import { boardGroups, groupStageComplete, type FlowMatch } from './flow';
import { computeStandings } from './standings';

export type TournamentLiveData = Omit<TournamentLive, 'loading'>;

export interface LiveMatchRow extends FlowMatch {
  home_pens?: number | null;
  away_pens?: number | null;
  venue?: string | null;
  winner_team_id?: string | null;
  home_source?: string | null;
  away_source?: string | null;
  completed_at?: string | null;
  /** Badminton (0022): passed on to the compact match when set (the big screen's courts and brackets). */
  category?: string | null;
  round?: number | null;
  score_detail?: unknown;
}

export interface LiveInput {
  tournamentId: string;
  flow: TournamentFlow | null;
  format: FormatConfig;
  groups: readonly { id: string; name: string; order_index: number }[];
  groupTeams: readonly { group_id: string; team_id: string; position: number | null }[];
  matches: readonly LiveMatchRow[];
  cards?: Record<string, number> | null;
}

type CompactMatch = StageBoardProps['matches'][number];

const STATUS_ORDER: Record<string, number> = { live: 0, scheduled: 1, postponed: 2, completed: 3, cancelled: 4 };
const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

/** Compact matches: live first, then next up (by kick-off), then recent (latest first). */
export function compactMatches(matches: readonly LiveMatchRow[]): CompactMatch[] {
  return [...matches]
    .sort((a, b) => {
      const s = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
      if (s) return s;
      if (a.status === 'completed') return time(b.completed_at ?? b.scheduled_at) - time(a.completed_at ?? a.scheduled_at) || b.match_number - a.match_number;
      return time(a.scheduled_at) - time(b.scheduled_at) || a.match_number - b.match_number;
    })
    .map(m => ({
      id: m.id,
      code: m.code ?? null,
      stage: m.stage,
      status: m.status,
      home_team_id: m.home_team_id,
      away_team_id: m.away_team_id,
      home_source: m.home_source ?? null,
      away_source: m.away_source ?? null,
      home_score: m.home_score,
      away_score: m.away_score,
      home_pens: m.home_pens ?? null,
      away_pens: m.away_pens ?? null,
      scheduled_at: m.scheduled_at,
      venue: m.venue ?? null,
      winner_team_id: m.winner_team_id ?? null,
      // Badminton only (football rows have neither): the category, round and the rally score.
      ...(m.category ? { category: m.category, round: m.round ?? null } : {}),
      ...(m.score_detail != null ? { score_detail: m.score_detail } : {}),
    }));
}

export function buildLiveData(input: LiveInput): TournamentLiveData {
  const groups = boardGroups(input);
  const groupStageMatches = input.matches.filter(m => m.stage === 'group' && !m.is_knockout);
  const standings = computeStandings(groups, groupStageMatches, input.format, {
    cards: input.cards,
    lots: input.flow?.lots,
    lotsSeed: input.tournamentId,
  });
  return {
    flow: input.flow,
    format: input.format,
    groups,
    standings,
    matches: compactMatches(input.matches),
    groupStageComplete: groupStageComplete(input.matches),
  };
}
