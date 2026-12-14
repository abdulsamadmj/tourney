/**
 * Player match stats (docs/design/MATCHDAY.md, player module; PlayerStats in ./contract.ts).
 *
 * Pure: the Worker (GET /api/tournaments/:id/player-stats), the demo store and the player pages all
 * call these with whatever rows they have. Tolerant on purpose:
 *   - events may be the 0001 shape (`event_type`, six kinds) or the 0017 shape (`kind`, any
 *     MatchEventKind, `player_in_id`); unknown kinds are ignored;
 *   - lineups (0018) may be missing entirely, or only for some matches / teams: then a player's
 *     appearances fall back to the matches their team played (and any match they have an event in);
 *   - only matches that started count (live, half time, completed); wins and clean sheets only
 *     once completed.
 * Owner rule: match stats only (goals, assists, cards, appearances, clean sheets), never ratings.
 */
import type { PlayerStats } from './contract';

/** The match fields stats need (Match rows of any backend satisfy it). */
export interface StatsMatch {
  id: string;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number;
  away_score: number;
  winner_team_id?: string | null;
  home_pens?: number | null;
  away_pens?: number | null;
  scheduled_at?: string | null;
  match_number?: number;
}

/** An event row: the 0001 columns (`event_type`) or the 0017 ones (`kind`, `player_in_id`). */
export interface StatsEvent {
  match_id: string;
  team_id: string | null;
  player_id: string | null;
  assist_player_id?: string | null;
  player_in_id?: string | null;
  kind?: string | null;
  event_type?: string | null;
  minute?: number | null;
}

/**
 * A lineup (0018): starters by player id (a LineupSpot list or plain ids) and the bench. A spot's `y`
 * (0..1, own goal = 1) tells who is in goal.
 */
export interface StatsLineup {
  match_id: string;
  team_id: string;
  starters: readonly ({ player_id: string; y?: number } | string)[];
  bench?: readonly string[] | null;
}

/** Squad membership: the player's current team. */
export interface StatsMember {
  player_id: string;
  team_id: string;
}

export interface StatsInput {
  matches: readonly StatsMatch[];
  events: readonly StatsEvent[];
  members: readonly StatsMember[];
  lineups?: readonly StatsLineup[] | null;
  /** Extra player ids to include with zeroes (e.g. every player of the tournament). */
  playerIds?: readonly string[];
  /** Players' registered positions ('GK', ...): the keeper of a team without a lineup. */
  positions?: readonly { id: string; position?: string | null }[];
}

/** Match statuses whose events count (0017 may add half_time to matches.status). */
export const STARTED_STATUSES: readonly string[] = ['live', 'half_time', 'completed'];

export const eventKind = (e: Pick<StatsEvent, 'kind' | 'event_type'>): string => String(e.kind ?? e.event_type ?? '');

const isStarted = (m: StatsMatch) => STARTED_STATUSES.includes(m.status);

/** The winning team of a completed match (winner_team_id, else the score, else the shoot-out); null for a draw or a match not finished. */
export function matchWinner(m: StatsMatch): string | null {
  if (m.status !== 'completed') return null;
  if (m.winner_team_id) return m.winner_team_id;
  if (m.home_score !== m.away_score) return m.home_score > m.away_score ? m.home_team_id : m.away_team_id;
  if (m.home_pens != null && m.away_pens != null && m.home_pens !== m.away_pens) return m.home_pens > m.away_pens ? m.home_team_id : m.away_team_id;
  return null;
}

const starterId = (s: { player_id: string } | string) => (typeof s === 'string' ? s : s?.player_id);

export function emptyStats(playerId: string, teamId: string | null = null): PlayerStats {
  return {
    player_id: playerId,
    team_id: teamId,
    matches: 0,
    starts: 0,
    goals: 0,
    assists: 0,
    own_goals: 0,
    penalties_scored: 0,
    yellow_cards: 0,
    red_cards: 0,
    wins: 0,
    clean_sheets: 0,
  };
}

