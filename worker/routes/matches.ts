/**
 * Fixtures and match scoring routes. Reads follow the tournament's visibility; writes need the
 * tournament's owner or a co-admin, and every referenced team, group, match or player must
 * belong to the same tournament (422 `bad_reference`). Writes notify `matches`.
 */
import type { Match, MatchEvent } from '../../src/types/database.types';
import type { FormatConfig, FormatType } from '../../src/lib/tournament/format/contract';
import { autoGroupPicks, startGroupDraw } from '../../src/lib/tournament/format/groupDraw';
import { autoKnockoutPicks, startKnockoutDraw } from '../../src/lib/tournament/format/knockoutDraw';
import { finalizeOutcome, knockoutQualifiers, stageAfterFinalize, type FlowChange, type NewMatch } from '../../src/lib/tournament/format/flow';
import { generateGroupFixtures, generateKnockoutMatches } from '../../src/lib/tournament/format/fixtures';
import { formatProblems, groupLetter } from '../../src/lib/tournament/format/resolve';
import { cryptoRng, shuffle } from '../../src/lib/tournament/format/rng';
import { notify, requireTournamentRole, requireUser, visibleTournament, type Ctx } from '../context';
import { findSettings, listMatches } from '../db/queries';
import { HttpError, badRequest, conflict, id, int, json, notFound, nowIso, readJson, str } from '../http';
import { scoreDelta, type Format } from '../matches/rules';
import { changesToStatements, loadFlowData, loadTournamentLive } from '../format/flow';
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

/** GET /api/tournaments/:id/matches (home_team / away_team with members[].player, for the scorer) */
export async function matches(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listMatches(c.env.DB, { tournamentId: p.id }));
}

/**
 * GET /api/tournaments/:id/flow -> TournamentLive data without `loading` (stage + draw_state,
 * effective format, groups in position order, engine standings, compact matches,
 * groupStageComplete). The live snapshot carries the same fields; this is the fallback for private
 * tournaments and the first load.
 */
export async function flow(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await loadTournamentLive(c.env.DB, p.id));
}

