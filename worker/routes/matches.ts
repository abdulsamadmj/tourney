/**
 * Fixtures and match scoring routes. Reads follow the tournament's visibility; writes need the
 * tournament's owner or a co-admin, and every referenced team, group, match or player must
 * belong to the same tournament (422 `bad_reference`). Writes notify `matches`.
 */
import type { Match, MatchEvent } from '../../src/types/database.types';
import { notify, requireTournamentRole, requireUser, visibleTournament, type Ctx } from '../context';
import { findSettings, listMatches } from '../db/queries';
import { HttpError, badRequest, conflict, id, int, json, notFound, nowIso, readJson, str } from '../http';
import { decideWinner, generateFixtures, scoreDelta, type Format } from '../matches/rules';
import { decodeRow, encodeWrite, MATCH_STATUS, FORMATS } from '../schema';

type Row = Record<string, unknown>;

/** A match of a tournament the caller manages: 401 when signed out, then 404, then 403. */
async function managedMatch(c: Ctx, matchId: string): Promise<Match> {
  requireUser(c);
  const row = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?').bind(matchId).first<Row>();
  if (!row) throw notFound('Match not found');
  const m = decodeRow<Match>('matches', row);
  requireTournamentRole(c, m.tournament_id, 'admin');
  return m;
}

type RefTable = 'teams' | 'tournament_groups' | 'matches' | 'players';

/** 422 `bad_reference` unless every given id is a row of `table` in `tournamentId`. */
async function assertSameTournament(db: D1Database, tournamentId: string, refs: [RefTable, unknown, string][]): Promise<void> {
  const wanted = refs.filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!wanted.length) return;
  const found = await db.batch<{ ok: number }>(
    wanted.map(([table, v]) =>
      db.prepare(`SELECT EXISTS(SELECT 1 FROM ${table} WHERE id = ? AND tournament_id = ?) AS ok`).bind(String(v), tournamentId),
    ),
  );
  wanted.forEach(([, , field], i) => {
    if (!found[i]?.results[0]?.ok) throw new HttpError(422, `${field} does not belong to this tournament.`, 'bad_reference', { field });
  });
}

/** GET /api/tournaments/:id/matches */
export async function matches(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listMatches(c.env.DB, { tournamentId: p.id }));
}

const MATCH_CREATE_FIELDS = [
  'group_id', 'home_team_id', 'away_team_id', 'stage', 'match_number', 'scheduled_at', 'status', 'venue',
  'is_knockout', 'next_match_id', 'next_match_slot',
] as const;

/** POST /api/matches */
export async function createMatch(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request);
  const tournamentId = id(body, 'tournament_id')!;
  requireTournamentRole(c, tournamentId, 'admin');
  const { values, errors } = encodeWrite('matches', body, MATCH_CREATE_FIELDS, ['home_team', 'away_team', 'winner_team', 'events']);
  if (errors.length) throw badRequest(errors.map(e => `${e.field} ${e.message}`).join('; '));
  if (values.home_team_id && values.home_team_id === values.away_team_id) throw badRequest('Home and away teams must be different.');
  const db = c.env.DB;
  await assertSameTournament(db, tournamentId, [
    ['teams', values.home_team_id, 'home_team_id'],
    ['teams', values.away_team_id, 'away_team_id'],
    ['tournament_groups', values.group_id, 'group_id'],
    ['matches', values.next_match_id, 'next_match_id'],
  ]);
  const now = nowIso();
  if (values.match_number === undefined) {
    const max = await db.prepare('SELECT COALESCE(MAX(match_number), 0) AS n FROM matches WHERE tournament_id = ?').bind(tournamentId).first<{ n: number }>();
    values.match_number = (max?.n ?? 0) + 1;
  }
  const cols = { venue: 'Turf 1', ...values, id: crypto.randomUUID(), tournament_id: tournamentId, created_at: now, updated_at: now };
  const keys = Object.keys(cols);
  const row = await db
    .prepare(`INSERT INTO matches (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`)
    .bind(...Object.values(cols))
    .first<Row>();
  notify(c, tournamentId, 'matches', 'match_created');
  return json(decodeRow<Match>('matches', row!), 201);
}

