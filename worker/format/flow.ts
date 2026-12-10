/**
 * D1 side of the tournament format engine (src/lib/tournament/format): loads a tournament's flow
 * data in one batch, turns the engine's change lists into D1 statements (run as one batch, so a
 * pick and its draw_state land together), and builds the live data (stage, draw, groups,
 * standings, compact matches) for the snapshot and GET /api/tournaments/:id/flow.
 */
import type { DrawState, FormatConfig, StoredFormat, TournamentFlow, TournamentStage } from '../../src/lib/tournament/format/contract';
import type { FlowChange, FlowData, NewMatch } from '../../src/lib/tournament/format/flow';
import { buildLiveData, type LiveMatchRow, type TournamentLiveData } from '../../src/lib/tournament/format/live';
import { FORMAT_SETTINGS_KEY, resolveFormat } from '../../src/lib/tournament/format/resolve';
import { cardPoints } from '../../src/lib/tournament/format/standings';

type Row = Record<string, unknown>;

const MATCH_COLS = `id, code, stage, status, group_id, home_team_id, away_team_id, home_score, away_score, is_knockout,
  scheduled_at, match_number, home_pens, away_pens, venue, winner_team_id, home_source, away_source, completed_at,
  next_match_id, next_match_slot, loser_next_match_id, loser_next_match_slot, round, category, score_detail`;

export type FlowMatchRow = LiveMatchRow & {
  next_match_id: string | null;
  next_match_slot: 'home' | 'away' | null;
  loser_next_match_id: string | null;
  loser_next_match_slot: 'home' | 'away' | null;
  round: number | null;
};

export interface LoadedFlow extends FlowData {
  matches: FlowMatchRow[];
  /** extra_settings.format as stored (for saving merges). */
  storedFormat: StoredFormat | null;
}

const parseJson = <T>(raw: unknown): T | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

export function flowFromRow(row: Row | null | undefined, tournamentId: string): TournamentFlow | null {
  if (!row) return null;
  return {
    tournament_id: tournamentId,
    stage: (row.stage as TournamentStage) ?? 'setup',
    draw_state: parseJson<DrawState>(row.draw_state),
    updated_at: String(row.updated_at ?? ''),
    lots: parseJson<string[]>(row.lots),
    celebrate_at: (row.celebrate_at as string | null | undefined) ?? null,
  };
}

/** The format of a tournament from its settings row (extra_settings.format over OWNER_FORMAT). */
export function formatFromSettings(settings: Row | null | undefined): { format: FormatConfig; stored: StoredFormat | null } {
  const extra = parseJson<Record<string, unknown>>(settings?.extra_settings) ?? {};
  const stored = (extra[FORMAT_SETTINGS_KEY] as StoredFormat | undefined) ?? null;
  return {
    stored,
    format: resolveFormat(stored, {
      points_win: settings?.points_win as number | undefined,
      points_draw: settings?.points_draw as number | undefined,
      points_loss: settings?.points_loss as number | undefined,
    }),
  };
}

const first = <T>(res: D1Result): T | null => ((res.results as T[] | undefined) ?? [])[0] ?? null;

