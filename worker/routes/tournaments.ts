/** Tournament, settings, teams, players and standings routes. */
import type { Player, Team } from '../../src/types/database.types';
import type { Tournament } from '../../src/types/database.types';
import type { TournamentBundle } from '../../src/types/tenancy';
import { isReadableSlug, slugProblem } from '../../src/lib/tournament/slug';
import {
  viewError,
  notify,
  ownerTournament,
  phoneScope,
  requireRowRole,
  requireTournamentRole,
  requireUser,
  roleAtLeast,
  tournamentRole,
  visibleTournament,
  type Ctx,
} from '../context';
import {
  findOnlyTournament,
  findSettings,
  findTournament,
  getStandings,
  listCaptains,
  listPlayers,
  listTeams,
} from '../db/queries';
import { HttpError, ID_RE, badRequest, conflict, forbidden, id, int, json, notFound, nowIso, readJson, str } from '../http';
import { BADMINTON_ENTRIES_MAX, MAX_PLAYERS_PER_TOURNAMENT, MAX_TEAMS_PER_TOURNAMENT, TIMER_SECONDS_MAX, TIMER_SECONDS_MIN } from '../limits';
import { BID_RESET_SECONDS_MAX, BID_RESET_SECONDS_MIN } from '../../src/lib/tournament/limits';
import { extraSettingsPatch } from '../../src/lib/tournament/theme';
import { SOUNDBOARD_SETTINGS_KEY, parseSoundboardConfig } from '../../src/lib/tournament/soundboard';
import { storedSoundsProblem } from './soundboard';
import { WRAPPED_SETTINGS_KEY, parseWrappedSettings } from '../../src/lib/tournament/wrappedSettings';
import { storedTrackProblem } from './wrapped';
import { OG_SETTINGS_KEY } from '../../src/lib/og/contract';
import { FORMAT_SETTINGS_KEY, planFormatSave } from '../../src/lib/tournament/format/resolve';
import type { StoredFormat } from '../../src/lib/tournament/format/contract';
import { decodeRow, encodeWrite, type TableName } from '../schema';
import { normalizePhone } from '../../src/lib/phone';
import { featuresOf } from '../../src/lib/sport/sport';
import { prewarmOg } from '../og/prewarm';
import { isReferee, mayBeReferee } from '../matchday/access';
import { DERIVED_TEAM_FIELDS, TEAMS_SELECT, setCaptainStatements } from '../db/captains';
import { CANDIDATE_SELECT, CAPTAIN_TEAM_SELECT, captainPlan, isGuardAbort, type CaptainCandidate, type CaptainTeam } from './captains';

// Embedded relations and the derived captain fields of a Team answer: dropped from writes.
const TEAM_RELATIONS = ['wallet', 'members', 'captain', ...DERIVED_TEAM_FIELDS] as const;

function encodeOrThrow(table: TableName, body: Record<string, unknown>, allowed: readonly string[], relations: readonly string[] = []) {
  const { values, errors } = encodeWrite(table, body, allowed, relations);
  if (errors.length) throw badRequest(errors.map(e => `${e.field} ${e.message}`).join('; '), errors);
  return values;
}

/**
 * UPDATE `table` SET <values>, updated_at WHERE id = ?; returns the decoded row (private columns
 * only with `keepPrivate`: the caller has checked the viewer may see them).
 */
async function updateRow<T>(
  db: D1Database,
  table: TableName,
  where: { col: string; val: string },
  values: Record<string, unknown>,
  touch = true,
  keepPrivate = false,
): Promise<T> {
  const sets = Object.keys(values).map(k => `${k} = ?`);
  if (touch) sets.push('updated_at = ?');
  const binds = [...Object.values(values), ...(touch ? [nowIso()] : [])];
  const row = sets.length
    ? await db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE ${where.col} = ? RETURNING *`).bind(...binds, where.val).first<Record<string, unknown>>()
    : await db.prepare(`SELECT * FROM ${table} WHERE ${where.col} = ?`).bind(where.val).first<Record<string, unknown>>();
  if (!row) throw notFound();
  return decodeRow<T>(table, row, { keepPrivate });
}

async function insertRow<T>(db: D1Database, table: TableName, values: Record<string, unknown>, keepPrivate = false): Promise<T> {
  const cols = Object.keys(values);
  const row = await db
    .prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING *`)
    .bind(...Object.values(values))
    .first<Record<string, unknown>>();
  return decodeRow<T>(table, row!, { keepPrivate });
}

export const slugify = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') || 'team';

/** `?tournament_id=` of a request, required (400 when missing or malformed). Call after requireUser. */
export function queryTournamentId(c: Ctx): string {
  const tournamentId = c.url.searchParams.get('tournament_id') ?? '';
  if (!ID_RE.test(tournamentId)) throw badRequest('tournament_id is required');
  return tournamentId;
}

/**
 * The captain a team write asks for (0021: a captain is a player with players.is_captain):
 * `captain_player_id` (a player id, or null for no captain), or, from older clients,
 * `captain_user_id` (the captain player's account id, or null). Undefined when the body names
 * neither. 422 `bad_reference` when the account is no player of the tournament.
 */
async function requestedCaptain(db: D1Database, body: Record<string, unknown>, tournamentId: string): Promise<string | null | undefined> {
  if ('captain_player_id' in body && body.captain_player_id !== undefined) {
    return body.captain_player_id === null || body.captain_player_id === '' ? null : id(body, 'captain_player_id')!;
  }
  if (!('captain_user_id' in body) || body.captain_user_id === undefined) return undefined;
  if (body.captain_user_id === null || body.captain_user_id === '') return null;
  const row = await db
    .prepare('SELECT id FROM players WHERE user_id = ? AND tournament_id = ?')
    .bind(id(body, 'captain_user_id')!, tournamentId)
    .first<{ id: string }>();
  if (!row) throw new HttpError(422, 'captain_user_id must be the account of a player of this tournament.', 'bad_reference');
  return row.id;
}

