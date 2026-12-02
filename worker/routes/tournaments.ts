/** Tournament, settings, teams, players and standings routes. */
import type { Player, Team } from '../../src/types/database.types';
import type { TournamentBundle } from '../../src/types/tenancy';
import { notify, ownerTournament, requireUser, tournamentRole, visibleTournament, type Ctx } from '../context';
// WP1: remove the legacy shims (requireAdmin / isAdmin) from this file.
import { isAdmin, requireAdmin } from '../legacyAuth';
import { findCaptainTeam, findSettings, findTournament, getStandings, listCaptains, listPlayers, listTeams } from '../db/queries';
import { badRequest, conflict, forbidden, id, json, notFound, nowIso, readJson, str } from '../http';
import { decodeRow, encodeWrite, type TableName } from '../schema';

const TEAM_RELATIONS = ['wallet', 'members', 'captain'] as const;

function encodeOrThrow(table: TableName, body: Record<string, unknown>, allowed: readonly string[], relations: readonly string[] = []) {
  const { values, errors } = encodeWrite(table, body, allowed, relations);
  if (errors.length) throw badRequest(errors.map(e => `${e.field} ${e.message}`).join('; '), errors);
  return values;
}

/** UPDATE `table` SET <values>, updated_at WHERE id = ?; returns the decoded row. */
async function updateRow<T>(db: D1Database, table: TableName, where: { col: string; val: string }, values: Record<string, unknown>, touch = true): Promise<T> {
  const sets = Object.keys(values).map(k => `${k} = ?`);
  if (touch) sets.push('updated_at = ?');
  const binds = [...Object.values(values), ...(touch ? [nowIso()] : [])];
  const row = sets.length
    ? await db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE ${where.col} = ? RETURNING *`).bind(...binds, where.val).first<Record<string, unknown>>()
    : await db.prepare(`SELECT * FROM ${table} WHERE ${where.col} = ?`).bind(where.val).first<Record<string, unknown>>();
  if (!row) throw notFound();
  return decodeRow<T>(table, row);
}

async function insertRow<T>(db: D1Database, table: TableName, values: Record<string, unknown>): Promise<T> {
  const cols = Object.keys(values);
  const row = await db
    .prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING *`)
    .bind(...Object.values(values))
    .first<Record<string, unknown>>();
  return decodeRow<T>(table, row!);
}

export const slugify = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') || 'team';

// ---------------------------------------------------------------- tournament & settings

/**
 * GET /api/tournament?slug= -> TournamentBundle (first public tournament without slug).
 * WP1: visibility via canView(), and the DEFAULT_TOURNAMENT_SLUG rule when no slug is given.
 */
export async function getTournament(c: Ctx): Promise<Response> {
  const slug = c.url.searchParams.get('slug') ?? undefined;
  if (slug !== undefined && !/^[a-z0-9-]{1,120}$/.test(slug)) throw badRequest('Invalid slug');
  const tournament = await findTournament(c.env.DB, { slug });
  if (!tournament || (!tournament.is_public && !isAdmin(c))) throw notFound('No tournament found in database.');
  const settings = await findSettings(c.env.DB, tournament.id);
  if (!settings) throw notFound('No tournament settings found in database.');
  const role = tournamentRole(c, tournament.id);
  const team = role === 'captain' ? await findCaptainTeam(c.env.DB, c.session!.actor.userId) : null;
  const bundle: TournamentBundle = { tournament, settings, viewer: { role, team_id: team?.tournament_id === tournament.id ? team.id : null } };
  return json(bundle);
}

const TOURNAMENT_WRITABLE = [
  'name', 'slug', 'description', 'logo_url', 'banner_url', 'venue_name', 'venue_address',
  'tournament_date', 'start_time', 'end_time', 'status', 'is_public',
] as const;

/** PATCH /api/tournaments/:id */
export async function updateTournament(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireAdmin(c);
  const values = encodeOrThrow('tournaments', await readJson(c.request), TOURNAMENT_WRITABLE);
  const t = await updateRow(c.env.DB, 'tournaments', { col: 'id', val: p.id }, values);
  notify(c, p.id, 'auction', 'tournament');
  notify(c, p.id, 'matches', 'tournament');
  return json(t);
}

