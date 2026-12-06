/**
 * Referee module and live match engine (docs/design/MATCHDAY.md). Writes need the tournament's
 * owner, a co-admin, a platform admin or an active referee of the tournament (worker/matchday/access.ts);
 * every write notifies `matches`, which also pushes a live snapshot with `liveMatches`.
 *
 *   POST   /api/matches/:id/live                {action, home_pens?, away_pens?} start | pause | resume |
 *                                               half_time | second_half | extra_time | shootout | end | reopen
 *   GET    /api/matches/:id/live                one LiveMatch (any status), the tournament's visibility
 *   POST   /api/matches/:id/events              {kind, team_id?, player_id?, assist_player_id?, player_in_id?,
 *                                                minute?, period?, note?, data?} -> {event, live}
 *                                               (a legacy scorer body with `event_type` answers the stored row)
 *   PATCH  /api/matches/:id/events/:eventId     same fields -> {event, live}
 *   DELETE /api/matches/:id/events/:eventId     -> {success, live}
 *   GET    /api/tournaments/:id/live-matches    LiveMatch[]: live, at a break, or ended in the last 10 minutes
 *   GET    /api/tournaments/:id/referee         the console: {role, config, matches (all, LiveMatch), teams with squads}
 *   GET    /api/tournaments/:id/referees        admin: referees with link status
 *   POST   /api/tournaments/:id/referees        admin: {label} -> new referee and sign-in link
 *   POST   /api/tournaments/:id/referees/:userId/link   admin: one more sign-in link (older ones keep working)
 *   DELETE /api/tournaments/:id/referees/:userId        admin: revoke (links stop working, sessions end)
 *
 * Rules (pure, shared with the offline demo): src/lib/matchday/clock.ts (clock, actions),
 * src/lib/matchday/events.ts (events, score, own goals, shoot-out), src/lib/matchday/live.ts.
 * Scoring events update the score in the same batch; a scoring change on a finished match is
 * refused (409 match_completed: reopen it first). `end` finalises through finalizeMatch (the
 * same rules as POST /api/matches/:id/finalize: a level knockout match needs the shoot-out score,
 * from the body or the shoot-out kicks; winner and loser advance; the stage moves on).
 */
import type { Match } from '../../src/types/database.types';
import type { LiveMatch } from '../../src/lib/matchday/contract';
import { LIVE_ACTIONS, applyLiveAction, clockOf, eventMinute, type AutoEvent, type LiveAction } from '../../src/lib/matchday/clock';
import {
  SCORE_KINDS,
  creditedTeam,
  inputOf,
  inputPlayers,
  parseEventInput,
  scoreDelta,
  storedTeam,
  toRecord,
  type EventInput,
  type Sides,
  type StoredEvent,
} from '../../src/lib/matchday/events';
import { isKnockout, liveColumns, liveStateOf } from '../../src/lib/matchday/live';
import {
  INSERT_INVITES_SQL,
  NO_PASSWORD,
  inviteJson,
  inviteState,
  inviteUrl,
  makeInvite,
  placeholderEmail,
  type InviteRow,
} from '../auth/invite';
import { notify, requireTournamentRole, requireUser, type Ctx } from '../context';
import { HttpError, badRequest, conflict, json, notFound, nowIso, readJson, str, unauthorized } from '../http';
import { requireMatchControl, visibleOrReferee } from '../matchday/access';
import { findMatch, loadClockConfig, loadLiveMatches, type MatchRow } from '../matchday/load';
import { decodeRow } from '../schema';
import { finalizeMatch } from './matches';

type Row = Record<string, unknown>;

/** A match the session may run: 401 signed out, 404 unknown, 403 without the right. */
async function controlledMatch(c: Ctx, matchId: string): Promise<MatchRow> {
  if (!c.session) throw unauthorized();
  const m = await findMatch(c.env.DB, matchId);
  if (!m) throw notFound('Match not found');
  await requireMatchControl(c, m.tournament_id);
  return m;
}