/** The writes that make `playerId` the captain of `team` (captainPlan's rules), or leave it with none. */
async function captainWrites(db: D1Database, team: CaptainTeam, playerId: string | null, now: string): Promise<D1PreparedStatement[]> {
  if (!playerId) return setCaptainStatements(db, team.id, null, now);
  const player = await db.prepare(`${CANDIDATE_SELECT} WHERE pl.id = ?`).bind(playerId).first<CaptainCandidate>();
  if (!player || player.tournament_id !== team.tournament_id) throw new HttpError(422, 'captain_player_id must be a player of this tournament.', 'bad_reference');
  return (await captainPlan(db, player, team, { now })).statements;
}

// ---------------------------------------------------------------- tournament & settings

/**
 * Tournament that GET /api/tournament serves without `?slug=`: the one named by
 * DEFAULT_TOURNAMENT_SLUG, else the only tournament on the platform, else none.
 */
async function defaultTournament(c: Ctx): Promise<Tournament | null> {
  const slug = c.env.DEFAULT_TOURNAMENT_SLUG?.trim();
  if (slug && isReadableSlug(slug)) {
    const t = await findTournament(c.env.DB, { slug });
    if (t) return t;
  }
  return findOnlyTournament(c.env.DB);
}

/**
 * GET /api/tournament?slug= -> TournamentBundle. Without a slug: the default tournament
 * (defaultTournament). Private tournaments are 404 unless the session has a role in them.
 */
export async function getTournament(c: Ctx): Promise<Response> {
  const slug = c.url.searchParams.get('slug') || undefined;
  if (slug !== undefined && !isReadableSlug(slug)) throw badRequest('Invalid slug');
  const tournament = slug ? await findTournament(c.env.DB, { slug }) : await defaultTournament(c);
  if (!tournament) throw notFound('Tournament not found or private');
  // Disabled by the platform: 403 tournament_disabled for its members, 404 for the public.
  const hidden = viewError(c, tournament);
  // A referee of this tournament (0017; worker/matchday/access.ts) also sees it while it is private.
  const referee = mayBeReferee(c) && !tournament.disabled_at ? await isReferee(c.env.DB, c.session!.actor.userId, tournament.id) : false;
  if (hidden && !(referee && hidden.code === 'not_found')) throw hidden.code === 'not_found' ? notFound('Tournament not found or private') : hidden;
  const settings = await findSettings(c.env.DB, tournament.id);
  if (!settings) throw notFound('No tournament settings found in database.');
  const role = tournamentRole(c, tournament.id);
  // A captain's team: their player's squad (players.is_captain), from this request's session.
  const teamId = role === 'captain' ? (c.session!.actor.captainTeamId ?? null) : null;
  const bundle: TournamentBundle = {
    tournament,
    settings,
    viewer: { role, team_id: teamId, ...(referee ? { referee: true } : {}) },
  };
  return json(bundle);
}

const TOURNAMENT_WRITABLE = [
  'name', 'slug', 'description', 'logo_url', 'banner_url', 'venue_name', 'venue_address',
  'tournament_date', 'start_time', 'end_time', 'status', 'is_public',
] as const;

/**
 * PATCH /api/tournaments/:id (owner or co-admin). Changing `slug` or `is_public` needs the
 * owner; sending their current values back (a full-form save) is fine for a co-admin.
 */
export async function updateTournament(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const values = encodeOrThrow('tournaments', await readJson(c.request), TOURNAMENT_WRITABLE);
  const db = c.env.DB;
  const current = await findTournament(db, { id: p.id });
  if (!current) throw notFound('Tournament not found');
  const isOwner = tournamentRole(c, p.id) === 'owner';
  if ('slug' in values && values.slug !== current.slug) {
    if (!isOwner) throw forbidden('Only the tournament owner can change the link.');
    const problem = slugProblem(values.slug);
    if (problem) throw new HttpError(400, problem === 'reserved' ? 'That link is reserved.' : 'Invalid link.', 'bad_request', { reason: problem });
    const taken = await db.prepare('SELECT 1 FROM tournaments WHERE slug = ? AND id <> ?').bind(values.slug, p.id).first();
    if (taken) throw new HttpError(409, 'That link is already taken.', 'slug_taken');
  }
  if ('is_public' in values && values.is_public !== (current.is_public ? 1 : 0) && !isOwner) {
    throw forbidden('Only the tournament owner can change the visibility.');
  }
  const t = await updateRow(db, 'tournaments', { col: 'id', val: p.id }, values);
  notify(c, p.id, 'auction', 'tournament');
  notify(c, p.id, 'matches', 'tournament');
  // Name, logo, dates, venue, visibility: redraw the link preview images that changed.
  prewarmOg(c, p.id);
  return json(t);
}

const SETTINGS_WRITABLE = [
  'max_teams', 'initial_registered_players_per_team', 'min_squad_size', 'max_squad_size', 'players_on_field',
  'allow_edit_teams_after_auction', 'token_budget_per_team', 'min_starting_bid', 'bid_increment',
  'min_player_acquisition_price', 'max_players_per_team_auction', 'can_pass', 'nomination_by',
  'match_duration_minutes', 'half_duration_minutes', 'break_duration_minutes', 'default_time_between_matches_minutes',
  'extra_time_enabled', 'penalties_enabled', 'format', 'num_groups', 'teams_advancing_per_group',
  'points_win', 'points_draw', 'points_loss', 'tie_breaker_rules',
] as const;