const MATCH_CREATE_FIELDS = [
  'group_id', 'home_team_id', 'away_team_id', 'stage', 'match_number', 'scheduled_at', 'status', 'venue',
  'is_knockout', 'next_match_id', 'next_match_slot',
  // 0013 (MatchFormatFields)
  'code', 'round', 'home_source', 'away_source', 'loser_next_match_id', 'loser_next_match_slot',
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
    ['matches', values.loser_next_match_id, 'loser_next_match_id'],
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

const LEGACY_FORMAT: Record<Format, FormatType> = { round_robin: 'league', group_knockout: 'groups_knockout', straight_knockout: 'knockout' };

/**
 * POST /api/tournaments/:id/fixtures/generate {format, start, match_duration_minutes, break_minutes, venue}
 * One-shot fixtures with the format engine (no live draw): the tournament's format (settings
 * extra_settings.format) with the legacy `format` choosing the type (round_robin -> league,
 * group_knockout -> groups_knockout, straight_knockout -> knockout), kick-offs from `start`,
 * `match_duration_minutes` + `break_minutes` per slot, `venue` as the (first) pitch name. Groups and
 * a straight knockout bracket are drawn instantly at random (fair); the flow moves to group_stage /
 * league / knockout like a finished live draw. Refused once any match is live or finished, so
 * results are never lost.
 */
export async function generate(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request);
  const legacy = str(body, 'format', { required: true, max: 30 }) as Format;
  if (!(FORMATS as readonly string[]).includes(legacy)) throw badRequest(`format must be one of ${FORMATS.join(', ')}`);
  const startRaw = str(body, 'start', { required: true, max: 40 })!;
  const start = new Date(startRaw);
  if (Number.isNaN(start.getTime())) throw badRequest('start must be a date-time');
  const duration = int(body, 'match_duration_minutes', { min: 1, max: 300 }) ?? 20;
  const breakMinutes = int(body, 'break_minutes', { min: 0, max: 300 }) ?? 10;
  const venue = str(body, 'venue', { max: 120 }) ?? 'Turf 1';

  const db = c.env.DB;
  if (!(await findSettings(db, p.id))) throw notFound('Tournament not found');
  const data = await loadFlowData(db, p.id);
  if (data.matches.some(m => m.status === 'live' || m.status === 'completed')) {
    throw conflict('Fixtures already have live or completed matches; regenerating would discard results.');
  }
  if (data.teams.length < 2) throw badRequest('Need at least 2 teams to generate fixtures');
  const names = data.format.schedule.pitchNames?.length ? [venue, ...data.format.schedule.pitchNames.slice(1)] : [venue];
  const format: FormatConfig = {
    ...data.format,
    type: LEGACY_FORMAT[legacy],
    schedule: { ...data.format.schedule, start: start.toISOString(), matchMinutes: duration, breakMinutes, pitchNames: names },
  };
  const problems = formatProblems(format, data.teams.length);
  if (problems.length) throw badRequest(problems.join(' '));

  const now = nowIso();
  const newId = () => crypto.randomUUID();
  const withIds = (planned: ReturnType<typeof generateGroupFixtures>): NewMatch[] => {
    const ids = new Map(planned.map(m => [m.code, newId()]));
    return planned.map(m => ({
      ...m,
      id: ids.get(m.code)!,
      next_match_id: m.next_code ? ids.get(m.next_code) ?? null : null,
      loser_next_match_id: m.loser_next_code ? ids.get(m.loser_next_code) ?? null : null,
    }));
  };
  const lots = shuffle(data.teams.map(t => t.id), cryptoRng);
  const changes: FlowChange[] = [{ type: 'delete_unplayed_matches', scope: 'all' }, { type: 'delete_groups' }];
  if (format.type === 'knockout') {
    const draw = autoKnockoutPicks(startKnockoutDraw(knockoutQualifiers({ ...data, format }), format, cryptoRng, { now }), cryptoRng, {
      startAt: Date.parse(now),
      stepMs: 0,
    }).state;
    changes.push({ type: 'insert_matches', matches: withIds(generateKnockoutMatches(draw, format, start)) }, { type: 'flow', stage: 'knockout', draw_state: draw, lots });
  } else {
    const count = format.type === 'league' ? 1 : format.groups;
    const groups = Array.from({ length: count }, (_, i) => ({ id: newId(), name: format.type === 'league' ? 'League' : `Group ${groupLetter(i)}`, order_index: i + 1 }));
    const { state, picks } = autoGroupPicks(startGroupDraw(data.teams, format, cryptoRng, { groups, now }), cryptoRng, { startAt: Date.parse(now), stepMs: 0 });
    const board = groups.map(g => ({ id: g.id, name: g.name, teams: picks.filter(x => x.group_id === g.id).map(x => ({ team_id: x.team_id, position: x.position })) }));
    changes.push(
      { type: 'insert_groups', groups },
      ...picks.map(x => ({ type: 'insert_group_team' as const, group_id: x.group_id, team_id: x.team_id, position: x.position, pot: x.pot })),
      { type: 'insert_matches', matches: withIds(generateGroupFixtures(board, format, start)) },
      { type: 'flow', stage: format.type === 'league' ? 'league' : 'group_stage', draw_state: state, lots },
    );
  }
  await db.batch(changesToStatements(db, p.id, changes, now));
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

/**
 * PATCH /api/matches/:id/schedule {scheduled_at?: ISO date-time | null, venue?: string | null}
 * (owner / co-admin): edit a kick-off time or pitch. At least one field.
 */
export async function setSchedule(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await managedMatch(c, p.id);
  const body = await readJson(c.request, 1024);
  const sets: string[] = [];
  const binds: (string | null)[] = [];
  if ('scheduled_at' in body) {
    const raw = body.scheduled_at;
    if (raw === null) binds.push(null);
    else {
      if (typeof raw !== 'string' || raw.length > 40 || Number.isNaN(Date.parse(raw))) throw badRequest('scheduled_at must be a date-time or null');
      binds.push(new Date(raw).toISOString());
    }
    sets.push('scheduled_at = ?');
  }
  if ('venue' in body) {
    const raw = body.venue;
    if (raw !== null && (typeof raw !== 'string' || raw.trim().length > 120)) throw badRequest('venue must be a name of up to 120 characters or null');
    binds.push(raw === null || !(raw as string).trim() ? null : (raw as string).trim());
    sets.push('venue = ?');
  }
  if (!sets.length) throw badRequest('Send scheduled_at and/or venue');
  await c.env.DB
    .prepare(`UPDATE matches SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`)
    .bind(...binds, nowIso(), p.id)
    .run();
  notify(c, m.tournament_id, 'matches', 'schedule');
  const [row] = await listMatches(c.env.DB, { matchId: p.id });
  return json(row);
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

/**
 * POST /api/matches/:id/finalize {home_score, away_score, home_pens?, away_pens?, winner_team_id?}
 * Completes the match. A level knockout match needs penalties (400 `penalties_required`; level
 * pens: 400 `penalties_level`), which decide the winner (src/lib/tournament/format/flow.ts
 * finalizeOutcome). The winner goes to next_match_id's slot, the loser to loser_next_match_id's slot
 * (third place). Finalising the final moves the flow to `completed`; the last league match too. The
 * last group match leaves the stage at group_stage (the admin then starts the knockout draw).
 * `winner_team_id` (legacy) only names the winner of a level group match (no flow effect).
 */
export async function finalize(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await managedMatch(c, p.id);
  const body = await readJson(c.request, 1024);
  const home = int(body, 'home_score', { required: true, min: 0, max: 999 })!;
  const away = int(body, 'away_score', { required: true, min: 0, max: 999 })!;
  const homePens = int(body, 'home_pens', { min: 0, max: 99 });
  const awayPens = int(body, 'away_pens', { min: 0, max: 99 });
  const explicit = id(body, 'winner_team_id', false) ?? null;
  if (explicit && explicit !== m.home_team_id && explicit !== m.away_team_id) throw badRequest('winner_team_id is not playing in this match');
  const outcome = finalizeOutcome(m, home, away, { home: homePens ?? null, away: awayPens ?? null });
  if (!outcome.ok) throw new HttpError(outcome.error.status, outcome.error.message, outcome.error.code);
  const knockout = m.is_knockout || m.stage !== 'group';
  const winner = outcome.winner ?? (!knockout && home === away ? explicit : null);
  const now = nowIso();
  const db = c.env.DB;
  const data = await loadFlowData(db, m.tournament_id);
  const nextStage = stageAfterFinalize(data.flow?.stage ?? null, m, data.matches);
  const stmts = [
    db
      .prepare(
        `UPDATE matches SET home_score = ?, away_score = ?, home_pens = ?, away_pens = ?, winner_team_id = ?, status = 'completed',
                completed_at = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(home, away, outcome.home_pens, outcome.away_pens, winner, now, now, p.id),
  ];
  const slotCol = (slot: unknown) => (slot === 'home' ? 'home_team_id' : slot === 'away' ? 'away_team_id' : null);
  const nextCol = slotCol(m.next_match_slot);
  if (knockout && m.next_match_id && winner && nextCol) {
    stmts.push(db.prepare(`UPDATE matches SET ${nextCol} = ?, updated_at = ? WHERE id = ? AND tournament_id = ?`).bind(winner, now, m.next_match_id, m.tournament_id));
  }
  const loserCol = slotCol(m.loser_next_match_slot);
  if (knockout && m.loser_next_match_id && outcome.loser && loserCol) {
    stmts.push(
      db.prepare(`UPDATE matches SET ${loserCol} = ?, updated_at = ? WHERE id = ? AND tournament_id = ?`).bind(outcome.loser, now, m.loser_next_match_id, m.tournament_id),
    );
  }
  if (nextStage) {
    stmts.push(db.prepare('UPDATE tournament_flow SET stage = ?, updated_at = ? WHERE tournament_id = ?').bind(nextStage, now, m.tournament_id));
  }
  await db.batch(stmts);
  notify(c, m.tournament_id, 'matches', 'finalized');
  return json({
    success: true,
    match_id: p.id,
    home_score: home,
    away_score: away,
    home_pens: outcome.home_pens,
    away_pens: outcome.away_pens,
    winner_team_id: winner,
    loser_team_id: knockout ? outcome.loser : null,
    stage: nextStage ?? data.flow?.stage ?? null,
  });
}
