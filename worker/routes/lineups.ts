/**
 * Captain lineups (docs/design/MATCHDAY.md, migrations/0015_lineups.sql).
 *
 *   GET /api/matches/:id/lineups           both teams' lineups + both squads (MatchLineups); the
 *                                          tournament's visibility, nothing private (no phones)
 *   PUT /api/matches/:id/lineups/:teamId   LineupInput -> the saved Lineup. That team's captain or a
 *                                          tournament admin. Rules: src/lib/matchday/lineup.ts
 *                                          (squad players only, no duplicates, at most
 *                                          players_on_field starters, x/y clamped 0..1). No position
 *                                          rules. Allowed while the match is live (substitutions);
 *                                          locked for captains once it is completed or cancelled
 *                                          (409 lineup_locked), admins can still fix it.
 *
 * Writes notify `matches` so match pages and live screens refresh.
 * Errors: 401 signed out; 404 match (or the team is not playing in it); 403 another team's captain,
 * an organiser of another tournament; 403 tournament_disabled.
 */
import { blockedByDisable, notify, requireUser, roleAtLeast, tournamentRole, visibleTournament, type Ctx } from '../context';
import { findSettings } from '../db/queries';
import { HttpError, forbidden, json, notFound, nowIso, readJson } from '../http';
import { checkLineupInput, isLineupLocked } from '../../src/lib/matchday/lineup';
import { matchLineups, saveLineup, squadIds, type LineupMatch } from '../matches/lineups';

const DEFAULT_ON_FIELD = 7;

async function findMatch(db: D1Database, matchId: string): Promise<LineupMatch> {
  const m = await db
    .prepare('SELECT id, tournament_id, status, home_team_id, away_team_id FROM matches WHERE id = ?')
    .bind(matchId)
    .first<LineupMatch>();
  if (!m) throw notFound('Match not found');
  return m;
}

async function playersOnField(db: D1Database, tournamentId: string): Promise<number> {
  return (await findSettings(db, tournamentId))?.players_on_field ?? DEFAULT_ON_FIELD;
}

/** GET /api/matches/:id/lineups */
export async function get(c: Ctx, p: Record<string, string>): Promise<Response> {
  const db = c.env.DB;
  const m = await findMatch(db, p.id);
  await visibleTournament(c, m.tournament_id);
  return json(await matchLineups(db, m, await playersOnField(db, m.tournament_id)));
}

/** PUT /api/matches/:id/lineups/:teamId */
export async function put(c: Ctx, p: Record<string, string>): Promise<Response> {
  const actor = requireUser(c);
  const db = c.env.DB;
  const m = await findMatch(db, p.id);
  if (blockedByDisable(actor, m.tournament_id)) throw new HttpError(403, 'This tournament has been disabled by the platform.', 'tournament_disabled');
  const role = tournamentRole(c, m.tournament_id);
  const admin = roleAtLeast(role, 'admin');
  if (!admin && role !== 'captain') throw forbidden('You do not manage this tournament.');
  if (p.teamId !== m.home_team_id && p.teamId !== m.away_team_id) throw notFound('That team is not playing in this match.');
  if (!admin) {
    const team = await db.prepare('SELECT captain_user_id FROM teams WHERE id = ? AND tournament_id = ?').bind(p.teamId, m.tournament_id).first<{ captain_user_id: string | null }>();
    if (!team || team.captain_user_id !== actor.userId) throw forbidden('You can only set your own team’s lineup.');
    if (isLineupLocked(m.status)) throw new HttpError(409, 'This match is over: its lineups are locked.', 'lineup_locked');
  }

  const body = await readJson(c.request, 16 * 1024);
  const [squad, onField] = await Promise.all([squadIds(db, p.teamId), playersOnField(db, m.tournament_id)]);
  const checked = checkLineupInput(body, { squad, maxStarters: onField });
  if (!checked.ok) throw new HttpError(checked.error.status, checked.error.message, checked.error.code, checked.error.field ? { field: checked.error.field } : undefined);

  const saved = await saveLineup(db, m.id, p.teamId, checked.value, actor.userId, nowIso());
  notify(c, m.tournament_id, 'matches', 'lineup');
  return json(saved);
}