const sidesOf = (m: MatchRow): Sides => ({ home_team_id: m.home_team_id, away_team_id: m.away_team_id });

async function oneLive(db: D1Database, m: Pick<MatchRow, 'id' | 'tournament_id'>): Promise<LiveMatch | null> {
  return (await loadLiveMatches(db, m.tournament_id, { matchId: m.id }))[0] ?? null;
}

/** 422 bad_reference unless every player id belongs to the tournament. */
async function assertPlayers(db: D1Database, tournamentId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { results } = await db
    .prepare('SELECT id FROM players WHERE tournament_id = ? AND id IN (SELECT value FROM json_each(?))')
    .bind(tournamentId, JSON.stringify(ids))
    .all<{ id: string }>();
  const found = new Set(results.map(r => r.id));
  const missing = ids.find(x => !found.has(x));
  if (missing) throw new HttpError(422, 'That player does not belong to this tournament.', 'bad_reference', { player_id: missing });
}

const fromInput = (e: { status: number; code: string; message: string; field?: string }) =>
  new HttpError(e.status, e.message, e.code, e.field ? { field: e.field } : undefined);

/** Score columns +delta (never below 0). */
const scoreStmt = (db: D1Database, matchId: string, d: { home: number; away: number }, now: string) =>
  db
    .prepare('UPDATE matches SET home_score = MAX(0, home_score + ?1), away_score = MAX(0, away_score + ?2), updated_at = ?3 WHERE id = ?4')
    .bind(d.home, d.away, now, matchId);

/** Shoot-out tally on the match from its shootout_kick events (json true = 1). */
const pensStmt = (db: D1Database, m: MatchRow, now: string) =>
  db
    .prepare(
      `UPDATE matches SET
         home_pens = (SELECT COUNT(*) FROM match_events WHERE match_id = ?1 AND event_type = 'shootout_kick' AND team_id = ?2 AND json_extract(data, '$.scored') = 1),
         away_pens = (SELECT COUNT(*) FROM match_events WHERE match_id = ?1 AND event_type = 'shootout_kick' AND team_id = ?3 AND json_extract(data, '$.scored') = 1),
         updated_at = ?4
       WHERE id = ?1`,
    )
    .bind(m.id, m.home_team_id, m.away_team_id, now);

interface EventRow {
  id: string;
  match_id: string;
  team_id: string | null;
  player_id: string | null;
  assist_player_id: string | null;
  player_in_id: string | null;
  event_type: string;
  period: number | null;
  minute: number;
  description: string | null;
  note: string | null;
  data: string | null;
  created_by: string | null;
  created_at: string;
}

/** The stored row of an event input (own goals: the player's team, see events.ts). */
function eventRow(m: MatchRow, v: EventInput, extra: { id: string; minute: number; created_by: string | null; created_at: string }): EventRow {
  return {
    id: extra.id,
    match_id: m.id,
    team_id: storedTeam(v.kind, v.team_id, sidesOf(m)),
    player_id: v.player_id,
    assist_player_id: v.assist_player_id,
    player_in_id: v.player_in_id,
    event_type: v.kind,
    period: v.period,
    minute: extra.minute,
    description: v.note,
    note: v.note,
    data: v.data ? JSON.stringify(v.data) : null,
    created_by: extra.created_by,
    created_at: extra.created_at,
  };
}

const EVENT_COLS = ['id', 'match_id', 'team_id', 'player_id', 'assist_player_id', 'player_in_id', 'event_type', 'period', 'minute', 'description', 'note', 'data', 'created_by', 'created_at'] as const;

/** INSERT of an event row; with `onlyIfUpdatedAt` the row is written only when the match carries that updated_at (the batch's own clock update applied). */
function insertEventStmt(db: D1Database, row: EventRow, onlyIfUpdatedAt?: string): D1PreparedStatement {
  const values = EVENT_COLS.map(k => row[k]);
  if (!onlyIfUpdatedAt) {
    return db.prepare(`INSERT INTO match_events (${EVENT_COLS.join(', ')}) VALUES (${EVENT_COLS.map(() => '?').join(', ')}) RETURNING *`).bind(...values);
  }
  return db
    .prepare(
      `INSERT INTO match_events (${EVENT_COLS.join(', ')}) SELECT ${EVENT_COLS.map(() => '?').join(', ')}
        WHERE EXISTS (SELECT 1 FROM matches WHERE id = ? AND updated_at = ?)`,
    )
    .bind(...values, row.match_id, onlyIfUpdatedAt);
}