/**
 * Upper bounds for the stored extra_settings JSON: everything but the soundboard stays within the
 * limit of any JSON column (worker/schema.ts MAX_TEXT); the soundboard (up to 24 pads, about 10 K
 * characters at most) gets room of its own.
 */
const EXTRA_SETTINGS_OTHER_MAX_CHARS = 4_000;
const EXTRA_SETTINGS_MAX_CHARS = 16_000;

/**
 * PATCH /api/tournaments/:id/settings (owner or co-admin; platform admins count as owner).
 * `max_teams` is capped at MAX_TEAMS_PER_TOURNAMENT. `timer_seconds` (the opening bid clock) and
 * `bid_reset_seconds` (the clock after each bid) are not settings columns: they are taken out of
 * the payload and written to the auctions row.
 *
 * `theme` (the tournament's stage theme, one of TOURNAMENT_THEME_IDS, or null for the default) is
 * stored as `extra_settings.theme`. `extra_settings` itself is merged into the stored object (JSON
 * merge patch, null removes a key) rather than replacing it, so a settings save that does not
 * mention the theme never resets it. Screens of the tournament get it live through the 'settings'
 * notification (the pushed snapshot carries the settings).
 *
 * `soundboard` (a SoundboardConfig, src/lib/soundboard/types.ts), top level or inside
 * `extra_settings`, is validated strictly (parseSoundboardConfig, and every pad's sound must be
 * stored for this tournament) and stored, normalised, as `extra_settings.soundboard`; null removes it.
 *
 * `extra_settings.wrapped` (Auction Wrapped: `{ music: 'builtin' | 'off' | { url } }`) is validated
 * by parseWrappedSettings (an uploaded track must be stored for this tournament).
 *
 * `extra_settings.og` (link preview images) is ignored here: only the og upload writes it, and it
 * does not count against the size limit of the other keys.
 *
 * `extra_settings.format` (the tournament format, src/lib/tournament/format/contract.ts StoredFormat)
 * is merged into the stored format (null removes a key; `format: null` goes back to the default),
 * then validated strictly (parseStoredFormat + formatProblems; 400 `invalid_format`) and written
 * whole. The legacy columns follow it (format, num_groups, teams_advancing_per_group, points_win /
 * points_draw / points_loss, tie_breaker_rules: legacyFormatColumns), and a settings save that
 * changes those columns updates a stored format's points, so the two never disagree. Once the
 * group draw has started (tournament_flow.stage not setup) the structure (type, groups, legs,
 * seeding, manualPots) is locked: 409 `format_locked` (reset the draw first).
 */
export async function updateSettings(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  const body = await readJson(c.request);
  const timer = int(body, 'timer_seconds', { min: TIMER_SECONDS_MIN, max: TIMER_SECONDS_MAX });
  delete body.timer_seconds;
  const reset = int(body, 'bid_reset_seconds', { min: BID_RESET_SECONDS_MIN, max: BID_RESET_SECONDS_MAX });
  delete body.bid_reset_seconds;
  const soundboardRaw = body[SOUNDBOARD_SETTINGS_KEY];
  delete body[SOUNDBOARD_SETTINGS_KEY];
  let extra = extraSettingsPatch(body);
  delete body.theme;
  delete body.extra_settings;
  if (extra && 'error' in extra) throw badRequest(extra.error);
  // Link preview entries are written by PUT /api/tournaments/:id/og/:kind only (worker/routes/og.ts).
  if (extra && OG_SETTINGS_KEY in extra.patch) delete extra.patch[OG_SETTINGS_KEY];
  let formatPatch: Record<string, unknown> | null | undefined;
  if (extra && FORMAT_SETTINGS_KEY in extra.patch) {
    const raw = extra.patch[FORMAT_SETTINGS_KEY];
    delete extra.patch[FORMAT_SETTINGS_KEY];
    if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw new HttpError(400, 'format must be a JSON object or null', 'invalid_format');
    formatPatch = raw as Record<string, unknown> | null;
    if (!Object.keys(extra.patch).length) extra = null;
  }
  if (soundboardRaw !== undefined) extra = { patch: { ...(extra?.patch ?? {}), [SOUNDBOARD_SETTINGS_KEY]: soundboardRaw } };
  if (extra && SOUNDBOARD_SETTINGS_KEY in extra.patch && extra.patch[SOUNDBOARD_SETTINGS_KEY] !== null) {
    const board = parseSoundboardConfig(extra.patch[SOUNDBOARD_SETTINGS_KEY], p.id);
    if (!board.ok) throw new HttpError(400, board.error, 'invalid_soundboard');
    const missing = await storedSoundsProblem(c.env, p.id, board.value);
    if (missing) throw new HttpError(400, missing, 'invalid_soundboard');
    extra.patch[SOUNDBOARD_SETTINGS_KEY] = board.value;
  }
  if (extra && WRAPPED_SETTINGS_KEY in extra.patch && extra.patch[WRAPPED_SETTINGS_KEY] !== null) {
    const w = parseWrappedSettings(extra.patch[WRAPPED_SETTINGS_KEY], p.id);
    if (!w.ok) throw new HttpError(400, w.error, 'invalid_wrapped');
    const missing = await storedTrackProblem(c.env, p.id, w.value);
    if (missing) throw new HttpError(400, missing, 'invalid_wrapped');
    // Replaced whole (not merged): music switches between a string and an object.
    extra.patch[WRAPPED_SETTINGS_KEY] = w.value;
  }
  const values = encodeOrThrow('tournament_settings', body, SETTINGS_WRITABLE);
  const db = c.env.DB;
  if (typeof values.max_teams === 'number' && values.max_teams > MAX_TEAMS_PER_TOURNAMENT) {
    // Badminton: entries, not squads (a higher cap).
    const sport = await db.prepare('SELECT sport FROM tournaments WHERE id = ?').bind(p.id).first<{ sport: string | null }>();
    const cap = sport?.sport === 'badminton' ? BADMINTON_ENTRIES_MAX : MAX_TEAMS_PER_TOURNAMENT;
    if (values.max_teams > cap) throw badRequest(`max_teams must be <= ${cap}`);
  }
  const formatWrite = await planFormatWrite(db, p.id, formatPatch, values);
  if (extra) {
    // One statement, so two admins changing different keys at once cannot undo each other.
    const merged = await db
      .prepare(
        `UPDATE tournament_settings SET extra_settings = json_patch(extra_settings, ?1)
         WHERE tournament_id = ?2 AND length(json_patch(extra_settings, ?1)) <= ?3
           AND length(json_remove(json_patch(extra_settings, ?1), '$.${SOUNDBOARD_SETTINGS_KEY}', '$.${OG_SETTINGS_KEY}')) <= ?4
         RETURNING tournament_id`,
      )
      .bind(JSON.stringify(extra.patch), p.id, EXTRA_SETTINGS_MAX_CHARS, EXTRA_SETTINGS_OTHER_MAX_CHARS)
      .first();
    if (!merged) {
      const exists = await db.prepare('SELECT 1 FROM tournament_settings WHERE tournament_id = ?').bind(p.id).first();
      if (!exists) throw notFound();
      throw badRequest('extra_settings is too large');
    }
  }
  if (formatWrite) {
    await db
      .prepare(
        `UPDATE tournament_settings SET extra_settings = CASE WHEN ?1 IS NULL THEN json_remove(extra_settings, '$.${FORMAT_SETTINGS_KEY}')
                ELSE json_set(extra_settings, '$.${FORMAT_SETTINGS_KEY}', json(?1)) END
          WHERE tournament_id = ?2`,
      )
      .bind(formatWrite.stored ? JSON.stringify(formatWrite.stored) : null, p.id)
      .run();
    Object.assign(values, formatWrite.points);
  }
  const s = await updateRow(db, 'tournament_settings', { col: 'tournament_id', val: p.id }, values);
  if (timer !== undefined || reset !== undefined) {
    await db
      .prepare('UPDATE auctions SET timer_seconds = COALESCE(?, timer_seconds), bid_reset_seconds = COALESCE(?, bid_reset_seconds) WHERE tournament_id = ?')
      .bind(timer ?? null, reset ?? null, p.id)
      .run();
  }
  notify(c, p.id, 'auction', 'settings');
  // The theme (the only setting a card shows): redraw the link preview images that changed.
  if (extra) prewarmOg(c, p.id);
  return json(s);
}