const SETTINGS_WRITABLE = [
  'max_teams', 'initial_registered_players_per_team', 'min_squad_size', 'max_squad_size', 'players_on_field',
  'allow_edit_teams_after_auction', 'token_budget_per_team', 'min_starting_bid', 'bid_increment',
  'min_player_acquisition_price', 'max_players_per_team_auction', 'can_pass', 'nomination_by',
  'match_duration_minutes', 'half_duration_minutes', 'break_duration_minutes', 'default_time_between_matches_minutes',
  'extra_time_enabled', 'penalties_enabled', 'format', 'num_groups', 'teams_advancing_per_group',
  'points_win', 'points_draw', 'points_loss', 'tie_breaker_rules', 'extra_settings',
] as const;

/** PATCH /api/tournaments/:id/settings */
export async function updateSettings(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireAdmin(c);
  const values = encodeOrThrow('tournament_settings', await readJson(c.request), SETTINGS_WRITABLE);
  const s = await updateRow(c.env.DB, 'tournament_settings', { col: 'tournament_id', val: p.id }, values);
  notify(c, p.id, 'auction', 'settings');
  return json(s);
}

/** GET /api/tournaments/:id/standings */
export async function standings(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await getStandings(c.env.DB, p.id));
}

// ---------------------------------------------------------------- teams

/** GET /api/tournaments/:id/teams: teams with wallet and members[].player */
export async function teams(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listTeams(c.env.DB, { tournamentId: p.id }));
}

/** GET /api/teams/:id */
export async function team(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, await ownerTournament(c, 'teams', p.id));
  const [t] = await listTeams(c.env.DB, { teamId: p.id });
  if (!t) throw notFound('Team not found');
  return json(t);
}

/** GET /api/captains (admin): captain profiles, for the team captain picker. */
export async function captains(c: Ctx): Promise<Response> {
  requireAdmin(c);
  return json(await listCaptains(c.env.DB));
}

/** POST /api/teams {tournament_id, name, primary_color?, logo_url?, captain_user_id?}: team + wallet. */
export async function createTeam(c: Ctx): Promise<Response> {
  requireAdmin(c);
  const body = await readJson(c.request);
  const tournamentId = id(body, 'tournament_id')!;
  const name = str(body, 'name', { required: true, max: 80 })!.trim();
  if (!name) throw badRequest('name is required');
  const values = encodeOrThrow('teams', body, ['name', 'logo_url', 'primary_color', 'secondary_color', 'captain_user_id']);
  const settings = await findSettings(c.env.DB, tournamentId);
  if (!settings) throw notFound('Tournament not found');
  const teamId = crypto.randomUUID();
  const now = nowIso();
  const cols = { ...values, id: teamId, tournament_id: tournamentId, name, slug: slugify(name), created_at: now, updated_at: now };
  const db = c.env.DB;
  const keys = Object.keys(cols);
  const [teamRes] = await db.batch([
    db.prepare(`INSERT INTO teams (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`).bind(...Object.values(cols)),
    db
      .prepare('INSERT INTO team_wallets (id, tournament_id, team_id, allocated_tokens, spent_tokens, updated_at) VALUES (?, ?, ?, ?, 0, ?)')
      .bind(crypto.randomUUID(), tournamentId, teamId, settings.token_budget_per_team, now),
    db
      .prepare(
        `INSERT INTO token_transactions (id, tournament_id, team_id, transaction_type, amount, description, created_at)
         VALUES (?, ?, ?, 'initial_allocation', ?, 'Initial token budget', ?)`,
      )
      .bind(crypto.randomUUID(), tournamentId, teamId, settings.token_budget_per_team, now),
  ]);
  notify(c, tournamentId, 'auction', 'team');
  return json(decodeRow<Team>('teams', (teamRes.results as Record<string, unknown>[])[0]), 201);
}

const CAPTAIN_TEAM_FIELDS = ['name', 'logo_url', 'primary_color', 'secondary_color'] as const;
const ADMIN_TEAM_FIELDS = [...CAPTAIN_TEAM_FIELDS, 'slug', 'status', 'captain_user_id'] as const;

/**
 * PATCH /api/teams/:id. Admins edit everything; a captain may edit their own team's
 * name, colours and logo but never captain_user_id or tournament_id (RLS
 * "teams_captain_update_limited").
 */