/** Adds one event's contribution to the right players' stats. */
function applyEvent(e: StatsEvent, get: (playerId: string) => PlayerStats): void {
  const kind = eventKind(e);
  const pid = e.player_id;
  switch (kind) {
    case 'goal':
    case 'penalty_goal':
      if (pid) {
        get(pid).goals++;
        if (kind === 'penalty_goal') get(pid).penalties_scored++;
      }
      if (e.assist_player_id && e.assist_player_id !== pid) get(e.assist_player_id).assists++;
      break;
    case 'own_goal':
      if (pid) get(pid).own_goals++;
      break;
    case 'yellow_card':
      if (pid) get(pid).yellow_cards++;
      break;
    case 'second_yellow':
      // A second booking: the yellow counts, and it is a sending-off.
      if (pid) {
        get(pid).yellow_cards++;
        get(pid).red_cards++;
      }
      break;
    case 'red_card':
      if (pid) get(pid).red_cards++;
      break;
    default:
      break;
  }
}

/** Kinds that show a player was on the pitch in that match. */
const ON_PITCH_KINDS = new Set(['goal', 'penalty_goal', 'own_goal', 'yellow_card', 'second_yellow', 'red_card', 'penalty_miss', 'save', 'chance', 'woodwork', 'foul', 'offside', 'injury']);

export type AppearanceKind = 'start' | 'sub' | 'team';

export interface Appearance {
  how: AppearanceKind;
  /** The side they played for in that match (null when it cannot be told). */
  team_id: string | null;
}

/**
 * Who played each started match, per player id then match id: 'start' (lineup starter), 'sub'
 * (came on), or 'team' (no lineup for their team: in the squad of a team that played it; or an
 * on-pitch event of theirs in that match).
 */
export function appearances(input: StatsInput): Map<string, Map<string, Appearance>> {
  const teamOf = new Map(input.members.map(m => [m.player_id, m.team_id]));
  const squadOf = new Map<string, string[]>();
  for (const m of input.members) (squadOf.get(m.team_id) ?? squadOf.set(m.team_id, []).get(m.team_id)!).push(m.player_id);
  const lineupOf = new Map<string, StatsLineup>();
  for (const l of input.lineups ?? []) if (l && l.match_id && l.team_id) lineupOf.set(`${l.match_id}:${l.team_id}`, l);
  const eventsOf = new Map<string, StatsEvent[]>();
  for (const e of input.events) (eventsOf.get(e.match_id) ?? eventsOf.set(e.match_id, []).get(e.match_id)!).push(e);

  const out = new Map<string, Map<string, Appearance>>();
  const RANK: Record<AppearanceKind, number> = { team: 0, sub: 1, start: 2 };
  const mark = (pid: string, matchId: string, how: AppearanceKind, team: string | null) => {
    const per = out.get(pid) ?? out.set(pid, new Map()).get(pid)!;
    const prev = per.get(matchId);
    if (!prev) per.set(matchId, { how, team_id: team });
    else if (RANK[how] > RANK[prev.how]) per.set(matchId, { how, team_id: team ?? prev.team_id });
    else if (!prev.team_id && team) prev.team_id = team;
  };

  for (const m of input.matches) {
    if (!isStarted(m)) continue;
    const events = eventsOf.get(m.id) ?? [];
    const sides = [m.home_team_id, m.away_team_id].filter((t): t is string => !!t);
    for (const teamId of sides) {
      const lineup = lineupOf.get(`${m.id}:${teamId}`);
      if (lineup) {
        for (const s of lineup.starters ?? []) {
          const pid = starterId(s);
          if (pid) mark(pid, m.id, 'start', teamId);
        }
        for (const e of events) {
          if (eventKind(e) === 'substitution' && e.player_in_id && (e.team_id === teamId || teamOf.get(e.player_in_id) === teamId)) mark(e.player_in_id, m.id, 'sub', teamId);
        }
      } else {
        for (const pid of squadOf.get(teamId) ?? []) mark(pid, m.id, 'team', teamId);
      }
    }
    // Anyone with an on-pitch event played, whatever the lineup says (what happened on the day wins).
    const sideOf = (pid: string, e: StatsEvent): string | null => {
      const squad = teamOf.get(pid);
      if (squad && sides.includes(squad)) return squad;
      // An own goal is credited to the other side; any other event is the player's own side.
      if (eventKind(e) !== 'own_goal' && e.team_id && sides.includes(e.team_id)) return e.team_id;
      return null;
    };
    for (const e of events) {
      const kind = eventKind(e);
      if (e.player_id && ON_PITCH_KINDS.has(kind)) mark(e.player_id, m.id, 'team', sideOf(e.player_id, e));
      if (e.assist_player_id && (kind === 'goal' || kind === 'penalty_goal')) mark(e.assist_player_id, m.id, 'team', sideOf(e.assist_player_id, e));
    }
  }
  return out;
}