/** GET /api/tournaments/:id/standings */
export async function standings(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await getStandings(c.env.DB, p.id));
}

/**
 * What a settings save writes for the format (src/lib/tournament/format/resolve.ts planFormatSave):
 * the merged, validated stored format (null = back to the default) and the legacy columns.
 */
async function planFormatWrite(
  db: D1Database,
  tournamentId: string,
  patch: Record<string, unknown> | null | undefined,
  values: Record<string, unknown>,
): Promise<{ stored: StoredFormat | null; points: Record<string, string | number> } | null> {
  const pointsTouched = 'points_win' in values || 'points_draw' in values || 'points_loss' in values;
  if (patch === undefined && !pointsTouched) return null;
  const [settingsRow, flowRow] = await db.batch([
    db.prepare('SELECT extra_settings, points_win, points_draw, points_loss FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
    db.prepare('SELECT stage FROM tournament_flow WHERE tournament_id = ?').bind(tournamentId),
  ]);
  const row = (settingsRow.results as Record<string, unknown>[])[0];
  if (!row) throw notFound();
  let extraNow: Record<string, unknown> = {};
  try {
    extraNow = typeof row.extra_settings === 'string' ? JSON.parse(row.extra_settings) : ((row.extra_settings as Record<string, unknown>) ?? {});
  } catch {
    extraNow = {};
  }
  const plan = planFormatSave({
    current: (extraNow[FORMAT_SETTINGS_KEY] as StoredFormat | undefined) ?? null,
    patch,
    columns: {
      points_win: (values.points_win as number | undefined) ?? (row.points_win as number),
      points_draw: (values.points_draw as number | undefined) ?? (row.points_draw as number),
      points_loss: (values.points_loss as number | undefined) ?? (row.points_loss as number),
    },
    pointsTouched,
    stage: (flowRow.results as { stage: string }[])[0]?.stage ?? null,
  });
  if (!plan) return null;
  if (!plan.ok) throw new HttpError(plan.status, plan.message, plan.code);
  const { tie_breaker_rules, ...rest } = plan.columns;
  return { stored: plan.stored, points: { ...rest, ...(tie_breaker_rules ? { tie_breaker_rules: JSON.stringify(tie_breaker_rules) } : {}) } as Record<string, string | number> };
}

// ---------------------------------------------------------------- teams

/**
 * GET /api/tournaments/:id/teams: teams with wallet and members[].player. members[].player.phone
 * for the tournament's admins (every team) and a captain (their own team only); see phoneScope.
 */
export async function teams(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listTeams(c.env.DB, { tournamentId: p.id }, await phoneScope(c, p.id)));
}

