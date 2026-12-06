/**
 * D1 reads for the referee engine: the clock settings of a tournament, a match row, and LiveMatch
 * lists (src/lib/matchday/live.ts) for the live snapshot and the API.
 */
import type { LiveMatch } from '../../src/lib/matchday/contract';
import { clockConfig, type ClockConfig } from '../../src/lib/matchday/clock';
import type { StoredEvent } from '../../src/lib/matchday/events';
import { buildLiveMatch, isListedLive, RECENT_END_MS, sortLiveMatches, type LiveMatchSource } from '../../src/lib/matchday/live';
import { formatFromSettings } from '../format/flow';
import { decodeRow } from '../schema';

type Row = Record<string, unknown>;

/** A decoded matches row with the columns the engine uses. */
export type MatchRow = LiveMatchSource & {
  tournament_id: string;
  stage: string;
  is_knockout: boolean;
  next_match_id: string | null;
  next_match_slot: 'home' | 'away' | null;
  loser_next_match_id?: string | null;
  loser_next_match_slot?: 'home' | 'away' | null;
  started_at: string | null;
  code?: string | null;
  updated_at: string;
};

export const clockConfigFromSettings = (settings: Row | null | undefined): ClockConfig => {
  const { format } = formatFromSettings(settings);
  return clockConfig({
    matchMinutes: format.schedule?.matchMinutes,
    halfMinutes: settings?.half_duration_minutes as number | undefined,
    settingsMatchMinutes: settings?.match_duration_minutes as number | undefined,
  });
};

/** Period lengths of a tournament (format match length, else the settings). */
export async function loadClockConfig(db: D1Database, tournamentId: string): Promise<ClockConfig> {
  const s = await db
    .prepare('SELECT extra_settings, points_win, points_draw, points_loss, half_duration_minutes, match_duration_minutes FROM tournament_settings WHERE tournament_id = ?')
    .bind(tournamentId)
    .first<Row>();
  return clockConfigFromSettings(s);
}

export async function findMatch(db: D1Database, matchId: string): Promise<MatchRow | null> {
  const row = await db.prepare('SELECT * FROM matches WHERE id = ?').bind(matchId).first<Row>();
  return row ? decodeRow<MatchRow>('matches', row) : null;
}

const SETTINGS_SQL =
  'SELECT extra_settings, points_win, points_draw, points_loss, half_duration_minutes, match_duration_minutes FROM tournament_settings WHERE tournament_id = ?1';

/**
 * LiveMatch list of a tournament. Default: matches live or at a break, and those finished in the
 * last RECENT_END_MS (latest list order: live, breaks, just finished). `all`: every match in match
 * order (the referee console). `matchId`: that match only.
 */
export async function loadLiveMatches(
  db: D1Database,
  tournamentId: string,
  opts: { all?: boolean; matchId?: string; now?: number } = {},
): Promise<LiveMatch[]> {
  const now = opts.now ?? Date.now();
  const since = new Date(now - RECENT_END_MS).toISOString();
  const where = opts.matchId
    ? 'm.tournament_id = ?1 AND m.id = ?2'
    : opts.all
      ? 'm.tournament_id = ?1'
      : `m.tournament_id = ?1 AND (m.status = 'live' OR (m.status = 'completed' AND m.completed_at >= ?2 AND (m.live_at IS NOT NULL OR m.started_at IS NOT NULL)))`;
  const binds = opts.all && !opts.matchId ? [tournamentId] : [tournamentId, opts.matchId ?? since];
  const [settingsRes, matchesRes, eventsRes] = await db.batch([
    db.prepare(SETTINGS_SQL).bind(tournamentId),
    db.prepare(`SELECT m.* FROM matches m WHERE ${where} ORDER BY m.match_number, m.rowid`).bind(...binds),
    db
      .prepare(
        `SELECT e.* FROM match_events e JOIN matches m ON m.id = e.match_id WHERE ${where}
          ORDER BY e.period, e.minute, e.created_at, e.rowid`,
      )
      .bind(...binds),
  ]);
  const cfg = clockConfigFromSettings((settingsRes.results as Row[])[0]);
  const matches = (matchesRes.results as Row[]).map(r => decodeRow<MatchRow>('matches', r));
  const events = (eventsRes.results as Row[]).map(r => decodeRow<StoredEvent>('match_events', r));
  const list = matches.filter(m => opts.all || opts.matchId || isListedLive(m, now)).map(m => buildLiveMatch(m, events, cfg));
  return opts.all || opts.matchId ? list : sortLiveMatches(list);
}

/** loadLiveMatches() for the snapshot: never throws (before migration 0014 it is simply empty). */
export async function loadLiveMatchesSafe(db: D1Database, tournamentId: string): Promise<LiveMatch[]> {
  try {
    return await loadLiveMatches(db, tournamentId);
  } catch (e) {
    console.error(JSON.stringify({ event: 'live_matches_failed', tournamentId, message: String(e) }));
    return [];
  }
}