/** A lineup spot this deep (y, own goal = 1) is in goal: the editor puts the keeper at 0.92. */
export const KEEPER_MIN_Y = 0.85;

/**
 * Who kept goal for a team in a match: with a lineup, its deepest starter when in the goal area,
 * else its starter registered as GK; without one, the squad's only GK. Null when it cannot be told
 * (no keeper placed, no GK, or several GKs and no lineup): no clean sheet is credited then.
 */
export function keeperOf(lineup: StatsLineup | undefined, squad: readonly string[], positionOf: ReadonlyMap<string, string>): string | null {
  const isGk = (pid: string) => String(positionOf.get(pid) ?? '').toUpperCase() === 'GK';
  if (lineup) {
    const spots = (lineup.starters ?? []).map(s => (typeof s === 'string' ? { player_id: s, y: undefined } : s)).filter(s => !!s?.player_id);
    const deepest = spots
      .filter(s => typeof s.y === 'number' && s.y >= KEEPER_MIN_Y)
      .sort((a, b) => (b.y as number) - (a.y as number))[0];
    if (deepest) return deepest.player_id;
    const gks = spots.filter(s => isGk(s.player_id));
    return gks.length === 1 ? gks[0].player_id : null;
  }
  const gks = squad.filter(isGk);
  return gks.length === 1 ? gks[0] : null;
}

/** Each completed match's clean sheets: the keeper of every side that conceded nothing. */
export function cleanSheets(input: StatsInput): { match_id: string; team_id: string; keeper_id: string }[] {
  const positionOf = new Map((input.positions ?? []).map(p => [p.id, String(p.position ?? '')]));
  const squadOf = new Map<string, string[]>();
  for (const m of input.members) (squadOf.get(m.team_id) ?? squadOf.set(m.team_id, []).get(m.team_id)!).push(m.player_id);
  const lineupOf = new Map<string, StatsLineup>();
  for (const l of input.lineups ?? []) if (l && l.match_id && l.team_id) lineupOf.set(`${l.match_id}:${l.team_id}`, l);
  const out: { match_id: string; team_id: string; keeper_id: string }[] = [];
  for (const m of input.matches) {
    if (m.status !== 'completed' || !m.home_team_id || !m.away_team_id) continue;
    for (const [teamId, conceded] of [
      [m.home_team_id, m.away_score],
      [m.away_team_id, m.home_score],
    ] as const) {
      if (conceded !== 0) continue;
      const keeper = keeperOf(lineupOf.get(`${m.id}:${teamId}`), squadOf.get(teamId) ?? [], positionOf);
      if (keeper) out.push({ match_id: m.id, team_id: teamId, keeper_id: keeper });
    }
  }
  return out;
}