/**
 * POST /api/tournaments/:id/fixtures/generate {format, start, match_duration_minutes, break_minutes, venue}
 * Replaces the tournament's fixtures with a sequential single-turf schedule (as the demo
 * generator did). Refused once any match is live or finished, so results are never lost.
 */
export async function generate(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request);
  const format = str(body, 'format', { required: true, max: 30 }) as Format;
  if (!(FORMATS as readonly string[]).includes(format)) throw badRequest(`format must be one of ${FORMATS.join(', ')}`);
  const startRaw = str(body, 'start', { required: true, max: 40 })!;
  const start = new Date(startRaw);
  if (Number.isNaN(start.getTime())) throw badRequest('start must be a date-time');
  const duration = int(body, 'match_duration_minutes', { min: 1, max: 300 }) ?? 20;
  const breakMinutes = int(body, 'break_minutes', { min: 0, max: 300 }) ?? 10;
  const venue = str(body, 'venue', { max: 120 }) ?? 'Turf 1';

  const db = c.env.DB;
  if (!(await findSettings(db, p.id))) throw notFound('Tournament not found');
  const played = await db
    .prepare(`SELECT COUNT(*) AS n FROM matches WHERE tournament_id = ? AND status IN ('live', 'completed')`)
    .bind(p.id)
    .first<{ n: number }>();
  if ((played?.n ?? 0) > 0) throw conflict('Fixtures already have live or completed matches; regenerating would discard results.');
  const { results: teams } = await db.prepare('SELECT id FROM teams WHERE tournament_id = ? ORDER BY name').bind(p.id).all<{ id: string }>();
  if (teams.length < 2) throw badRequest('Need at least 2 teams to generate fixtures');

  const plan = generateFixtures(teams, format, start, duration, breakMinutes, venue, () => crypto.randomUUID());
  if (!plan.matches.length) throw badRequest(`The fixture generator does not support the ${format} format yet.`);

  const now = nowIso();
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM matches WHERE tournament_id = ?').bind(p.id)];
  const groupIds: Record<string, string> = {};
  if (plan.groups.length) {
    stmts.push(db.prepare('DELETE FROM group_teams WHERE group_id IN (SELECT id FROM tournament_groups WHERE tournament_id = ?)').bind(p.id));
    const existing = await db.prepare('SELECT id, name FROM tournament_groups WHERE tournament_id = ?').bind(p.id).all<{ id: string; name: string }>();
    plan.groups.forEach((g, i) => {
      const name = `Group ${g.key}`;
      const found = existing.results.find(r => r.name === name);
      groupIds[g.key] = found?.id ?? crypto.randomUUID();
      if (!found) {
        stmts.push(
          db.prepare('INSERT INTO tournament_groups (id, tournament_id, name, order_index) VALUES (?, ?, ?, ?)').bind(groupIds[g.key], p.id, name, i + 1),
        );
      }
      for (const teamId of g.teamIds) {
        stmts.push(db.prepare('INSERT INTO group_teams (id, group_id, team_id) VALUES (?, ?, ?)').bind(crypto.randomUUID(), groupIds[g.key], teamId));
      }
    });
  }
  for (const m of plan.matches) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO matches (id, tournament_id, group_id, home_team_id, away_team_id, stage, match_number, scheduled_at,
                                status, venue, is_knockout, next_match_id, next_match_slot, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          m.id, p.id, m.group_key ? groupIds[m.group_key] : null, m.home_team_id, m.away_team_id, m.stage, m.match_number,
          m.scheduled_at, m.venue, m.is_knockout ? 1 : 0, m.next_match_id, m.next_match_slot, now, now,
        ),
    );
  }
  await db.batch(stmts);
  notify(c, p.id, 'matches', 'fixtures_generated');
  return json(await listMatches(db, { tournamentId: p.id }), 201);
}

/** PATCH /api/matches/:id/status {status} (going live stamps started_at). */
export async function setStatus(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await managedMatch(c, p.id);
  const body = await readJson(c.request, 1024);
  const status = str(body, 'status', { required: true, max: 20 })!;
  if (!(MATCH_STATUS as readonly string[]).includes(status)) throw badRequest(`status must be one of ${MATCH_STATUS.join(', ')}`);
  const now = nowIso();
  await c.env.DB
    .prepare(`UPDATE matches SET status = ?, started_at = CASE WHEN ? = 'live' THEN COALESCE(started_at, ?) ELSE started_at END, updated_at = ? WHERE id = ?`)
    .bind(status, status, now, now, p.id)
    .run();
  notify(c, m.tournament_id, 'matches', 'status');
  return json({ success: true });
}