function autoEventRow(m: MatchRow, e: AutoEvent, by: string | null, now: string): EventRow {
  return eventRow(
    m,
    { kind: e.kind, team_id: null, player_id: null, assist_player_id: null, player_in_id: null, minute: e.minute, period: e.period, note: null, data: null },
    { id: crypto.randomUUID(), minute: e.minute, created_by: by, created_at: now },
  );
}

// ---------------------------------------------------------------- live actions

/** POST /api/matches/:id/live {action, home_pens?, away_pens?} */
export async function live(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await controlledMatch(c, p.id);
  const body = await readJson(c.request, 1024);
  const action = str(body, 'action', { required: true, max: 20 }) as LiveAction;
  if (!(LIVE_ACTIONS as readonly string[]).includes(action)) throw badRequest(`action must be one of ${LIVE_ACTIONS.join(', ')}`);
  const db = c.env.DB;
  const cfg = await loadClockConfig(db, m.tournament_id);
  const now = nowIso();
  const knockout = isKnockout(m);
  const r = applyLiveAction(liveStateOf(m), action, { now, cfg, knockout, hasTeams: !!(m.home_team_id && m.away_team_id) });
  if (!r.ok) throw new HttpError(r.error.status, r.error.message, r.error.code);
  const by = c.session!.actor.userId;
  const cols = liveColumns(r.state);
  const minuteNow = r.event?.minute ?? eventMinute(clockOf(r.state, cfg), Date.parse(now), cfg).minute;

  if (action === 'end') return endMatch(c, m, body, r.state.elapsed_ms, r.event ? autoEventRow(m, r.event, by, now) : null, now);
  if (action === 'reopen') return reopenMatch(c, m, cols, now);

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE matches SET status = ?1, live_phase = ?2, clock_period = ?3, clock_running = ?4, clock_started_at = ?5,
                clock_elapsed_ms = ?6, clock_period_minutes = ?7, current_minute = ?8,
                live_at = CASE WHEN ?9 = 'start' THEN COALESCE(live_at, ?10) ELSE live_at END,
                started_at = CASE WHEN ?9 = 'start' THEN COALESCE(started_at, ?10) ELSE started_at END,
                updated_at = ?10
          WHERE id = ?11 AND updated_at = ?12`,
      )
      .bind(cols.status, cols.live_phase, cols.clock_period, cols.clock_running ? 1 : 0, cols.clock_started_at, cols.clock_elapsed_ms, cols.clock_period_minutes, minuteNow, action, now, m.id, m.updated_at),
  ];
  if (r.event) stmts.push(insertEventStmt(db, autoEventRow(m, r.event, by, now), now));
  const [upd] = await db.batch(stmts);
  if (!upd.meta.changes) throw new HttpError(409, 'The match changed in the meantime. Check the clock and try again.', 'stale');
  notify(c, m.tournament_id, 'matches', `live_${action}`);
  return json({ success: true, action, live: await oneLive(db, m) });
}

/** Full time: stop the clock, log it, finalise (penalties from the body or the shoot-out kicks). */
async function endMatch(c: Ctx, m: MatchRow, body: Record<string, unknown>, elapsed: number, ft: EventRow | null, now: string): Promise<Response> {
  const db = c.env.DB;
  const pens = (k: 'home_pens' | 'away_pens') => (typeof body[k] === 'number' ? body[k] : m[k] ?? null);
  const extra: D1PreparedStatement[] = [
    db
      .prepare('UPDATE matches SET live_phase = NULL, clock_running = 0, clock_started_at = NULL, clock_elapsed_ms = ?, updated_at = ? WHERE id = ?')
      .bind(Math.max(0, Math.round(elapsed)), now, m.id),
  ];
  if (ft) extra.push(insertEventStmt(db, ft));
  const res = await finalizeMatch(
    c,
    m as unknown as Match,
    { home_score: m.home_score, away_score: m.away_score, home_pens: pens('home_pens'), away_pens: pens('away_pens') },
    extra,
  );
  const result = (await res.json()) as Record<string, unknown>;
  return json({ ...result, action: 'end', live: await oneLive(db, m) }, res.status);
}

/**
 * Reopen a finished match (a mistaken full time): back to live, stopped at the end of its last
 * period. Its winner and loser leave the next matches (refused once one of those has started), a
 * tournament completed by this match goes back to its last stage, the full-time event goes. A
 * group / league match cannot be reopened once the knockout draw has started.
 */
async function reopenMatch(c: Ctx, m: MatchRow, cols: ReturnType<typeof liveColumns>, now: string): Promise<Response> {
  const db = c.env.DB;
  const knockout = isKnockout(m);
  const [flowRes, nextRes, koRes] = await db.batch([
    db.prepare('SELECT stage FROM tournament_flow WHERE tournament_id = ?').bind(m.tournament_id),
    db
      .prepare(`SELECT id, status FROM matches WHERE id IN (?1, ?2) AND tournament_id = ?3`)
      .bind(m.next_match_id ?? '', m.loser_next_match_id ?? '', m.tournament_id),
    db.prepare(`SELECT COUNT(*) AS n FROM matches WHERE tournament_id = ? AND (is_knockout = 1 OR stage <> 'group')`).bind(m.tournament_id),
  ]);
  const stage = ((flowRes.results as Row[])[0]?.stage as string | undefined) ?? null;
  if (knockout && (nextRes.results as { status: string }[]).some(x => x.status === 'live' || x.status === 'completed')) {
    throw conflict('The next match has already started, so this result can no longer change.');
  }
  const hasKnockout = Number((koRes.results as { n: number }[])[0]?.n ?? 0) > 0;
  let backStage: string | null = null;
  if (!knockout) {
    if (stage === 'knockout_draw' || stage === 'knockout' || (stage === 'completed' && hasKnockout)) {
      throw new HttpError(409, 'The knockout stage has started, so group results can no longer change.', 'stage_moved_on');
    }
    if (stage === 'completed') backStage = 'league';
  } else if (stage === 'completed' && (m.stage === 'final' || m.code === 'F')) {
    backStage = 'knockout';
  }
  const shootout = cols.clock_period === 5;
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE matches SET status = 'live', live_phase = ?1, clock_period = ?2, clock_running = 0, clock_started_at = NULL,
                winner_team_id = NULL, completed_at = NULL, home_pens = CASE WHEN ?3 THEN home_pens ELSE NULL END,
                away_pens = CASE WHEN ?3 THEN away_pens ELSE NULL END, updated_at = ?4
          WHERE id = ?5 AND updated_at = ?6`,
      )
      .bind(cols.live_phase, cols.clock_period, shootout ? 1 : 0, now, m.id, m.updated_at),
    db.prepare(`DELETE FROM match_events WHERE match_id = ? AND event_type = 'full_time'`).bind(m.id),
  ];
  const winner = m.winner_team_id ?? null;
  const loser = winner ? (winner === m.home_team_id ? m.away_team_id : m.home_team_id) : null;
  const slotCol = (slot: unknown) => (slot === 'home' ? 'home_team_id' : slot === 'away' ? 'away_team_id' : null);
  const undo = (id: string | null | undefined, slot: unknown, team: string | null) => {
    const col = slotCol(slot);
    if (!knockout || !id || !col || !team) return;
    stmts.push(
      db
        .prepare(`UPDATE matches SET ${col} = NULL, updated_at = ? WHERE id = ? AND tournament_id = ? AND ${col} = ? AND status NOT IN ('live', 'completed')`)
        .bind(now, id, m.tournament_id, team),
    );
  };
  undo(m.next_match_id, m.next_match_slot, winner);
  undo(m.loser_next_match_id, m.loser_next_match_slot, loser);
  if (backStage) stmts.push(db.prepare('UPDATE tournament_flow SET stage = ?, updated_at = ? WHERE tournament_id = ?').bind(backStage, now, m.tournament_id));
  const [upd] = await db.batch(stmts);
  if (!upd.meta.changes) throw new HttpError(409, 'The match changed in the meantime. Try again.', 'stale');
  notify(c, m.tournament_id, 'matches', 'live_reopen');
  return json({ success: true, action: 'reopen', stage: backStage ?? stage, live: await oneLive(db, m) });
}

