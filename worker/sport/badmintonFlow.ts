/**
 * Badminton draw and progression on D1 (docs/design/BADMINTON.md, section 2). The planning is pure
 * (src/lib/sport/badmintonProgress.ts, luckyLoser.ts); this file reads the rows and writes the plan.
 *
 * - drawStatements: round 1 of a category (byes completed at once with the entry as winner) and the
 *   tournament_flow row at 'knockout'.
 * - progressCategory: after a result, the category's next round (every insert guarded by its code,
 *   so two courts finishing together never draw it twice) or its champion
 *   (extra_settings.badminton.champions[category]); every category with a champion completes the
 *   tournament (tournament_flow 'completed', celebrate_at now).
 * - unsetChampion: a reopened final takes the champion back (and the tournament out of 'completed').
 */
import { badmintonSettings, type BadmintonSettings } from '../../src/lib/sport/badminton';
import {
  championsOf,
  planProgress,
  recordedChampions,
  withChampion,
  type CategoryMatchRow,
  type PlannedMatch,
  type ProgressPlan,
} from '../../src/lib/sport/badmintonProgress';
import { decodeRow } from '../schema';

type Row = Record<string, unknown>;

/** The tournament's sport and badminton settings (raw extra_settings for a guarded write). */
export async function loadBadmintonContext(
  db: D1Database,
  tournamentId: string,
): Promise<{ sport: string | null; settings: BadmintonSettings; extraRaw: string | null }> {
  const [t, s] = await db.batch([
    db.prepare('SELECT sport FROM tournaments WHERE id = ?').bind(tournamentId),
    db.prepare('SELECT extra_settings FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
  ]);
  const sport = ((t.results as Row[])[0]?.sport as string | undefined) ?? null;
  const raw = (s.results as Row[])[0]?.extra_settings;
  const extraRaw = typeof raw === 'string' ? raw : raw == null ? null : JSON.stringify(raw);
  return { sport, settings: badmintonSettings(extraRaw), extraRaw };
}

const MATCH_COLS = 'id, category, round, code, match_number, home_team_id, away_team_id, winner_team_id, status, score_detail, scheduled_at';

/** Every match of the tournament with the columns the planner reads. */
export async function loadCategoryRows(db: D1Database, tournamentId: string): Promise<CategoryMatchRow[]> {
  const { results } = await db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE tournament_id = ? ORDER BY match_number, rowid`).bind(tournamentId).all<Row>();
  return results.map(r => decodeRow<CategoryMatchRow>('matches', r));
}

/** INSERT of a planned match, skipped when a match with its code already exists (a concurrent draw). */
export function insertPlannedMatch(db: D1Database, tournamentId: string, m: PlannedMatch, now: string): D1PreparedStatement {
  const cols = {
    id: crypto.randomUUID(),
    tournament_id: tournamentId,
    home_team_id: m.home_team_id,
    away_team_id: m.away_team_id,
    stage: m.stage,
    match_number: m.match_number,
    scheduled_at: m.scheduled_at,
    status: m.status,
    venue: m.venue,
    home_score: 0,
    away_score: 0,
    winner_team_id: m.winner_team_id,
    is_knockout: 1,
    code: m.code,
    round: m.round,
    category: m.category,
    completed_at: m.status === 'completed' ? now : null,
    created_at: now,
    updated_at: now,
  };
  const keys = Object.keys(cols);
  return db
    .prepare(
      `INSERT INTO matches (${keys.join(', ')}) SELECT ${keys.map(() => '?').join(', ')}
        WHERE NOT EXISTS (SELECT 1 FROM matches WHERE tournament_id = ? AND code = ?)`,
    )
    .bind(...Object.values(cols), tournamentId, m.code);
}

/** tournament_flow at 'knockout' (created when missing; a completed tournament with a new draw plays on). */
export const flowKnockoutStmt = (db: D1Database, tournamentId: string, now: string) =>
  db
    .prepare(
      `INSERT INTO tournament_flow (tournament_id, stage, updated_at) VALUES (?1, 'knockout', ?2)
       ON CONFLICT (tournament_id) DO UPDATE SET stage = 'knockout', updated_at = excluded.updated_at, celebrate_at = NULL
        WHERE tournament_flow.stage <> 'knockout'`,
    )
    .bind(tournamentId, now);

/** Writes extra_settings with a champion set / removed; guarded against a concurrent settings write (retried). */
async function writeChampion(db: D1Database, tournamentId: string, category: string, teamId: string | null, now: string): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await db.prepare('SELECT extra_settings FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId).first<{ extra_settings: string | null }>();
    if (!row) return;
    const before = row.extra_settings;
    const current = recordedChampions(before)[category] ?? null;
    if (current === teamId) return;
    const next = JSON.stringify(withChampion(before, category, teamId));
    const res = await db
      .prepare('UPDATE tournament_settings SET extra_settings = ?, updated_at = ? WHERE tournament_id = ? AND extra_settings IS ?')
      .bind(next, now, tournamentId, before)
      .run();
    if (res.meta.changes) return;
  }
  console.error(JSON.stringify({ event: 'badminton_champion_write_failed', tournamentId, category }));
}

export interface ProgressResult {
  category: string;
  /** The round drawn (its match ids), when one was. */
  next_round?: { round: number; codes: string[]; lucky: string[] };
  /** The category's champion, when this result decided it. */
  champion?: string;
  /** Every category has its champion: the tournament is completed. */
  completed?: boolean;
}

/**
 * After a result in `category`: draw its next round or record its champion (and complete the
 * tournament when every category has one). Safe to run twice (code-guarded inserts, idempotent
 * champion write).
 */
export async function progressCategory(db: D1Database, tournamentId: string, category: string): Promise<ProgressResult> {
  const now = new Date().toISOString();
  const [{ settings }, rows] = await Promise.all([loadBadmintonContext(db, tournamentId), loadCategoryRows(db, tournamentId)]);
  const plan: ProgressPlan = planProgress(rows, settings, category);
  const out: ProgressResult = { category };
  if (plan.kind === 'next') {
    await db.batch([...plan.matches.map(m => insertPlannedMatch(db, tournamentId, m, now)), flowKnockoutStmt(db, tournamentId, now)]);
    out.next_round = { round: plan.round, codes: plan.matches.map(m => m.code), lucky: plan.lucky };
  } else if (plan.kind === 'champion') {
    await writeChampion(db, tournamentId, category, plan.team_id, now);
    out.champion = plan.team_id;
    const { complete } = championsOf(rows, settings);
    if (complete) {
      await db
        .prepare(
          `INSERT INTO tournament_flow (tournament_id, stage, updated_at, celebrate_at) VALUES (?1, 'completed', ?2, ?2)
           ON CONFLICT (tournament_id) DO UPDATE SET stage = 'completed', updated_at = excluded.updated_at, celebrate_at = excluded.celebrate_at
            WHERE tournament_flow.stage <> 'completed'`,
        )
        .bind(tournamentId, now)
        .run();
      out.completed = true;
    }
  }
  return out;
}

/** A reopened match of `category`: its recorded champion goes and a completed tournament plays on. */
export async function unsetChampion(db: D1Database, tournamentId: string, category: string): Promise<void> {
  const now = new Date().toISOString();
  await writeChampion(db, tournamentId, category, null, now);
  await db.prepare(`UPDATE tournament_flow SET stage = 'knockout', updated_at = ? WHERE tournament_id = ? AND stage = 'completed'`).bind(now, tournamentId).run();
}