/** Stats for every player with a squad, an event, a lineup spot or listed in `playerIds`. */
export function computePlayerStats(input: StatsInput): PlayerStats[] {
  const teamOf = new Map(input.members.map(m => [m.player_id, m.team_id]));
  const byPlayer = new Map<string, PlayerStats>();
  const get = (pid: string) => byPlayer.get(pid) ?? byPlayer.set(pid, emptyStats(pid, teamOf.get(pid) ?? null)).get(pid)!;
  for (const pid of input.playerIds ?? []) get(pid);
  for (const m of input.members) get(m.player_id);

  const started = new Map(input.matches.filter(isStarted).map(m => [m.id, m]));
  for (const e of input.events) if (started.has(e.match_id)) applyEvent(e, get);

  for (const [pid, per] of appearances(input)) {
    const s = get(pid);
    for (const [matchId, app] of per) {
      s.matches++;
      if (app.how === 'start') s.starts++;
      const m = started.get(matchId);
      const winner = m ? matchWinner(m) : null;
      if (winner && app.team_id === winner) s.wins++;
    }
  }
  for (const c of cleanSheets(input)) get(c.keeper_id).clean_sheets++;
  return [...byPlayer.values()];
}

/* ------------------------------------------------------------------ leaderboards */

export type StatKey = 'goals' | 'assists' | 'yellow_cards' | 'red_cards' | 'matches' | 'own_goals' | 'penalties_scored' | 'clean_sheets';

export interface LeaderRow {
  rank: number;
  stats: PlayerStats;
  value: number;
}

/** Tie-breaks after the value: goals > assists > fewer matches (better rate) > id (stable). */
function tieBreak(key: StatKey) {
  return (a: PlayerStats, b: PlayerStats) => {
    if (key !== 'goals' && b.goals !== a.goals) return b.goals - a.goals;
    if (key !== 'assists' && b.assists !== a.assists) return b.assists - a.assists;
    if (a.matches !== b.matches) return a.matches - b.matches;
    return a.player_id < b.player_id ? -1 : a.player_id > b.player_id ? 1 : 0;
  };
}

/**
 * Players with value > 0, best first, with a shared ("1224") rank for equal values. Cards: one
 * red outweighs yellows only on the red table; the yellow table sorts by yellows.
 */
export function leaderboard(stats: readonly PlayerStats[], key: StatKey, limit = Infinity): LeaderRow[] {
  const brk = tieBreak(key);
  const rows = stats.filter(s => s[key] > 0).sort((a, b) => b[key] - a[key] || brk(a, b));
  const out: LeaderRow[] = [];
  rows.forEach((s, i) => {
    const rank = i > 0 && rows[i - 1][key] === s[key] ? out[i - 1].rank : i + 1;
    out.push({ rank, stats: s, value: s[key] });
  });
  return out.slice(0, limit);
}

/** A player's rank on a board (null when they are not on it). */
export function rankOf(stats: readonly PlayerStats[], key: StatKey, playerId: string): number | null {
  return leaderboard(stats, key).find(r => r.stats.player_id === playerId)?.rank ?? null;
}

/* ------------------------------------------------------------------ one player's matches */

export interface PlayerMatchLine {
  match_id: string;
  goals: number;
  penalties: number;
  assists: number;
  own_goals: number;
  yellow_cards: number;
  red_cards: number;
  /** Minutes of their goals (for "23', 51'"). */
  goal_minutes: number[];
}

/** What a player did in each match they have an event in, by match id. */
export function playerMatchLines(playerId: string, events: readonly StatsEvent[]): Map<string, PlayerMatchLine> {
  const out = new Map<string, PlayerMatchLine>();
  const line = (matchId: string) =>
    out.get(matchId) ??
    out.set(matchId, { match_id: matchId, goals: 0, penalties: 0, assists: 0, own_goals: 0, yellow_cards: 0, red_cards: 0, goal_minutes: [] }).get(matchId)!;
  for (const e of events) {
    const kind = eventKind(e);
    if (e.player_id === playerId) {
      if (kind === 'goal' || kind === 'penalty_goal') {
        const l = line(e.match_id);
        l.goals++;
        if (kind === 'penalty_goal') l.penalties++;
        if (typeof e.minute === 'number') l.goal_minutes.push(e.minute);
      } else if (kind === 'own_goal') line(e.match_id).own_goals++;
      else if (kind === 'yellow_card') line(e.match_id).yellow_cards++;
      else if (kind === 'second_yellow') {
        line(e.match_id).yellow_cards++;
        line(e.match_id).red_cards++;
      } else if (kind === 'red_card') line(e.match_id).red_cards++;
    }
    if (e.assist_player_id === playerId && e.player_id !== playerId && (kind === 'goal' || kind === 'penalty_goal')) line(e.match_id).assists++;
  }
  return out;
}