// ---------------------------------------------------------------- events

async function fillFromClock(db: D1Database, m: MatchRow, v: EventInput, now: string): Promise<{ minute: number; period: EventInput['period']; data: EventInput['data'] }> {
  let { minute, period, data } = v;
  const state = liveStateOf(m);
  if (v.kind === 'shootout_kick') period = 5;
  if (minute === null || (period === null && m.status === 'live')) {
    const cfg = await loadClockConfig(db, m.tournament_id);
    if (m.status === 'live' && state.period) {
      const em = eventMinute(clockOf(state, cfg), Date.parse(now), cfg);
      if (minute === null) {
        minute = em.minute;
        if (em.stoppage) data = { ...(data ?? {}), stoppage: em.stoppage };
      }
      period ??= state.period;
    }
  }
  return { minute: minute ?? 0, period, data };
}

/** POST /api/matches/:id/events */
export async function addEvent(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await controlledMatch(c, p.id);
  const body = await readJson(c.request, 8 * 1024);
  const sides = sidesOf(m);
  // The admin scorer's body (event_type; own goal team = the player's team).
  const legacy = body.kind === undefined && body.event_type !== undefined;
  if (legacy && body.event_type === 'own_goal' && typeof body.team_id === 'string') body.team_id = creditedTeam('own_goal', body.team_id, sides);
  const parsed = parseEventInput(body, sides);
  if (!parsed.ok) throw fromInput(parsed.error);
  const v = parsed.value;
  if (SCORE_KINDS.has(v.kind) && m.status === 'completed') throw new HttpError(409, 'This match is over. Reopen it to change the score.', 'match_completed');
  const db = c.env.DB;
  await assertPlayers(db, m.tournament_id, inputPlayers(v));
  const now = nowIso();
  const filled = await fillFromClock(db, m, v, now);
  const value = { ...v, period: filled.period, data: filled.data };
  const row = eventRow(m, value, { id: crypto.randomUUID(), minute: filled.minute, created_by: c.session!.actor.userId, created_at: now });
  const stmts: D1PreparedStatement[] = [insertEventStmt(db, row)];
  const delta = scoreDelta(v.kind, v.team_id, sides);
  if (delta.home || delta.away) stmts.push(scoreStmt(db, m.id, delta, now));
  if (v.kind === 'shootout_kick') {
    stmts.push(pensStmt(db, m, now));
    if (m.status === 'live' && m.clock_period !== 5) {
      stmts.push(
        db
          .prepare(`UPDATE matches SET clock_period = 5, clock_running = 0, clock_started_at = NULL, live_phase = 'playing', clock_period_minutes = NULL, updated_at = ? WHERE id = ?`)
          .bind(now, m.id),
      );
    }
  } else if (m.status === 'live') {
    stmts.push(db.prepare('UPDATE matches SET current_minute = ?, updated_at = ? WHERE id = ?').bind(filled.minute, now, m.id));
  }
  const [inserted] = await db.batch(stmts);
  const stored = decodeRow<StoredEvent>('match_events', (inserted.results as Row[])[0]);
  notify(c, m.tournament_id, 'matches', 'event');
  if (legacy) return json(stored, 201);
  return json({ event: toRecord(stored, sides), live: await oneLive(db, m) }, 201);
}

