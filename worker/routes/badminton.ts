/**
 * Badminton scoring, draw and progression (docs/design/BADMINTON.md). Only for tournaments with
 * sport 'badminton' (400 not_badminton otherwise). Every write notifies `matches`, which pushes the
 * live snapshot.
 *
 *   POST /api/matches/:id/badminton            {action: start|rally|undo|retire|reopen, side?, first_server?, seq?}
 *                                              -> {success, action, live: LiveMatch, progress?}
 *        The referees and admins of the tournament (requireMatchControl). Rules: planBadmintonAction
 *        (src/lib/sport/badmintonMatch.ts). Optimistic concurrency: the write applies only to the
 *        row it read (409 stale: retry), and `seq` (the rallies the client saw) refuses a second
 *        phone's tap of the same rally (409 stale_score). A finished match runs the progression
 *        (worker/sport/badmintonFlow.ts); `progress` says what it did.
 *   POST /api/tournaments/:id/badminton/draw   {category, order?: 'as_entered' | 'shuffle'} (admins)
 *        -> {success, category, matches: Match[]}: round 1 from the category's entries (teams.category,
 *        active, in entry order or shuffled); 409 already_drawn when it has matches.
 *   POST /api/tournaments/:id/badminton/advance {category} (admins) -> {success, progress}: runs the
 *        progression again (a safety net; idempotent).
 */
import type { Match } from '../../src/types/database.types';
import { categoryOf } from '../../src/lib/sport/badminton';
import { isBadmintonAction, planBadmintonAction, type BadmintonPlan, type PlannedEvent } from '../../src/lib/sport/badmintonMatch';
import { laterRoundExists, planDraw, roundOf, shuffled } from '../../src/lib/sport/badmintonProgress';
import { cryptoRng } from '../../src/lib/tournament/format/rng';
import { notify, requireTournamentRole, type Ctx } from '../context';
import { HttpError, badRequest, json, notFound, nowIso, readJson, str, unauthorized } from '../http';
import { requireMatchControl } from '../matchday/access';
import { findMatch, loadLiveMatches, type MatchRow } from '../matchday/load';
import { decodeRow } from '../schema';
import { flowKnockoutStmt, insertPlannedMatch, loadBadmintonContext, loadCategoryRows, progressCategory, unsetChampion, type ProgressResult } from '../sport/badmintonFlow';

type Row = Record<string, unknown>;

const notBadminton = () => new HttpError(400, 'This tournament is not a badminton tournament.', 'not_badminton');

const EVENT_COLS = ['id', 'match_id', 'team_id', 'event_type', 'period', 'minute', 'description', 'note', 'data', 'created_by', 'created_at'] as const;

/** INSERT of an event, only when the match carries `updatedAt` (this request's own write applied). */
function insertEvent(db: D1Database, matchId: string, e: PlannedEvent, by: string | null, now: string, updatedAt: string): D1PreparedStatement {
  const row = {
    id: crypto.randomUUID(),
    match_id: matchId,
    team_id: e.team_id,
    event_type: e.event_type,
    period: e.period,
    minute: e.minute,
    description: e.note,
    note: e.note,
    data: e.data ? JSON.stringify(e.data) : null,
    created_by: by,
    created_at: now,
  };
  return db
    .prepare(
      `INSERT INTO match_events (${EVENT_COLS.join(', ')}) SELECT ${EVENT_COLS.map(() => '?').join(', ')}
        WHERE EXISTS (SELECT 1 FROM matches WHERE id = ? AND updated_at = ?)`,
    )
    .bind(...EVENT_COLS.map(k => row[k]), matchId, updatedAt);
}

const GUARD = 'EXISTS (SELECT 1 FROM matches WHERE id = ?1 AND updated_at = ?2)';