/** GET /api/teams/:id (phones as for the teams list: admins, or this team's captain). */
export async function team(c: Ctx, p: Record<string, string>): Promise<Response> {
  const tournamentId = await ownerTournament(c, 'teams', p.id);
  await visibleTournament(c, tournamentId);
  const [t] = await listTeams(c.env.DB, { teamId: p.id }, await phoneScope(c, tournamentId));
  if (!t) throw notFound('Team not found');
  return json(t);
}

/** GET /api/captains?tournament_id= (owner / co-admin): that tournament's captains, for the team captain picker. */
export async function captains(c: Ctx): Promise<Response> {
  requireUser(c);
  const tournamentId = queryTournamentId(c);
  requireTournamentRole(c, tournamentId, 'admin');
  return json(await listCaptains(c.env.DB, tournamentId));
}

/**
 * POST /api/teams {tournament_id, name, primary_color?, logo_url?, captain_player_id?}: team + wallet.
 * A captain given here is a player on no team: they join the new squad as its captain.
 */
export async function createTeam(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request);
  const tournamentId = id(body, 'tournament_id')!;
  requireTournamentRole(c, tournamentId, 'admin');
  const name = str(body, 'name', { required: true, max: 80 })!.trim();
  if (!name) throw badRequest('name is required');
  // `category`: a badminton entry's event (0022; extra_settings.badminton.categories id).
  const values = encodeOrThrow('teams', body, ['name', 'logo_url', 'primary_color', 'secondary_color', 'category'], DERIVED_TEAM_FIELDS);
  const db = c.env.DB;
  const captainId = await requestedCaptain(db, body, tournamentId);
  const [settings, count] = await Promise.all([
    findSettings(db, tournamentId),
    db
      .prepare('SELECT (SELECT COUNT(*) FROM teams WHERE tournament_id = ?1) AS n, (SELECT sport FROM tournaments WHERE id = ?1) AS sport')
      .bind(tournamentId)
      .first<{ n: number; sport: string | null }>(),
  ]);
  if (!settings) throw notFound('Tournament not found');
  // Badminton entries are teams of one or two players: their own, higher cap.
  const maxTeams = count?.sport === 'badminton' ? BADMINTON_ENTRIES_MAX : MAX_TEAMS_PER_TOURNAMENT;
  if ((count?.n ?? 0) >= maxTeams) {
    throw new HttpError(403, `A tournament can have at most ${maxTeams} ${count?.sport === 'badminton' ? 'entries' : 'teams'}.`, 'quota_teams');
  }
  const teamId = crypto.randomUUID();
  const now = nowIso();
  const captain = captainId
    ? await captainWrites(db, { id: teamId, name, tournament_id: tournamentId, captain_player_id: null, captain_user_id: null }, captainId, now)
    : [];
  const cols = { ...values, id: teamId, tournament_id: tournamentId, name, slug: slugify(name), created_at: now, updated_at: now };
  const keys = Object.keys(cols);
  const [, , , ...rest] = await db.batch([
    db.prepare(`INSERT INTO teams (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).bind(...Object.values(cols)),
    db
      .prepare('INSERT INTO team_wallets (id, tournament_id, team_id, allocated_tokens, spent_tokens, updated_at) VALUES (?, ?, ?, ?, 0, ?)')
      .bind(crypto.randomUUID(), tournamentId, teamId, settings.token_budget_per_team, now),
    db
      .prepare(
        `INSERT INTO token_transactions (id, tournament_id, team_id, transaction_type, amount, description, created_at)
         VALUES (?, ?, ?, 'initial_allocation', ?, 'Initial token budget', ?)`,
      )
      .bind(crypto.randomUUID(), tournamentId, teamId, settings.token_budget_per_team, now),
    ...captain,
    db.prepare(`${TEAMS_SELECT} WHERE id = ?`).bind(teamId),
  ]);
  notify(c, tournamentId, 'auction', 'team');
  if (captain.length) notify(c, tournamentId, 'auction', 'captain');
  prewarmOg(c, tournamentId);
  return json(decodeRow<Team>('teams', (rest[rest.length - 1].results as Record<string, unknown>[])[0]), 201);
}

const CAPTAIN_TEAM_FIELDS = ['name', 'logo_url', 'primary_color', 'secondary_color'] as const;
const ADMIN_TEAM_FIELDS = [...CAPTAIN_TEAM_FIELDS, 'slug', 'status', 'category'] as const;

/**
 * PATCH /api/teams/:id. The tournament's owner / co-admins edit everything, the captain too:
 * `captain_player_id` (a player of the squad or on no team, captainPlan's rules; null = no captain;
 * older clients send the account as `captain_user_id`). The team's own captain may edit its name,
 * colours and logo, never its captain, slug or status (RLS "teams_captain_update_limited").
 */
export async function updateTeam(c: Ctx, p: Record<string, string>): Promise<Response> {
  const actor = requireUser(c);
  const body = await readJson(c.request);
  const db = c.env.DB;
  const current = await db.prepare(`${CAPTAIN_TEAM_SELECT} WHERE t.id = ?`).bind(p.id).first<CaptainTeam>();
  if (!current) throw notFound('Team not found');
  const tournamentId = current.tournament_id;
  const role = tournamentRole(c, tournamentId);
  let allowed: readonly string[] = ADMIN_TEAM_FIELDS;
  let captainId: string | null | undefined;
  if (!roleAtLeast(role, 'admin')) {
    if (role !== 'captain' || actor.captainTeamId !== p.id) throw forbidden('You can only edit your own team.');
    const row = await db.prepare('SELECT * FROM teams WHERE id = ?').bind(p.id).first<Record<string, unknown>>();
    const derived: Record<string, unknown> = { captain_player_id: current.captain_player_id, captain_user_id: current.captain_user_id };
    for (const locked of ['captain_player_id', 'captain_user_id', 'tournament_id', 'status', 'slug']) {
      if (locked in body && body[locked] !== (locked in derived ? derived[locked] : row?.[locked])) throw forbidden(`Captains cannot change ${locked}.`);
    }
    allowed = CAPTAIN_TEAM_FIELDS;
  } else {
    captainId = await requestedCaptain(db, body, tournamentId);
  }
  const values = encodeOrThrow('teams', body, allowed, TEAM_RELATIONS);
  const captainChanged = captainId !== undefined && captainId !== current.captain_player_id;
  if (captainChanged) {
    const writes = await captainWrites(db, current, captainId ?? null, nowIso());
    try {
      await db.batch(writes);
    } catch (e) {
      if (isGuardAbort(e)) throw conflict('The team or the player changed meanwhile. Reload and try again.');
      throw e;
    }
  }
  if (Object.keys(values).length) await updateRow<Team>(db, 'teams', { col: 'id', val: p.id }, values);
  const t = decodeRow<Team>('teams', (await db.prepare(`${TEAMS_SELECT} WHERE id = ?`).bind(p.id).first<Record<string, unknown>>())!);
  notify(c, t.tournament_id, 'auction', 'team');
  prewarmOg(c, t.tournament_id);
  if (captainChanged) notify(c, t.tournament_id, 'auction', 'captain');
  return json(t);
}

/** DELETE /api/teams/:id */
export async function deleteTeam(c: Ctx, p: Record<string, string>): Promise<Response> {
  const { tournamentId } = await requireRowRole(c, 'teams', p.id, 'admin');
  const db = c.env.DB;
  // The squad goes with the team (cascade), so its captain is a player again (the 0021 trigger
  // clears the flag); their account and links stay.
  await db.prepare('DELETE FROM teams WHERE id = ?').bind(p.id).run();
  notify(c, tournamentId, 'auction', 'team');
  prewarmOg(c, tournamentId);
  notify(c, tournamentId, 'matches', 'team');
  return json({ success: true });
}

// ---------------------------------------------------------------- players

/**
 * GET /api/tournaments/:id/players (rating desc). `phone` for the tournament's admins (every
 * player) and a captain (their own squad only); nobody else gets it (phoneScope).
 */
export async function players(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listPlayers(c.env.DB, p.id, await phoneScope(c, p.id)));
}

const PLAYER_FIELDS = ['full_name', 'nickname', 'photo_url', 'position', 'player_number', 'rating', 'stats', 'notes', 'registration_status', 'phone'] as const;

/** `phone` of a player body normalised in place (src/lib/phone.ts); 400 when it is not a phone number. */
function normalizePhoneField(fields: Record<string, unknown>): void {
  if (!('phone' in fields) || fields.phone === undefined) return;
  const r = normalizePhone(fields.phone);
  if (!r.ok) throw badRequest(`phone ${r.error}`, [{ field: 'phone', message: r.error }]);
  fields.phone = r.value;
}

/**
 * `team_id` in a player body: undefined = leave the squad alone, null = no team, else a team id.
 * Only pre-registered players take a team here; pool players get theirs when sold.
 */
function teamIdOf(body: Record<string, unknown>): string | null | undefined {
  if (!('team_id' in body)) return undefined;
  if (body.team_id === null || body.team_id === '') return null;
  return id(body, 'team_id');
}

interface Placement {
  status: string;
  /** Player name, for ledger descriptions. */
  name?: string;
  /** The team the player captains (players.is_captain: their squad's), with its name (null: none). */
  captainOf?: { id: string; name: string } | null;
  member: { team_id: string; assignment_type: string; acquisition_price?: number | null } | null;
  pool: { status: string } | null;
}

async function placementOf(db: D1Database, tournamentId: string, playerId: string): Promise<Placement> {
  const [p, m, a] = await db.batch([
    db
      .prepare(
        `SELECT pl.registration_status AS status, pl.full_name, t.id AS captain_team_id, t.name AS captain_team_name
           FROM players pl
           LEFT JOIN team_members m ON m.player_id = pl.id AND pl.is_captain = 1
           LEFT JOIN teams t ON t.id = m.team_id
          WHERE pl.id = ? LIMIT 1`,
      )
      .bind(playerId),
    db.prepare('SELECT team_id, assignment_type, acquisition_price FROM team_members WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, playerId),
    db.prepare('SELECT status FROM auction_players WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, playerId),
  ]);
  const player = p.results[0] as
    | { status?: string; full_name?: string; captain_team_id?: string | null; captain_team_name?: string | null }
    | undefined;
  return {
    status: String(player?.status ?? 'auction_pool'),
    name: player?.full_name,
    captainOf: player?.captain_team_id ? { id: player.captain_team_id, name: String(player.captain_team_name) } : null,
    member: (m.results[0] as Placement['member']) ?? null,
    pool: (a.results[0] as Placement['pool']) ?? null,
  };
}

/**
 * Checks a squad / pool change before anything is written and returns the statements that
 * apply it: joining, moving or leaving a team (pre-registered only), and entering or leaving
 * the auction catalogue when the registration status changes. Auction sales are never undone
 * here; that is the undo_sale auction command (AuctionRoom).
 *
 * A placement the admin charged to the purse (AuctionRoom assign_player with a price: a
 * 'pre_registered' row with acquisition_price > 0) is refunded when the player leaves the team (a
 * 'refund' transaction); a move to another team takes the charge along (refund to the old team,
 * 'adjustment' on the new one, refused when the new team's purse cannot cover it).
 */
async function placementPlan(
  db: D1Database,
  tournamentId: string,
  playerId: string,
  before: Placement,
  next: { status: string; teamId: string | null | undefined; jersey: number | null | undefined },
): Promise<D1PreparedStatement[]> {
  const sold = before.member?.assignment_type === 'auction_acquired' || before.pool?.status === 'sold';
  const statusChanged = next.status !== before.status;
  if (before.pool?.status === 'in_ring' && statusChanged) throw conflict('This player is in the auction ring. Sell or mark unsold first.');
  if (sold && statusChanged) throw conflict('This player was bought at auction; use Undo sale (Players page or the Sold list on the auction console) first.');
  if (sold && next.teamId !== undefined && next.teamId !== before.member?.team_id) {
    throw conflict('This player was bought at auction; use Undo sale (Players page or the Sold list on the auction console) to change the team.');
  }
  if (next.status === 'auction_pool' && next.teamId) {
    throw badRequest('Auction pool players get their team when they are sold. Set the player to pre-registered to choose a team.');
  }

  const out: D1PreparedStatement[] = [];
  // Where the player should end up (undefined = unchanged).
  let target: string | null | undefined = next.teamId;
  if (next.status === 'auction_pool' && before.member && !sold) target = null;

  // What the admin charged for this placement (assign_player), refunded or moved with the player.
  const charged = !sold && before.member ? Math.max(0, before.member.acquisition_price ?? 0) : 0;
  const who = before.name ?? 'player';
  if (target !== undefined && !sold && target !== (before.member?.team_id ?? null)) {
    if (charged > 0 && before.member) out.push(...purseChange(db, tournamentId, before.member.team_id, playerId, -charged, target === null ? `${who} taken off the team: placement refunded` : `${who} moved to another team: placement refunded`));
    if (target === null) {
      out.push(db.prepare("DELETE FROM team_members WHERE tournament_id = ? AND player_id = ? AND assignment_type <> 'auction_acquired'").bind(tournamentId, playerId));
    } else {
      const row = await db
        .prepare(
          `SELECT t.name, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS n,
                  (SELECT max_squad_size FROM tournament_settings WHERE tournament_id = t.tournament_id) AS cap,
                  (SELECT allocated_tokens - spent_tokens FROM team_wallets w WHERE w.team_id = t.id) AS purse
             FROM teams t WHERE t.id = ? AND t.tournament_id = ?`,
        )
        .bind(target, tournamentId)
        .first<{ name: string; n: number; cap: number | null; purse: number | null }>();
      if (!row) throw badRequest('That team is not in this tournament.');
      if (row.cap && row.n + 1 > row.cap) throw conflict(`${row.name} already has ${row.n} players (max_squad_size is ${row.cap}).`);
      if (charged > 0) {
        if ((row.purse ?? 0) < charged) throw conflict(`${row.name} has ${row.purse ?? 0} TKN left; this placement was charged ${charged}. Set No team first (refunds it), then assign again.`);
        out.push(...purseChange(db, tournamentId, target, playerId, charged, `Assigned by the admin: ${who} (moved from another team)`));
      }
      if (before.member) {
        out.push(
          db.prepare('UPDATE team_members SET team_id = ?, assigned_at = ? WHERE tournament_id = ? AND player_id = ?').bind(target, nowIso(), tournamentId, playerId),
        );
      } else {
        out.push(
          db
            .prepare(
              `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at)
               VALUES (?, ?, ?, ?, 'pre_registered', 0, (SELECT player_number FROM players WHERE id = ?), ?)`,
            )
            .bind(crypto.randomUUID(), tournamentId, target, playerId, playerId, nowIso()),
        );
      }
    }
  }
  // The squad shirt follows the player's number.
  if (next.jersey !== undefined && (before.member || target)) {
    out.push(db.prepare('UPDATE team_members SET jersey_number = ? WHERE tournament_id = ? AND player_id = ?').bind(next.jersey, tournamentId, playerId));
  }

  if (statusChanged && next.status === 'pre_registered' && before.pool) {
    out.push(db.prepare("DELETE FROM auction_players WHERE tournament_id = ? AND player_id = ? AND status <> 'sold'").bind(tournamentId, playerId));
  }
  if (next.status === 'auction_pool' && !before.pool) {
    out.push(
      db
        .prepare(
          `INSERT INTO auction_players (id, tournament_id, player_id, order_index, status, starting_bid)
           SELECT ?, ?, ?, COALESCE(MAX(order_index), 0) + 1, 'upcoming',
                  COALESCE((SELECT min_starting_bid FROM tournament_settings WHERE tournament_id = ?), 50)
             FROM auction_players WHERE tournament_id = ?`,
        )
        .bind(crypto.randomUUID(), tournamentId, playerId, tournamentId, tournamentId),
    );
  }
  return out;
}

/**
 * Purse statements for an admin placement: `amount` > 0 charges the team (an 'adjustment'),
 * < 0 gives it back (a 'refund'). spent_tokens never goes below zero.
 */
function purseChange(db: D1Database, tournamentId: string, teamId: string, playerId: string, amount: number, description: string): D1PreparedStatement[] {
  const now = nowIso();
  return [
    db
      .prepare('UPDATE team_wallets SET spent_tokens = MAX(0, spent_tokens + ?), updated_at = ? WHERE team_id = ? AND tournament_id = ?')
      .bind(amount, now, teamId, tournamentId),
    db
      .prepare(
        `INSERT INTO token_transactions (id, tournament_id, team_id, transaction_type, amount, reference_id, description, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), tournamentId, teamId, amount > 0 ? 'adjustment' : 'refund', Math.abs(amount), playerId, description, now),
  ];
}

