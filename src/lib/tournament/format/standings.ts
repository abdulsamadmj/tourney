/**
 * Group standings with the format's tiebreakers (FIFA order: overall criteria first, then a
 * head-to-head mini-league among the tied teams only). When a head-to-head criterion splits a tied
 * set, the head-to-head criteria are applied again from the first one to each smaller set that is
 * still tied (UEFA/FIFA "recompute among the remaining teams"). `fair_play` (yellow 1, red 3; fewer
 * is better) is used when card data is given, else skipped. A tie on everything ends with `lots`:
 * the recorded drawing of lots (tournament_flow.lots, a fair shuffle made once), else a stable
 * pseudo-random order from a hash of `lotsSeed` and the team id, so it never changes on reload.
 */
import type { FormatConfig, SlotLabel, StageBoardProps, Tiebreaker } from './contract';
import type { Qualifier } from './knockoutDraw';
import { hash32 } from './rng';

export type StandingRow = StageBoardProps['standings'][string][number];

export interface StandingsMatch {
  group_id?: string | null;
  stage: string;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number;
  away_score: number;
}

export interface StandingsOptions {
  /** Card points per team (yellow 1, red 3). Omit when there is no card data. */
  cards?: Record<string, number> | null;
  /** Recorded drawing of lots (team ids, best first). */
  lots?: readonly string[] | null;
  /** Seed for the fallback lots order (the tournament id). */
  lotsSeed?: string;
}

interface Line {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  points: number;
}

const emptyLine = (): Line => ({ played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 });

const counts = (m: StandingsMatch) => m.status === 'completed' && !!m.home_team_id && !!m.away_team_id && m.home_team_id !== m.away_team_id;

function table(ids: readonly string[], matches: readonly StandingsMatch[], points: FormatConfig['points']): Map<string, Line> {
  const set = new Set(ids);
  const out = new Map(ids.map(id => [id, emptyLine()]));
  for (const m of matches) {
    if (!counts(m) || !set.has(m.home_team_id!) || !set.has(m.away_team_id!)) continue;
    const h = out.get(m.home_team_id!)!;
    const a = out.get(m.away_team_id!)!;
    h.played++;
    a.played++;
    h.gf += m.home_score;
    h.ga += m.away_score;
    a.gf += m.away_score;
    a.ga += m.home_score;
    if (m.home_score > m.away_score) {
      h.won++;
      a.lost++;
      h.points += points.win;
      a.points += points.loss;
    } else if (m.home_score < m.away_score) {
      a.won++;
      h.lost++;
      a.points += points.win;
      h.points += points.loss;
    } else {
      h.drawn++;
      a.drawn++;
      h.points += points.draw;
      a.points += points.draw;
    }
  }
  return out;
}

const H2H: readonly Tiebreaker[] = ['h2h_points', 'h2h_goal_difference', 'h2h_goals_for'];

/** Lots order: position in the recorded lots, else the hash order. Lower = better. */
function lotsKey(opts: StandingsOptions): (id: string) => number {
  const order = new Map((opts.lots ?? []).map((id, i) => [id, i]));
  const seed = opts.lotsSeed ?? '';
  return id => (order.has(id) ? order.get(id)! : 1e6 + hash32(`${seed}:${id}`) / 4294967296);
}

/**
 * Order `ids` (one group) by the tiebreakers. Matches must be the group's own matches (any others
 * between these teams are counted too, so pass group-stage matches only).
 */
export function rankTeams(ids: readonly string[], matches: readonly StandingsMatch[], format: Pick<FormatConfig, 'points' | 'tiebreakers'>, opts: StandingsOptions = {}): string[] {
  const overall = table(ids, matches, format.points);
  const criteria: Tiebreaker[] = [...format.tiebreakers.filter(t => t !== 'lots' && (t !== 'fair_play' || !!opts.cards)), 'lots'];
  const firstH2h = criteria.findIndex(c => H2H.includes(c));
  const lots = lotsKey(opts);

  const value = (c: Tiebreaker, id: string, mini: () => Map<string, Line>): number => {
    const o = overall.get(id)!;
    switch (c) {
      case 'points':
        return o.points;
      case 'goal_difference':
        return o.gf - o.ga;
      case 'goals_for':
        return o.gf;
      case 'wins':
        return o.won;
      case 'h2h_points':
        return mini().get(id)!.points;
      case 'h2h_goal_difference': {
        const l = mini().get(id)!;
        return l.gf - l.ga;
      }
      case 'h2h_goals_for':
        return mini().get(id)!.gf;
      case 'fair_play':
        return -(opts.cards?.[id] ?? 0);
      case 'lots':
        return -lots(id);
    }
  };

  const order = (subset: string[], from: number): string[] => {
    if (subset.length <= 1) return subset;
    for (let i = from; i < criteria.length; i++) {
      const c = criteria[i];
      let cache: Map<string, Line> | null = null;
      const mini = () => (cache ??= table(subset, matches, format.points));
      const vals = new Map(subset.map(id => [id, value(c, id, mini)]));
      const distinct = [...new Set(vals.values())].sort((a, b) => b - a);
      if (distinct.length === 1) continue;
      const isH2h = H2H.includes(c);
      return distinct.flatMap(v => {
        const bucket = subset.filter(id => vals.get(id) === v);
        // A smaller tied set after a head-to-head split: head-to-head again among those teams only.
        return order(bucket, isH2h && firstH2h >= 0 ? firstH2h : i + 1);
      });
    }
    return subset;
  };

  return order([...ids], 0);
}