async function findEvent(db: D1Database, m: MatchRow, eventId: string): Promise<StoredEvent> {
  const row = await db.prepare('SELECT * FROM match_events WHERE id = ? AND match_id = ?').bind(eventId, m.id).first<Row>();
  if (!row) throw notFound('Event not found');
  return decodeRow<StoredEvent>('match_events', row);
}

/** PATCH /api/matches/:id/events/:eventId (any field; the score follows a goal's change). */
export async function updateEvent(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await controlledMatch(c, p.id);
  const db = c.env.DB;
  const old = await findEvent(db, m, p.eventId);
  const body = await readJson(c.request, 8 * 1024);
  const sides = sidesOf(m);
  const before = toRecord(old, sides);
  const parsed = parseEventInput(body, sides, inputOf(before));
  if (!parsed.ok) throw fromInput(parsed.error);
  const v = parsed.value;
  const a = scoreDelta(before.kind, before.team_id, sides);
  const b = scoreDelta(v.kind, v.team_id, sides);
  const diff = { home: b.home - a.home, away: b.away - a.away };
  if ((diff.home || diff.away) && m.status === 'completed') throw new HttpError(409, 'This match is over. Reopen it to change the score.', 'match_completed');
  await assertPlayers(db, m.tournament_id, inputPlayers(v));
  const now = nowIso();
  const row = eventRow(m, v, { id: old.id, minute: v.minute ?? before.minute, created_by: old.created_by ?? null, created_at: old.created_at });
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE match_events SET team_id = ?, player_id = ?, assist_player_id = ?, player_in_id = ?, event_type = ?, period = ?, minute = ?,
                description = ?, note = ?, data = ?, updated_at = ? WHERE id = ? AND match_id = ? RETURNING *`,
      )
      .bind(row.team_id, row.player_id, row.assist_player_id, row.player_in_id, row.event_type, row.period, row.minute, row.description, row.note, row.data, now, old.id, m.id),
  ];
  if (diff.home || diff.away) stmts.push(scoreStmt(db, m.id, diff, now));
  if (before.kind === 'shootout_kick' || v.kind === 'shootout_kick') stmts.push(pensStmt(db, m, now));
  const [updated] = await db.batch(stmts);
  notify(c, m.tournament_id, 'matches', 'event_edit');
  const stored = decodeRow<StoredEvent>('match_events', (updated.results as Row[])[0]);
  return json({ event: toRecord(stored, sides), live: await oneLive(db, m) });
}

/** DELETE /api/matches/:id/events/:eventId (undo: a goal comes off the score). */
export async function deleteEvent(c: Ctx, p: Record<string, string>): Promise<Response> {
  const m = await controlledMatch(c, p.id);
  const db = c.env.DB;
  const old = await findEvent(db, m, p.eventId);
  const sides = sidesOf(m);
  const rec = toRecord(old, sides);
  const d = scoreDelta(rec.kind, rec.team_id, sides);
  if ((d.home || d.away) && m.status === 'completed') throw new HttpError(409, 'This match is over. Reopen it to change the score.', 'match_completed');
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM match_events WHERE id = ? AND match_id = ?').bind(old.id, m.id)];
  if (d.home || d.away) stmts.push(scoreStmt(db, m.id, { home: -d.home, away: -d.away }, now));
  if (rec.kind === 'shootout_kick') stmts.push(pensStmt(db, m, now));
  await db.batch(stmts);
  notify(c, m.tournament_id, 'matches', 'event_delete');
  return json({ success: true, live: await oneLive(db, m) });
}

// ---------------------------------------------------------------- reads

/** GET /api/tournaments/:id/live-matches */
export async function liveMatches(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleOrReferee(c, p.id);
  return json(await loadLiveMatches(c.env.DB, p.id));
}

/** GET /api/matches/:id/live */
export async function matchLive(c: Ctx, p: Record<string, string>): Promise<Response> {
  const row = await c.env.DB.prepare('SELECT tournament_id FROM matches WHERE id = ?').bind(p.id).first<{ tournament_id: string }>();
  if (!row) throw notFound('Match not found');
  await visibleOrReferee(c, row.tournament_id);
  const [one] = await loadLiveMatches(c.env.DB, row.tournament_id, { matchId: p.id });
  if (!one) throw notFound('Match not found');
  return json(one);
}

/** GET /api/tournaments/:id/referee: everything the referee console needs in one read. */
export async function board(c: Ctx, p: Record<string, string>): Promise<Response> {
  const role = await requireMatchControl(c, p.id);
  const db = c.env.DB;
  const [teamsRes, squadsRes] = await db.batch([
    db.prepare('SELECT id, name, slug, logo_url, primary_color, secondary_color FROM teams WHERE tournament_id = ? ORDER BY name').bind(p.id),
    db
      .prepare(
        `SELECT tm.team_id, tm.jersey_number, p.id, p.full_name, p.nickname, p.photo_url, p.position, p.player_number
           FROM team_members tm JOIN players p ON p.id = tm.player_id
          WHERE tm.tournament_id = ? ORDER BY p.full_name`,
      )
      .bind(p.id),
  ]);
  const squads = new Map<string, Row[]>();
  for (const r of squadsRes.results as Row[]) {
    const list = squads.get(r.team_id as string) ?? [];
    const { team_id: _, ...player } = r;
    list.push(player);
    squads.set(r.team_id as string, list);
  }
  const [matches, config] = await Promise.all([loadLiveMatches(db, p.id, { all: true }), loadClockConfig(db, p.id)]);
  return json({
    tournament_id: p.id,
    role,
    config,
    matches,
    teams: (teamsRes.results as Row[]).map(t => ({ ...t, players: squads.get(t.id as string) ?? [] })),
  });
}

// ---------------------------------------------------------------- referee links (admins)

/** Active referees per tournament. */
export const MAX_REFEREES = 20;
/** Active sign-in links one referee may hold (each "Copy link" makes one; older ones retire). */
export const MAX_REFEREE_LINKS = 5;

export interface RefereeLinkOut {
  user_id: string;
  label: string;
  url: string;
  expires_at: string;
}

async function managedReferee(c: Ctx, tournamentId: string, userId: string): Promise<{ user_id: string; label: string }> {
  requireTournamentRole(c, tournamentId, 'admin');
  const row = await c.env.DB.prepare('SELECT user_id, label FROM tournament_referees WHERE tournament_id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(tournamentId, userId)
    .first<{ user_id: string; label: string }>();
  if (!row) throw notFound('Referee not found');
  return row;
}

/** GET /api/tournaments/:id/referees */
export async function listReferees(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  requireTournamentRole(c, p.id, 'admin');
  const db = c.env.DB;
  const [refs, invites, sessions] = await db.batch([
    db.prepare('SELECT user_id, label, created_at FROM tournament_referees WHERE tournament_id = ? AND revoked_at IS NULL ORDER BY created_at').bind(p.id),
    db
      .prepare(
        `SELECT i.id, i.user_id, i.created_at, i.expires_at, i.revoked_at, i.last_used_at, i.use_count FROM invites i
           JOIN tournament_referees r ON r.user_id = i.user_id AND r.tournament_id = ?1 AND r.revoked_at IS NULL
          ORDER BY i.created_at DESC`,
      )
      .bind(p.id),
    db
      .prepare(
        `SELECT s.user_id, COUNT(*) AS n FROM sessions s JOIN tournament_referees r ON r.user_id = s.user_id AND r.tournament_id = ?1 AND r.revoked_at IS NULL
          WHERE s.expires_at > ?2 GROUP BY s.user_id`,
      )
      .bind(p.id, nowIso()),
  ]);
  const at = Date.now();
  const byUser = new Map<string, InviteRow[]>();
  for (const i of invites.results as unknown as InviteRow[]) byUser.set(i.user_id, [...(byUser.get(i.user_id) ?? []), i]);
  const sessionCount = new Map((sessions.results as { user_id: string; n: number }[]).map(r => [r.user_id, r.n]));
  return json(
    (refs.results as { user_id: string; label: string; created_at: string }[]).map(r => {
      const list = byUser.get(r.user_id) ?? [];
      const active = list.filter(i => inviteState(i, at) === 'active');
      const used = list.map(i => i.last_used_at).filter((x): x is string => !!x).sort();
      return {
        ...r,
        active_links: active.length,
        link_expires_at: active[0]?.expires_at ?? null,
        last_used_at: used[used.length - 1] ?? null,
        active_sessions: sessionCount.get(r.user_id) ?? 0,
      };
    }),
  );
}

/** POST /api/tournaments/:id/referees {label}: a referee account and its first sign-in link. */
export async function createReferee(c: Ctx, p: Record<string, string>): Promise<Response> {
  const actor = requireUser(c);
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request, 1024);
  const label = (str(body, 'label', { max: 60 }) ?? '').trim().replace(/\s+/g, ' ') || 'Referee';
  if (label.length > 60) throw badRequest('label is too long');
  const db = c.env.DB;
  const count = await db.prepare('SELECT COUNT(*) AS n FROM tournament_referees WHERE tournament_id = ? AND revoked_at IS NULL').bind(p.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_REFEREES) throw new HttpError(409, `A tournament can have ${MAX_REFEREES} referees. Revoke one first.`, 'limit_reached');
  const userId = crypto.randomUUID();
  const now = nowIso();
  const invite = await makeInvite(userId);
  await db.batch([
    db.prepare('INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(userId, placeholderEmail(userId), NO_PASSWORD, now, now),
    // Account kind 'captain' with no tournament: no captain or organiser rights anywhere (see access.ts).
    db
      .prepare(`INSERT INTO profiles (id, display_name, email, role, tournament_id, created_at, updated_at) VALUES (?, ?, NULL, 'captain', NULL, ?, ?)`)
      .bind(userId, label, now, now),
    db.prepare('INSERT INTO tournament_referees (tournament_id, user_id, label, created_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(p.id, userId, label, actor.userId, now),
    db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify([inviteJson(invite)])),
  ]);
  const out: RefereeLinkOut = { user_id: userId, label, url: inviteUrl(c.url.origin, invite.token), expires_at: invite.expiresAt };
  return json(out, 201);
}

/** POST /api/tournaments/:id/referees/:userId/link: one more link (nobody signed out; beyond MAX_REFEREE_LINKS the oldest retire). */
export async function refereeLink(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  const ref = await managedReferee(c, p.id, p.userId);
  const db = c.env.DB;
  const invite = await makeInvite(ref.user_id);
  await db.batch([
    db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify([inviteJson(invite)])),
    db
      .prepare(
        `UPDATE invites SET revoked_at = ?1
          WHERE user_id = ?2 AND revoked_at IS NULL
            AND id NOT IN (SELECT id FROM invites WHERE user_id = ?2 AND revoked_at IS NULL AND expires_at > ?1
                            ORDER BY created_at DESC, id DESC LIMIT ?3)`,
      )
      .bind(invite.createdAt, ref.user_id, MAX_REFEREE_LINKS),
  ]);
  const out: RefereeLinkOut = { user_id: ref.user_id, label: ref.label, url: inviteUrl(c.url.origin, invite.token), expires_at: invite.expiresAt };
  return json(out, 201);
}

/** DELETE /api/tournaments/:id/referees/:userId: revoked; links stop working and its sessions end. */
export async function revokeReferee(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  const ref = await managedReferee(c, p.id, p.userId);
  const db = c.env.DB;
  const now = nowIso();
  const [, links, sessions] = await db.batch([
    db.prepare('UPDATE tournament_referees SET revoked_at = ? WHERE tournament_id = ? AND user_id = ?').bind(now, p.id, ref.user_id),
    db.prepare('UPDATE invites SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, ref.user_id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(ref.user_id),
  ]);
  return json({ success: true, links_revoked: links.meta.changes, sessions_ended: sessions.meta.changes });
}