/**
 * POST /api/players: auction-pool players also join the auction catalogue (at the end);
 * pre-registered players may name a `team_id` to join its squad.
 */
export async function createPlayer(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request);
  const tournamentId = id(body, 'tournament_id')!;
  requireTournamentRole(c, tournamentId, 'admin');
  if (!str(body, 'full_name', { required: true, max: 120 })?.trim()) throw badRequest('full_name is required');
  const { team_id: _team, ...fields } = body;
  normalizePhoneField(fields);
  const values = encodeOrThrow('players', fields, PLAYER_FIELDS);
  if (!values.position) {
    // A sport without squads (badminton) has no positions: the NOT NULL column gets ALL_ROUNDER, never shown.
    const sport = await c.env.DB.prepare('SELECT sport FROM tournaments WHERE id = ?').bind(tournamentId).first<{ sport: string | null }>();
    if (featuresOf(sport).squads) throw badRequest('position is required');
    values.position = 'ALL_ROUNDER';
  }
  const teamId = teamIdOf(body);
  const status = String(values.registration_status ?? 'auction_pool');
  if (status === 'auction_pool' && teamId) {
    throw badRequest('Auction pool players get their team when they are sold. Set the player to pre-registered to choose a team.');
  }
  const db = c.env.DB;
  const count = await db
    .prepare('SELECT EXISTS(SELECT 1 FROM tournaments WHERE id = ?1) AS found, (SELECT COUNT(*) FROM players WHERE tournament_id = ?1) AS n')
    .bind(tournamentId)
    .first<{ found: number; n: number }>();
  if (!count?.found) throw notFound('Tournament not found');
  if (count.n >= MAX_PLAYERS_PER_TOURNAMENT) {
    throw new HttpError(403, `A tournament can have at most ${MAX_PLAYERS_PER_TOURNAMENT} players.`, 'quota_players');
  }
  const playerId = crypto.randomUUID();
  // Validate the team (and its squad size) before the player row exists.
  const fresh: Placement = { status, member: null, pool: null };
  const plan = await placementPlan(db, tournamentId, playerId, fresh, { status, teamId, jersey: undefined });
  const now = nowIso();
  // Admin-only route: the answer keeps the phone.
  const player = await insertRow<Player>(
    db,
    'players',
    { registration_status: 'auction_pool', ...values, id: playerId, tournament_id: tournamentId, created_at: now, updated_at: now },
    true,
  );
  if (plan.length) await db.batch(plan);
  notify(c, tournamentId, 'auction', 'player');
  return json(player, 201);
}

