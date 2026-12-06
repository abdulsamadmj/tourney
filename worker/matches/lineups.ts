/**
 * D1 reads and writes of captain lineups (migrations/0015_lineups.sql). Rules live in
 * src/lib/matchday/lineup.ts; routes in worker/routes/lineups.ts. Other match-day code (the live
 * snapshot) can read lineups with loadLineups().
 */
import type { Lineup, LineupInput, LineupPlayer, MatchLineups } from '../../src/lib/matchday/contract';
import { isLineupLocked, lineupForSquad } from '../../src/lib/matchday/lineup';
import { decodeRow } from '../schema';

type Row = Record<string, unknown>;

export interface LineupMatch {
  id: string;
  tournament_id: string;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
}

function toLineup(row: Row): Lineup {
  const r = decodeRow<Record<string, unknown>>('match_lineups', row);
  return {
    match_id: String(r.match_id),
    team_id: String(r.team_id),
    starters: Array.isArray(r.starters) ? (r.starters as Lineup['starters']) : [],
    bench: Array.isArray(r.bench) ? (r.bench as string[]) : [],
    captain_player_id: (r.captain_player_id as string | null) ?? null,
    shape: (r.shape as string | null) ?? null,
    updated_at: String(r.updated_at),
    updated_by: (r.updated_by as string | null) ?? null,
  };
}

/** Squad players of the given teams (no phone, no rating), keyed by player id. */
export async function loadSquads(db: D1Database, teamIds: readonly (string | null)[]): Promise<Record<string, LineupPlayer>> {
  const ids = [...new Set(teamIds.filter((t): t is string => !!t))];
  if (!ids.length) return {};
  const { results } = await db
    .prepare(
      `SELECT tm.team_id, tm.jersey_number, p.id, p.full_name, p.nickname, p.photo_url, p.position, p.player_number
         FROM team_members tm JOIN players p ON p.id = tm.player_id
        WHERE tm.team_id IN (${ids.map(() => '?').join(', ')})
        ORDER BY p.full_name`,
    )
    .bind(...ids)
    .all<Row>();
  const out: Record<string, LineupPlayer> = {};
  for (const r of results) {
    out[String(r.id)] = {
      id: String(r.id),
      team_id: String(r.team_id),
      name: String(r.full_name ?? ''),
      nickname: (r.nickname as string | null) ?? null,
      photo_url: (r.photo_url as string | null) ?? null,
      position: (r.position as string | null) ?? null,
      jersey_number: (r.jersey_number as number | null) ?? (r.player_number as number | null) ?? null,
    };
  }
  return out;
}

/** Player ids of one team's squad. */
export async function squadIds(db: D1Database, teamId: string): Promise<string[]> {
  const { results } = await db.prepare('SELECT player_id FROM team_members WHERE team_id = ?').bind(teamId).all<{ player_id: string }>();
  return results.map(r => r.player_id);
}

/** Stored lineups of some matches (raw: players who left a squad are still listed). */
export async function loadLineups(db: D1Database, matchIds: readonly string[]): Promise<Lineup[]> {
  if (!matchIds.length) return [];
  const { results } = await db
    .prepare(`SELECT * FROM match_lineups WHERE match_id IN (${matchIds.map(() => '?').join(', ')})`)
    .bind(...matchIds)
    .all<Row>();
  return results.map(toLineup);
}

/** Both teams' lineups of a match with the squads (GET /api/matches/:id/lineups). */
export async function matchLineups(db: D1Database, m: LineupMatch, playersOnField: number): Promise<MatchLineups> {
  const [players, lineups] = await Promise.all([loadSquads(db, [m.home_team_id, m.away_team_id]), loadLineups(db, [m.id])]);
  const side = (teamId: string | null): Lineup | null => {
    const l = teamId ? lineups.find(x => x.team_id === teamId) : undefined;
    if (!l) return null;
    return lineupForSquad(l, Object.values(players).filter(p => p.team_id === teamId).map(p => p.id));
  };
  return {
    match_id: m.id,
    status: m.status,
    locked: isLineupLocked(m.status),
    players_on_field: playersOnField,
    home_team_id: m.home_team_id,
    away_team_id: m.away_team_id,
    home: side(m.home_team_id),
    away: side(m.away_team_id),
    players,
  };
}

/** Insert or replace one team's lineup for a match. */
export async function saveLineup(db: D1Database, matchId: string, teamId: string, input: LineupInput, by: string | null, now: string): Promise<Lineup> {
  const row = await db
    .prepare(
      `INSERT INTO match_lineups (match_id, team_id, starters, bench, captain_player_id, shape, updated_at, updated_by)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (match_id, team_id) DO UPDATE SET
         starters = excluded.starters, bench = excluded.bench, captain_player_id = excluded.captain_player_id,
         shape = excluded.shape, updated_at = excluded.updated_at, updated_by = excluded.updated_by
       RETURNING *`,
    )
    .bind(matchId, teamId, JSON.stringify(input.starters), JSON.stringify(input.bench), input.captain_player_id, input.shape, now, by)
    .first<Row>();
  return toLineup(row!);
}