export async function updateTeam(c: Ctx, p: Record<string, string>): Promise<Response> {
  const actor = requireUser(c);
  const body = await readJson(c.request);
  const current = await c.env.DB.prepare('SELECT * FROM teams WHERE id = ?').bind(p.id).first<Record<string, unknown>>();
  if (!current) throw notFound('Team not found');
  let allowed: readonly string[] = ADMIN_TEAM_FIELDS;
  if (actor.role !== 'admin') {
    if (current.captain_user_id !== actor.userId) throw forbidden('You can only edit your own team.');
    for (const locked of ['captain_user_id', 'tournament_id', 'status', 'slug']) {
      if (locked in body && body[locked] !== current[locked]) throw forbidden(`Captains cannot change ${locked}.`);
    }
    allowed = CAPTAIN_TEAM_FIELDS;
  }
  const values = encodeOrThrow('teams', body, allowed, TEAM_RELATIONS);
  const t = await updateRow<Team>(c.env.DB, 'teams', { col: 'id', val: p.id }, values);
  notify(c, t.tournament_id, 'auction', 'team');
  return json(t);
}

/** DELETE /api/teams/:id */
export async function deleteTeam(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireAdmin(c);
  const tournamentId = await ownerTournament(c, 'teams', p.id);
  await c.env.DB.prepare('DELETE FROM teams WHERE id = ?').bind(p.id).run();
  notify(c, tournamentId, 'auction', 'team');
  notify(c, tournamentId, 'matches', 'team');
  return json({ success: true });
}

// ---------------------------------------------------------------- players

/** GET /api/tournaments/:id/players (rating desc) */
export async function players(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listPlayers(c.env.DB, p.id));
}

const PLAYER_FIELDS = ['full_name', 'nickname', 'photo_url', 'position', 'player_number', 'rating', 'stats', 'notes', 'registration_status'] as const;

/** POST /api/players: auction-pool players also join the auction catalogue (at the end). */
export async function createPlayer(c: Ctx): Promise<Response> {
  requireAdmin(c);
  const body = await readJson(c.request);
  const tournamentId = id(body, 'tournament_id')!;
  if (!str(body, 'full_name', { required: true, max: 120 })?.trim()) throw badRequest('full_name is required');
  const values = encodeOrThrow('players', body, PLAYER_FIELDS);
  if (!values.position) throw badRequest('position is required');
  if (!(await findTournament(c.env.DB, { id: tournamentId }))) throw notFound('Tournament not found');
  const now = nowIso();
  const player = await insertRow<Player>(c.env.DB, 'players', {
    registration_status: 'auction_pool',
    ...values,
    id: crypto.randomUUID(),
    tournament_id: tournamentId,
    created_at: now,
    updated_at: now,
  });
  if (player.registration_status === 'auction_pool') {
    await c.env.DB
      .prepare(
        `INSERT INTO auction_players (id, tournament_id, player_id, order_index, status, starting_bid)
         SELECT ?, ?, ?, COALESCE(MAX(order_index), 0) + 1, 'upcoming',
                COALESCE((SELECT min_starting_bid FROM tournament_settings WHERE tournament_id = ?), 50)
           FROM auction_players WHERE tournament_id = ?`,
      )
      .bind(crypto.randomUUID(), tournamentId, player.id, tournamentId, tournamentId)
      .run();
  }
  notify(c, tournamentId, 'auction', 'player');
  return json(player, 201);
}

/** PATCH /api/players/:id */
export async function updatePlayer(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireAdmin(c);
  const values = encodeOrThrow('players', await readJson(c.request), PLAYER_FIELDS);
  const player = await updateRow<Player>(c.env.DB, 'players', { col: 'id', val: p.id }, values);
  notify(c, player.tournament_id, 'auction', 'player');
  return json(player);
}

/** DELETE /api/players/:id (refused while the player is in the auction ring). */
export async function deletePlayer(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireAdmin(c);
  const tournamentId = await ownerTournament(c, 'players', p.id);
  const inRing = await c.env.DB.prepare('SELECT 1 FROM auctions WHERE current_player_id = ?').bind(p.id).first();
  if (inRing) throw conflict('Player is in the auction ring. Sell or mark unsold first.');
  await c.env.DB.prepare('DELETE FROM players WHERE id = ?').bind(p.id).run();
  notify(c, tournamentId, 'auction', 'player');
  return json({ success: true });
}