/**
 * PATCH /api/players/:id. An optional `team_id` moves a pre-registered player between squads
 * (null = no team); a registration status change moves the player in or out of the auction
 * catalogue. Sold players keep their team (undo_sale reverses a sale).
 */
export async function updatePlayer(c: Ctx, p: Record<string, string>): Promise<Response> {
  const { tournamentId } = await requireRowRole(c, 'players', p.id, 'admin');
  const body = await readJson(c.request);
  const { team_id: _team, ...fields } = body;
  normalizePhoneField(fields);
  const values = encodeOrThrow('players', fields, PLAYER_FIELDS);
  const db = c.env.DB;
  const before = await placementOf(db, tournamentId, p.id);
  // A team's captain stays on that team's squad: hand the captaincy on first.
  if (before.captainOf && before.member?.team_id === before.captainOf.id) {
    const teamId = teamIdOf(body);
    const status = values.registration_status === undefined ? before.status : String(values.registration_status);
    const leaves = (teamId !== undefined && teamId !== before.captainOf.id) || (status !== before.status && status !== 'pre_registered' && before.member.assignment_type !== 'auction_acquired');
    if (leaves) throw conflict(`${before.name ?? 'This player'} is the captain of ${before.captainOf.name}. Make another player captain first, then move them.`);
  }
  const plan = await placementPlan(db, tournamentId, p.id, before, {
    status: String(values.registration_status ?? before.status),
    teamId: teamIdOf(body),
    jersey: 'player_number' in values ? (values.player_number as number | null) : undefined,
  });
  const player = await updateRow<Player>(db, 'players', { col: 'id', val: p.id }, values, true, true);
  if (plan.length) await db.batch(plan);
  notify(c, player.tournament_id, 'auction', 'player');
  if (plan.length) notify(c, player.tournament_id, 'auction', 'team');
  // A player's name or photo is on the Wrapped card when they are the top signing.
  prewarmOg(c, player.tournament_id, ['wrapped']);
  return json(player);
}