/** The statements of a plan: the match row (guarded by the updated_at read), then events. */
function planStatements(db: D1Database, m: MatchRow, plan: BadmintonPlan, by: string | null, now: string): D1PreparedStatement[] {
  const entries = Object.entries(plan.set).filter(([, v]) => v !== undefined);
  const sets = entries.map(([k]) => `${k} = ?`);
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE matches SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ? AND updated_at = ?`)
      .bind(...entries.map(([, v]) => v as string | number | null), now, m.id, m.updated_at),
  ];
  for (const g of plan.deleteGames) {
    stmts.push(
      db
        .prepare(
          `DELETE FROM match_events WHERE match_id = ?1 AND event_type = 'custom' AND json_extract(data, '$.badminton') = 'game'
             AND json_extract(data, '$.game') = ?3 AND ${GUARD}`,
        )
        .bind(m.id, now, g),
    );
  }
  if (plan.deleteFullTime) stmts.push(db.prepare(`DELETE FROM match_events WHERE match_id = ?1 AND event_type = 'full_time' AND ${GUARD}`).bind(m.id, now));
  for (const e of plan.add) stmts.push(insertEvent(db, m.id, e, by, now, now));
  return stmts;
}

/** POST /api/matches/:id/badminton */
export async function action(c: Ctx, p: Record<string, string>): Promise<Response> {
  if (!c.session) throw unauthorized();
  const db = c.env.DB;
  const m = await findMatch(db, p.id);
  if (!m) throw notFound('Match not found');
  await requireMatchControl(c, m.tournament_id);
  const ctx = await loadBadmintonContext(db, m.tournament_id);
  if (ctx.sport !== 'badminton') throw notBadminton();
  const body = await readJson(c.request, 1024);
  const act = body.action;
  if (!isBadmintonAction(act)) throw badRequest('action must be one of start, rally, undo, retire, reopen');
  const side = body.side === 'home' || body.side === 'away' ? body.side : body.side == null ? null : undefined;
  if (side === undefined) throw badRequest('side must be home or away');
  const first = body.first_server === 'home' || body.first_server === 'away' ? body.first_server : null;
  const seq = typeof body.seq === 'number' && Number.isInteger(body.seq) && body.seq >= 0 ? body.seq : null;

  const reopening = m.status === 'completed' && (act === 'undo' || act === 'reopen');
  const nextRoundDrawn = reopening ? laterRoundExists(await loadCategoryRows(db, m.tournament_id), m.category, roundOf(m as { round?: number | null; code?: string | null })) : false;
  const now = nowIso();
  const r = planBadmintonAction(m, { action: act, side, first_server: first, seq }, { rules: categoryOf(ctx.settings, m.category)?.rules ?? null, now, nextRoundDrawn });
  if (!r.ok) {
    const live = r.error.code === 'stale_score' ? await oneLive(db, m) : null;
    throw new HttpError(r.error.status, r.error.message, r.error.code, live ? { live } : undefined);
  }
  const [upd] = await db.batch(planStatements(db, m, r.plan, c.session.actor.userId, now));
  if (!upd.meta.changes) throw new HttpError(409, 'The match changed in the meantime. Try again.', 'stale');

  let progress: ProgressResult | undefined;
  if (m.category && r.plan.finished) {
    try {
      progress = await progressCategory(db, m.tournament_id, m.category);
    } catch (e) {
      // The result stands; POST .../badminton/advance runs the progression again.
      console.error(JSON.stringify({ event: 'badminton_progress_failed', matchId: m.id, message: String(e) }));
    }
  }
  if (m.category && r.plan.reopened) await unsetChampion(db, m.tournament_id, m.category);
  notify(c, m.tournament_id, 'matches', `badminton_${act}`);
  return json({ success: true, action: act, live: await oneLive(db, m), ...(progress ? { progress } : {}) });
}

async function oneLive(db: D1Database, m: Pick<MatchRow, 'id' | 'tournament_id'>) {
  return (await loadLiveMatches(db, m.tournament_id, { matchId: m.id }))[0] ?? null;
}

/** The category of a body, known to the tournament's settings (400 otherwise). */
async function badmintonCategory(c: Ctx, tournamentId: string, body: Record<string, unknown>) {
  const ctx = await loadBadmintonContext(c.env.DB, tournamentId);
  if (ctx.sport !== 'badminton') throw notBadminton();
  const id = str(body, 'category', { required: true, max: 20 })!;
  const cat = categoryOf(ctx.settings, id);
  if (!cat) throw new HttpError(400, `Unknown category ${id}.`, 'unknown_category', { field: 'category' });
  return { ctx, cat };
}

/** POST /api/tournaments/:id/badminton/draw */
export async function draw(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request, 1024);
  const { ctx, cat } = await badmintonCategory(c, p.id, body);
  const order = body.order === undefined || body.order === null ? 'as_entered' : body.order;
  if (order !== 'as_entered' && order !== 'shuffle') throw badRequest('order must be as_entered or shuffle');
  const db = c.env.DB;
  const [entriesRes, rows] = await Promise.all([
    db.prepare(`SELECT id FROM teams WHERE tournament_id = ? AND category = ? AND status = 'active' ORDER BY created_at, rowid`).bind(p.id, cat.id).all<{ id: string }>(),
    loadCategoryRows(db, p.id),
  ]);
  const ids = entriesRes.results.map(r => r.id);
  const plan = planDraw(order === 'shuffle' ? shuffled(ids, cryptoRng) : ids, cat, ctx.settings, rows);
  if (!plan.ok) throw new HttpError(plan.status, plan.message, plan.code);
  const now = nowIso();
  await db.batch([...plan.matches.map(m => insertPlannedMatch(db, p.id, m, now)), flowKnockoutStmt(db, p.id, now)]);
  const { results } = await db.prepare('SELECT * FROM matches WHERE tournament_id = ? AND category = ? ORDER BY match_number, rowid').bind(p.id, cat.id).all<Row>();
  notify(c, p.id, 'matches', 'badminton_draw');
  return json({ success: true, category: cat.id, matches: results.map(r => decodeRow<Match>('matches', r)) }, 201);
}

/** POST /api/tournaments/:id/badminton/advance */
export async function advance(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request, 1024);
  const { cat } = await badmintonCategory(c, p.id, body);
  const progress = await progressCategory(c.env.DB, p.id, cat.id);
  notify(c, p.id, 'matches', 'badminton_advance');
  return json({ success: true, progress });
}