/** "2 goals · 1 assist · 1 yellow" (empty string when nothing). */
export function describeLine(l: PlayerMatchLine | undefined): string {
  if (!l) return '';
  const part = (n: number, one: string, many = `${one}s`) => (n ? `${n} ${n === 1 ? one : many}` : '');
  return [
    part(l.goals, 'goal'),
    part(l.assists, 'assist'),
    part(l.own_goals, 'own goal'),
    part(l.yellow_cards, 'yellow'),
    part(l.red_cards, 'red'),
  ]
    .filter(Boolean)
    .join(' · ');
}

/* ------------------------------------------------------------------ team fixtures */

const kickoff = (m: StatsMatch) => (m.scheduled_at ? Date.parse(m.scheduled_at) : NaN);

/**
 * The team's next match: a live one first, else the earliest scheduled (kick-off time, then match
 * number; unscheduled last). Null when none is left.
 */
export function nextMatchFor<M extends StatsMatch>(teamId: string | null, matches: readonly M[]): M | null {
  if (!teamId) return null;
  const mine = matches.filter(m => m.home_team_id === teamId || m.away_team_id === teamId);
  const live = mine.find(m => m.status === 'live' || m.status === 'half_time');
  if (live) return live;
  const upcoming = mine
    .filter(m => m.status === 'scheduled')
    .sort((a, b) => {
      const ta = kickoff(a);
      const tb = kickoff(b);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
      return (a.match_number ?? 0) - (b.match_number ?? 0);
    });
  return upcoming[0] ?? null;
}

/** The team's completed matches, newest first (kick-off, then match number). */
export function recentResultsFor<M extends StatsMatch>(teamId: string | null, matches: readonly M[], limit = 5): M[] {
  if (!teamId) return [];
  return matches
    .filter(m => m.status === 'completed' && (m.home_team_id === teamId || m.away_team_id === teamId))
    .sort((a, b) => {
      const ta = kickoff(a);
      const tb = kickoff(b);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
      return (b.match_number ?? 0) - (a.match_number ?? 0);
    })
    .slice(0, limit);
}

/** W / D / L for a team in a completed match. */
export function resultFor(teamId: string, m: StatsMatch): 'W' | 'D' | 'L' | null {
  if (m.status !== 'completed') return null;
  const w = matchWinner(m);
  if (!w) return 'D';
  return w === teamId ? 'W' : 'L';
}

/* ------------------------------------------------------------------ parsing helpers */

/** A lineup row from D1 / JSON (starters and bench may be JSON text). Null when unusable. */
export function parseLineupRow(row: Record<string, unknown>): StatsLineup | null {
  const matchId = typeof row.match_id === 'string' ? row.match_id : null;
  const teamId = typeof row.team_id === 'string' ? row.team_id : null;
  if (!matchId || !teamId) return null;
  const list = (v: unknown): unknown[] => {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') {
      try {
        const parsed = JSON.parse(v);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  };
  // Spots keep their depth (y): it tells who is in goal (keeperOf).
  const starters = list(row.starters)
    .map(s => {
      if (typeof s === 'string') return s;
      if (!s || typeof s !== 'object' || typeof (s as { player_id?: unknown }).player_id !== 'string') return null;
      const { player_id, y } = s as { player_id: string; y?: unknown };
      return typeof y === 'number' ? { player_id, y } : player_id;
    })
    .filter((s): s is string | { player_id: string; y: number } => !!s);
  const bench = list(row.bench).filter((s): s is string => typeof s === 'string');
  return { match_id: matchId, team_id: teamId, starters, bench };
}