/** PATCH /api/matches/:id/score {home_score, away_score, current_minute?} */
export async function setScore(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await managedMatch(c, p.id);
  const body = await readJson(c.request, 1024);
  const home = int(body, 'home_score', { required: true, min: 0, max: 999 })!;
  const away = int(body, 'away_score', { required: true, min: 0, max: 999 })!;
  const minute = int(body, 'current_minute', { min: 0, max: 999 });
  await c.env.DB
    .prepare('UPDATE matches SET home_score = ?, away_score = ?, current_minute = COALESCE(?, current_minute), updated_at = ? WHERE id = ?')
    .bind(home, away, minute ?? null, nowIso(), p.id)
    .run();
  notify(c, m.tournament_id, 'matches', 'score');
  return json({ success: true });
}

/** POST /api/matches/:id/events: inserts the event and applies its score change atomically. */
export async function addEvent(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await managedMatch(c, p.id);
  const body = await readJson(c.request);
  const { values, errors } = encodeWrite(
    'match_events',
    { ...body, match_id: undefined },
    ['team_id', 'player_id', 'assist_player_id', 'event_type', 'minute', 'description'],
    ['player', 'assist_player', 'team'],
  );
  if (errors.length) throw badRequest(errors.map(e => `${e.field} ${e.message}`).join('; '));
  const teamId = values.team_id as string | undefined;
  if (!teamId || !values.event_type) throw badRequest('team_id and event_type are required');
  if (teamId !== m.home_team_id && teamId !== m.away_team_id) throw badRequest('team_id is not playing in this match');
  const db = c.env.DB;
  await assertSameTournament(db, m.tournament_id, [
    ['players', values.player_id, 'player_id'],
    ['players', values.assist_player_id, 'assist_player_id'],
  ]);
  const delta = scoreDelta(m, String(values.event_type), teamId);
  const now = nowIso();
  const cols = { minute: 0, ...values, id: crypto.randomUUID(), match_id: p.id, created_at: now };
  const keys = Object.keys(cols);
  const [inserted] = await db.batch([
    db.prepare(`INSERT INTO match_events (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`).bind(...Object.values(cols)),
    db
      .prepare('UPDATE matches SET home_score = home_score + ?, away_score = away_score + ?, updated_at = ? WHERE id = ?')
      .bind(delta.home, delta.away, now, p.id),
  ]);
  notify(c, m.tournament_id, 'matches', 'event');
  return json(decodeRow<MatchEvent>('match_events', (inserted.results as Row[])[0]), 201);
}

/** POST /api/matches/:id/finalize {home_score, away_score, winner_team_id?}: completes and advances knockouts. */
export async function finalize(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await managedMatch(c, p.id);
  const body = await readJson(c.request, 1024);
  const home = int(body, 'home_score', { required: true, min: 0, max: 999 })!;
  const away = int(body, 'away_score', { required: true, min: 0, max: 999 })!;
  const explicit = id(body, 'winner_team_id', false) ?? null;
  if (explicit && explicit !== m.home_team_id && explicit !== m.away_team_id) throw badRequest('winner_team_id is not playing in this match');
  const winner = decideWinner(m, home, away, explicit);
  const now = nowIso();
  const db = c.env.DB;
  const stmts = [
    db
      .prepare(
        `UPDATE matches SET home_score = ?, away_score = ?, winner_team_id = ?, status = 'completed',
                completed_at = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(home, away, winner, now, now, p.id),
  ];
  if (m.is_knockout && m.next_match_id && winner && (m.next_match_slot === 'home' || m.next_match_slot === 'away')) {
    const col = m.next_match_slot === 'home' ? 'home_team_id' : 'away_team_id';
    stmts.push(db.prepare(`UPDATE matches SET ${col} = ?, updated_at = ? WHERE id = ?`).bind(winner, now, m.next_match_id));
  }
  await db.batch(stmts);
  notify(c, m.tournament_id, 'matches', 'finalized');
  return json({ success: true, match_id: p.id, home_score: home, away_score: away, winner_team_id: winner });
}