export async function loadFlowData(db: D1Database, tournamentId: string): Promise<LoadedFlow> {
  const [tRes, sRes, fRes, teamsRes, groupsRes, gtRes, matchesRes, cardsRes, auctionRes] = await db.batch([
    db.prepare('SELECT tournament_date, start_time FROM tournaments WHERE id = ?1').bind(tournamentId),
    db.prepare('SELECT extra_settings, points_win, points_draw, points_loss FROM tournament_settings WHERE tournament_id = ?1').bind(tournamentId),
    db.prepare('SELECT * FROM tournament_flow WHERE tournament_id = ?1').bind(tournamentId),
    db
      .prepare(
        `SELECT t.id, COALESCE(w.spent_tokens, 0) AS spend FROM teams t
           LEFT JOIN team_wallets w ON w.team_id = t.id
          WHERE t.tournament_id = ?1 AND t.status = 'active' ORDER BY t.name, t.id`,
      )
      .bind(tournamentId),
    db.prepare('SELECT id, name, order_index FROM tournament_groups WHERE tournament_id = ?1 ORDER BY order_index, name').bind(tournamentId),
    db
      .prepare('SELECT group_id, team_id, position FROM group_teams WHERE group_id IN (SELECT id FROM tournament_groups WHERE tournament_id = ?1)')
      .bind(tournamentId),
    db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE tournament_id = ?1 ORDER BY match_number, rowid`).bind(tournamentId),
    db
      .prepare(
        `SELECT e.team_id, e.event_type FROM match_events e JOIN matches m ON m.id = e.match_id
          WHERE m.tournament_id = ?1 AND m.stage = 'group' AND e.event_type IN ('yellow_card', 'red_card')`,
      )
      .bind(tournamentId),
    db.prepare('SELECT phase, current_player_id FROM auctions WHERE tournament_id = ?1').bind(tournamentId),
  ]);
  const { format, stored } = formatFromSettings(first<Row>(sRes));
  const cards = (cardsRes.results ?? []) as { team_id: string; event_type: string }[];
  return {
    tournamentId,
    format,
    storedFormat: stored,
    flow: flowFromRow(first<Row>(fRes), tournamentId),
    tournament: first<{ tournament_date: string | null; start_time: string | null }>(tRes),
    teams: (teamsRes.results ?? []) as { id: string; spend: number }[],
    groups: (groupsRes.results ?? []) as { id: string; name: string; order_index: number }[],
    groupTeams: (gtRes.results ?? []) as { group_id: string; team_id: string; position: number | null }[],
    matches: ((matchesRes.results ?? []) as Row[]).map(r => ({ ...(r as unknown as FlowMatchRow), is_knockout: !!r.is_knockout })),
    // Fair play counts only when the scorer records cards; no card events = criterion skipped.
    cards: cards.length ? cardPoints(cards) : null,
    auction: first<{ phase: string | null; current_player_id: string | null }>(auctionRes),
  };
}

/** Live data for screens (snapshot / GET flow). */
export async function loadTournamentLive(db: D1Database, tournamentId: string): Promise<TournamentLiveData> {
  const d = await loadFlowData(db, tournamentId);
  return buildLiveData({ tournamentId, flow: d.flow, format: d.format, groups: d.groups, groupTeams: d.groupTeams, matches: d.matches, cards: d.cards });
}

/** D1 statements for the engine's changes (run them as one batch). */
export function changesToStatements(db: D1Database, tournamentId: string, changes: readonly FlowChange[], now: string): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const c of changes) {
    switch (c.type) {
      case 'flow': {
        const state = c.draw_state ? JSON.stringify(c.draw_state) : null;
        if (c.lots === undefined) {
          out.push(
            db
              .prepare(
                `INSERT INTO tournament_flow (tournament_id, stage, draw_state, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (tournament_id) DO UPDATE SET stage = excluded.stage, draw_state = excluded.draw_state, updated_at = excluded.updated_at,
                   celebrate_at = CASE WHEN excluded.stage = 'completed' THEN tournament_flow.celebrate_at ELSE NULL END`,
              )
              .bind(tournamentId, c.stage, state, now),
          );
        } else {
          out.push(
            db
              .prepare(
                `INSERT INTO tournament_flow (tournament_id, stage, draw_state, lots, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (tournament_id) DO UPDATE SET stage = excluded.stage, draw_state = excluded.draw_state,
                   lots = excluded.lots, updated_at = excluded.updated_at,
                   celebrate_at = CASE WHEN excluded.stage = 'completed' THEN tournament_flow.celebrate_at ELSE NULL END`,
              )
              .bind(tournamentId, c.stage, state, c.lots ? JSON.stringify(c.lots) : null, now),
          );
        }
        break;
      }
      case 'celebrate':
        out.push(db.prepare('UPDATE tournament_flow SET celebrate_at = ?1, updated_at = ?2 WHERE tournament_id = ?3').bind(c.at, now, tournamentId));
        break;
      case 'delete_groups':
        out.push(
          db.prepare('DELETE FROM group_teams WHERE group_id IN (SELECT id FROM tournament_groups WHERE tournament_id = ?1)').bind(tournamentId),
          db.prepare('UPDATE matches SET group_id = NULL WHERE tournament_id = ?1 AND group_id IS NOT NULL').bind(tournamentId),
          db.prepare('DELETE FROM tournament_groups WHERE tournament_id = ?1').bind(tournamentId),
        );
        break;
      case 'insert_groups':
        for (const g of c.groups) {
          out.push(db.prepare('INSERT INTO tournament_groups (id, tournament_id, name, order_index) VALUES (?1, ?2, ?3, ?4)').bind(g.id, tournamentId, g.name, g.order_index));
        }
        break;
      case 'insert_group_team':
        out.push(
          db
            .prepare(
              `INSERT INTO group_teams (id, group_id, team_id, position, pot)
               SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM tournament_groups WHERE id = ?2 AND tournament_id = ?6)`,
            )
            .bind(crypto.randomUUID(), c.group_id, c.team_id, c.position, c.pot, tournamentId),
        );
        break;
      case 'delete_group_team':
        out.push(
          db
            .prepare('DELETE FROM group_teams WHERE group_id = ?1 AND team_id = ?2 AND group_id IN (SELECT id FROM tournament_groups WHERE tournament_id = ?3)')
            .bind(c.group_id, c.team_id, tournamentId),
        );
        break;
      case 'delete_unplayed_matches': {
        const scope =
          c.scope === 'knockout' ? `AND (is_knockout = 1 OR stage <> 'group')` : c.scope === 'group' ? `AND stage = 'group' AND is_knockout = 0` : '';
        out.push(db.prepare(`DELETE FROM matches WHERE tournament_id = ?1 AND status NOT IN ('live', 'completed') ${scope}`).bind(tournamentId));
        break;
      }
      case 'set_match_teams':
        for (const m of c.matches) {
          out.push(
            db
              .prepare(`UPDATE matches SET home_team_id = ?1, away_team_id = ?2, updated_at = ?3 WHERE id = ?4 AND tournament_id = ?5 AND status NOT IN ('live', 'completed')`)
              .bind(m.home_team_id, m.away_team_id, now, m.id, tournamentId),
          );
        }
        break;
      case 'retime_matches':
        for (const m of c.matches) {
          out.push(
            db
              .prepare(`UPDATE matches SET scheduled_at = ?1, venue = ?2, updated_at = ?3 WHERE id = ?4 AND tournament_id = ?5 AND status NOT IN ('live', 'completed')`)
              .bind(m.scheduled_at, m.venue, now, m.id, tournamentId),
          );
        }
        break;
      case 'insert_matches':
        // Inserted unlinked, then linked: a match may point at one inserted after it.
        for (const m of c.matches) out.push(insertMatch(db, tournamentId, m, now));
        for (const m of c.matches) {
          if (!m.next_match_id && !m.loser_next_match_id) continue;
          out.push(
            db
              .prepare('UPDATE matches SET next_match_id = ?1, next_match_slot = ?2, loser_next_match_id = ?3, loser_next_match_slot = ?4 WHERE id = ?5')
              .bind(m.next_match_id, m.next_slot, m.loser_next_match_id, m.loser_next_slot, m.id),
          );
        }
        break;
    }
  }
  return out;
}

function insertMatch(db: D1Database, tournamentId: string, m: NewMatch, now: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO matches (id, tournament_id, group_id, home_team_id, away_team_id, stage, match_number, scheduled_at, status, venue,
                            is_knockout, code, round, home_source, away_source, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'scheduled', ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)`,
    )
    .bind(
      m.id,
      tournamentId,
      m.group_id,
      m.home_team_id,
      m.away_team_id,
      m.stage,
      m.match_number,
      m.scheduled_at,
      m.venue,
      m.is_knockout ? 1 : 0,
      m.code,
      m.round,
      m.home_source,
      m.away_source,
      now,
    );
}
