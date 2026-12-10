/**
 * Badminton stats for the player pages and the stats page (docs/design/BADMINTON.md section 3):
 * matches played, won and lost, games won and lost, points won and lost, per entry and per player.
 * From the matches (games won in home_score / away_score, the points in score_detail) and the
 * entries' squads (team_members). A bye (one side empty) is not a match played. Pure.
 */
import { parseScore, totalPoints, type BadmintonScore } from './badminton';

export interface BadmintonStatsMatch {
  id: string;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  winner_team_id?: string | null;
  home_score: number;
  away_score: number;
  category?: string | null;
  score_detail?: unknown;
}

export interface BadmintonLine {
  played: number;
  won: number;
  lost: number;
  games_won: number;
  games_lost: number;
  points_won: number;
  points_lost: number;
}

export interface BadmintonEntryStats extends BadmintonLine {
  team_id: string;
}

export interface BadmintonPlayerStats extends BadmintonLine {
  player_id: string;
  /** Category ids the player has an entry in (in the order the entries were found). */
  categories: string[];
}

export const ZERO_LINE: BadmintonLine = { played: 0, won: 0, lost: 0, games_won: 0, games_lost: 0, points_won: 0, points_lost: 0 };

/** The score of a match: the stored rally score, or none (a result typed in without points). */
export function scoreOf(m: Pick<BadmintonStatsMatch, 'score_detail'>): BadmintonScore | null {
  if (m.score_detail == null || m.score_detail === '') return null;
  return parseScore(m.score_detail);
}

/** Who won a finished match: winner_team_id, else more games. */
export function winnerOf(m: BadmintonStatsMatch): string | null {
  if (m.winner_team_id) return m.winner_team_id;
  if (m.status !== 'completed' || m.home_score === m.away_score) return null;
  return m.home_score > m.away_score ? m.home_team_id : m.away_team_id;
}

const isPlayed = (m: BadmintonStatsMatch) => m.status === 'completed' && !!m.home_team_id && !!m.away_team_id;

/** Per entry (team), every entry that played at least one match. */
export function badmintonEntryStats(matches: readonly BadmintonStatsMatch[]): Map<string, BadmintonEntryStats> {
  const out = new Map<string, BadmintonEntryStats>();
  const line = (id: string) => {
    let l = out.get(id);
    if (!l) out.set(id, (l = { team_id: id, ...ZERO_LINE }));
    return l;
  };
  for (const m of matches) {
    if (!isPlayed(m)) continue;
    const winner = winnerOf(m);
    const score = scoreOf(m);
    const pts = score ? totalPoints(score) : { home: 0, away: 0 };
    for (const side of ['home', 'away'] as const) {
      const id = (side === 'home' ? m.home_team_id : m.away_team_id)!;
      const l = line(id);
      const mineGames = side === 'home' ? m.home_score : m.away_score;
      const theirGames = side === 'home' ? m.away_score : m.home_score;
      l.played++;
      if (winner === id) l.won++;
      else if (winner) l.lost++;
      l.games_won += mineGames || 0;
      l.games_lost += theirGames || 0;
      l.points_won += side === 'home' ? pts.home : pts.away;
      l.points_lost += side === 'home' ? pts.away : pts.home;
    }
  }
  return out;
}

/**
 * Per player: the sum over the player's entries (a person in two categories is usually two player
 * rows, one per entry, but a player row in two entries adds up too). Every player of `members` is
 * in the answer, with zeros when they have not played.
 */
export function badmintonPlayerStats(input: {
  matches: readonly BadmintonStatsMatch[];
  members: readonly { player_id: string; team_id: string }[];
  teams?: readonly { id: string; category?: string | null }[];
}): Map<string, BadmintonPlayerStats> {
  const byEntry = badmintonEntryStats(input.matches);
  const categoryOf = new Map((input.teams ?? []).map(t => [t.id, t.category ?? null]));
  const out = new Map<string, BadmintonPlayerStats>();
  for (const { player_id, team_id } of input.members) {
    let p = out.get(player_id);
    if (!p) out.set(player_id, (p = { player_id, categories: [], ...ZERO_LINE }));
    const cat = categoryOf.get(team_id);
    if (cat && !p.categories.includes(cat)) p.categories.push(cat);
    const e = byEntry.get(team_id);
    if (!e) continue;
    p.played += e.played;
    p.won += e.won;
    p.lost += e.lost;
    p.games_won += e.games_won;
    p.games_lost += e.games_lost;
    p.points_won += e.points_won;
    p.points_lost += e.points_lost;
  }
  return out;
}

/** Leaderboard order: most wins, then the best points difference, then most points won. */
export const byWins = (a: BadmintonLine, b: BadmintonLine) =>
  b.won - a.won || b.points_won - b.points_lost - (a.points_won - a.points_lost) || b.points_won - a.points_won;