/** Ranked standings of one group. `advance`: places that qualify (0 = none). */
export function groupStandings(
  ids: readonly string[],
  matches: readonly StandingsMatch[],
  format: Pick<FormatConfig, 'points' | 'tiebreakers'>,
  advance: number,
  opts: StandingsOptions = {},
): StandingRow[] {
  const overall = table(ids, matches, format.points);
  // Before a ball is kicked the table is in draw order (A1, A2, ...), not an arbitrary drawing of lots.
  const nonePlayed = ids.every(id => overall.get(id)!.played === 0);
  return (nonePlayed ? [...ids] : rankTeams(ids, matches, format, opts)).map((id, i) => {
    const l = overall.get(id)!;
    return { team_id: id, played: l.played, won: l.won, drawn: l.drawn, lost: l.lost, gf: l.gf, ga: l.ga, gd: l.gf - l.ga, points: l.points, rank: i + 1, qualifies: i < advance };
  });
}

export interface StandingsGroup {
  id: string;
  teams: readonly { team_id: string }[];
}

/**
 * Standings of every group from its completed group-stage matches (`stage === 'group'`; a match
 * counts for a group when its group_id matches, or, without group ids, when both teams are in it).
 */
export function computeStandings(
  groups: readonly StandingsGroup[],
  matches: readonly StandingsMatch[],
  format: FormatConfig,
  opts: StandingsOptions = {},
): Record<string, StandingRow[]> {
  const advance = format.type === 'groups_knockout' ? format.advancePerGroup : 0;
  const out: Record<string, StandingRow[]> = {};
  for (const g of groups) {
    const ids = g.teams.map(t => t.team_id);
    const set = new Set(ids);
    const own = matches.filter(m => m.stage === 'group' && (m.group_id ? m.group_id === g.id : set.has(m.home_team_id ?? '') && set.has(m.away_team_id ?? '')));
    out[g.id] = groupStandings(ids, own, format, advance, opts);
  }
  return out;
}

/** Card points per team from match events (yellow 1, red 3). */
export function cardPoints(events: readonly { team_id: string | null; event_type: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of events) {
    const pts = e.event_type === 'yellow_card' ? 1 : e.event_type === 'red_card' ? 3 : 0;
    if (pts && e.team_id) out[e.team_id] = (out[e.team_id] ?? 0) + pts;
  }
  return out;
}

/**
 * The knockout qualifiers, best-ranked first: every group's 1st place, then the 2nd places...
 * Within a place, groups are compared by points per match, then goal difference per match, goals
 * per match (per match so groups of different sizes compare fairly), then lots. Slots "1A", "2B"...
 */
export function qualifiersFromStandings(
  groups: readonly { id: string; name: string }[],
  standings: Record<string, readonly StandingRow[]>,
  format: Pick<FormatConfig, 'advancePerGroup'>,
  opts: StandingsOptions = {},
): Qualifier[] {
  const lots = lotsKey(opts);
  const out: Qualifier[] = [];
  for (let tier = 1; tier <= format.advancePerGroup; tier++) {
    const rows = groups
      .map(g => ({ g, row: (standings[g.id] ?? []).find(r => r.rank === tier) }))
      .filter((x): x is { g: { id: string; name: string }; row: StandingRow } => !!x.row);
    const per = (n: number, played: number) => (played ? n / played : 0);
    rows.sort(
      (a, b) =>
        per(b.row.points, b.row.played) - per(a.row.points, a.row.played) ||
        per(b.row.gd, b.row.played) - per(a.row.gd, a.row.played) ||
        per(b.row.gf, b.row.played) - per(a.row.gf, a.row.played) ||
        lots(a.row.team_id) - lots(b.row.team_id),
    );
    for (const { g, row } of rows) {
      const letter = g.name.replace(/^group\s+/i, '').trim() || g.name;
      out.push({ slot: `${tier}${letter}` as SlotLabel, team_id: row.team_id, tier, group: letter });
    }
  }
  return out;
}