/**
 * DELETE /api/players/:id. Refused while the player is in the auction ring, and when the player
 * placed bids as a captain (deleting them would lose who placed those bids: withdraw them instead).
 * Their sign-in account goes with them (the 0021 trigger), with its links and sessions; a team they
 * captained has no captain afterwards.
 */
export async function deletePlayer(c: Ctx, p: Record<string, string>): Promise<Response> {
  const { tournamentId } = await requireRowRole(c, 'players', p.id, 'admin');
  const inRing = await c.env.DB.prepare('SELECT 1 FROM auctions WHERE current_player_id = ?').bind(p.id).first();
  if (inRing) throw conflict('Player is in the auction ring. Sell or mark unsold first.');
  const bidder = await c.env.DB.prepare('SELECT pl.full_name FROM players pl JOIN bids b ON b.captain_user_id = pl.user_id WHERE pl.id = ? LIMIT 1')
    .bind(p.id)
    .first<{ full_name: string }>();
  if (bidder) throw conflict(`${bidder.full_name} placed bids in the auction as a captain: deleting them would lose who placed those bids. Set them to withdrawn instead.`);
  await c.env.DB.prepare('DELETE FROM players WHERE id = ?').bind(p.id).run();
  notify(c, tournamentId, 'auction', 'player');
  return json({ success: true });
}
