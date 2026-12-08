/**
 * Admin CSV imports, all-or-nothing:
 *
 *   POST /api/admin/import/teams    {tournament_id, headers, records}
 *   POST /api/admin/import/players  {tournament_id, headers, records}
 *
 * The browser parses the CSV (RFC 4180) and sends the records; the Worker re-validates
 * every row with the same rules (src/lib/import/rules.ts) against the live database and,
 * if there is no error, writes everything in one D1 batch (a single transaction). Rows go
 * in through `INSERT ... SELECT ... FROM json_each(?)`: one bound JSON parameter per
 * table, so an import is a handful of statements whatever its size (D1 allows 100 bound
 * parameters per statement and 50 queries per invocation on Workers Free).
 * Errors come back as 422 {error, details: {errors, warnings}} with CSV line numbers.
 */
import { INSERT_INVITES_SQL, NO_PASSWORD, inviteJson, inviteUrl, makeInvite, placeholderEmail } from '../auth/invite';
import { notify, requireTournamentRole, requireUser, type Ctx } from '../context';
import { findSettings } from '../db/queries';
import { RECONCILE_SQL } from '../db/captainLink';
import { HttpError, badRequest, id, json, notFound, nowIso, readJson } from '../http';
import { MAX_PLAYERS_PER_TOURNAMENT, MAX_TEAMS_PER_TOURNAMENT } from '../limits';
import type { CsvRecord } from '../../src/lib/import/csv';
import { MAX_IMPORT_ROWS, checkPlayers, checkTeams, type ImportCheck } from '../../src/lib/import/rules';
import { prewarmOg } from '../og/prewarm';

const MAX_BODY = 1024 * 1024;

/** Insert rows of one table from a JSON array bound as the single parameter. */
function bulkInsert(db: D1Database, table: string, columns: string[], rows: Record<string, unknown>[]): D1PreparedStatement {
  const select = columns.map(c => `json_extract(value, '$.${c}')`).join(', ');
  return db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) SELECT ${select} FROM json_each(?)`).bind(JSON.stringify(rows));
}

/** Signed-in owner / co-admin of the body's tournament_id (401 before 403), then the parsed import. */
async function readImport(c: Ctx): Promise<{ tournamentId: string; headers: string[]; records: CsvRecord[] }> {
  requireUser(c);
  const body = await readJson(c.request, MAX_BODY);
  const tournamentId = id(body, 'tournament_id')!;
  requireTournamentRole(c, tournamentId, 'admin');
  const { headers, records } = body as { headers?: unknown; records?: unknown };
  if (!Array.isArray(headers) || headers.length > 50 || !headers.every(h => typeof h === 'string' && h.length <= 60)) {
    throw badRequest('headers must be an array of column names');
  }
  if (!Array.isArray(records)) throw badRequest('records must be an array');
  if (records.length > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} rows per import`);
  const clean: CsvRecord[] = records.map((r, i) => {
    const rec = r as { line?: unknown; values?: unknown };
    if (!rec || typeof rec !== 'object' || !rec.values || typeof rec.values !== 'object' || Array.isArray(rec.values)) {
      throw badRequest(`records[${i}] is not a row`);
    }
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(rec.values as Record<string, unknown>)) {
      if (typeof v !== 'string' || v.length > 2000) throw badRequest(`records[${i}].${k} must be text`);
      values[k] = v;
    }
    return { line: typeof rec.line === 'number' && Number.isInteger(rec.line) ? rec.line : i + 2, values };
  });
  return { tournamentId, headers: headers as string[], records: clean };
}

function rejectIfInvalid<T>(check: ImportCheck<T>): void {
  if (check.errors.length) {
    const n = check.errors.length;
    throw new HttpError(422, `${n} problem${n === 1 ? '' : 's'} in the file; nothing was imported.`, 'invalid_import', {
      errors: check.errors,
      warnings: check.warnings,
    });
  }
}

/**
 * POST /api/admin/import/teams: teams + wallets + ledger rows; a captain (no password) and
 * an invite link for every row with captain_name. The links are only in this response.
 */
export async function teams(c: Ctx): Promise<Response> {
  const { tournamentId, headers, records } = await readImport(c);
  const db = c.env.DB;
  const settings = await findSettings(db, tournamentId);
  if (!settings) throw notFound('Tournament not found');
  const emails = records.map(r => (r.values.captain_email ?? '').trim().toLowerCase()).filter(Boolean);
  const [existing, taken] = await db.batch([
    db.prepare('SELECT name, slug FROM teams WHERE tournament_id = ?').bind(tournamentId),
    // Captain emails are contact details scoped to this tournament (the sign-in email of a
    // captain account is always a placeholder), so only this tournament's captains can clash.
    db
      .prepare(
        `SELECT email FROM profiles WHERE role = 'captain' AND tournament_id = ? AND email IN (SELECT value FROM json_each(?))`,
      )
      .bind(tournamentId, JSON.stringify(emails)),
  ]);
  const check = checkTeams(headers, records, {
    existing: existing.results as { name: string; slug: string }[],
    existingEmails: (taken.results as { email: string }[]).map(r => r.email),
    maxTeams: settings.max_teams,
  });
  rejectIfInvalid(check);
  const existingTeams = existing.results.length;
  if (existingTeams + check.rows.length > MAX_TEAMS_PER_TOURNAMENT) {
    throw new HttpError(
      403,
      `A tournament can have at most ${MAX_TEAMS_PER_TOURNAMENT} teams (${existingTeams} already, ${check.rows.length} in the file).`,
      'quota_teams',
    );
  }

  const now = new Date();
  const at = now.toISOString();
  const budget = settings.token_budget_per_team;
  const teamRows: Record<string, unknown>[] = [];
  const users: Record<string, unknown>[] = [];
  const profiles: Record<string, unknown>[] = [];
  const invites: Awaited<ReturnType<typeof makeInvite>>[] = [];
  const links: Array<{ team_id: string; team_name: string; captain_user_id: string; display_name: string; email: string | null; url: string; expires_at: string }> = [];
  for (const row of check.rows) {
    const teamId = crypto.randomUUID();
    let captainId: string | null = null;
    if (row.captain_name) {
      captainId = crypto.randomUUID();
      users.push({ id: captainId, email: placeholderEmail(captainId), password_hash: NO_PASSWORD, created_at: at, updated_at: at });
      profiles.push({ id: captainId, display_name: row.captain_name, email: row.captain_email, role: 'captain', tournament_id: tournamentId, created_at: at, updated_at: at });
      const invite = await makeInvite(captainId, now);
      invites.push(invite);
      links.push({
        team_id: teamId,
        team_name: row.name,
        captain_user_id: captainId,
        display_name: row.captain_name,
        email: row.captain_email,
        url: inviteUrl(c.url.origin, invite.token),
        expires_at: invite.expiresAt,
      });
    }
    teamRows.push({
      id: teamId,
      tournament_id: tournamentId,
      name: row.name,
      slug: row.slug,
      primary_color: row.primary_color,
      secondary_color: row.secondary_color,
      captain_user_id: captainId,
      created_at: at,
      updated_at: at,
    });
  }
  const wallets = teamRows.map(t => ({ id: crypto.randomUUID(), tournament_id: tournamentId, team_id: t.id, allocated_tokens: budget, spent_tokens: 0, updated_at: at }));
  const ledger = teamRows.map(t => ({
    id: crypto.randomUUID(),
    tournament_id: tournamentId,
    team_id: t.id,
    transaction_type: 'initial_allocation',
    amount: budget,
    description: 'Initial token budget',
    created_at: at,
  }));

  // Order matters for foreign keys: accounts -> profiles -> teams -> wallets/ledger/invites.
  await db.batch([
    bulkInsert(db, 'auth_users', ['id', 'email', 'password_hash', 'created_at', 'updated_at'], users),
    bulkInsert(db, 'profiles', ['id', 'display_name', 'email', 'role', 'tournament_id', 'created_at', 'updated_at'], profiles),
    bulkInsert(db, 'teams', ['id', 'tournament_id', 'name', 'slug', 'primary_color', 'secondary_color', 'captain_user_id', 'created_at', 'updated_at'], teamRows),
    bulkInsert(db, 'team_wallets', ['id', 'tournament_id', 'team_id', 'allocated_tokens', 'spent_tokens', 'updated_at'], wallets),
    bulkInsert(db, 'token_transactions', ['id', 'tournament_id', 'team_id', 'transaction_type', 'amount', 'description', 'created_at'], ledger),
    db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify(invites.map(inviteJson))),
    // A captain is a player (0020): each new captain is linked to the player of the same name, if
    // the players are already in. No player is created here, so a players CSV imported next does
    // not duplicate the captains; it links them instead (below).
    ...RECONCILE_SQL.map(sql => db.prepare(sql).bind(tournamentId)),
  ]);
  notify(c, tournamentId, 'auction', 'import');
  prewarmOg(c, tournamentId);
  return json(
    {
      created: teamRows.length,
      captains: links.length,
      teams: teamRows.map(t => ({ id: t.id, name: t.name, slug: t.slug })),
      invites: links,
      warnings: check.warnings,
    },
    201,
  );
}

/**
 * POST /api/admin/import/players: players; auction-pool players join the auction catalogue
 * after the existing ones, in CSV order; pre-registered players with a team join its squad.
 */
export async function players(c: Ctx): Promise<Response> {
  const { tournamentId, headers, records } = await readImport(c);
  const db = c.env.DB;
  const settings = await findSettings(db, tournamentId);
  if (!settings) throw notFound('Tournament not found');
  const [teamsRes, namesRes, orderRes] = await db.batch([
    db.prepare(
      `SELECT t.id, t.name, t.slug, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS members
         FROM teams t WHERE t.tournament_id = ?`,
    ).bind(tournamentId),
    db.prepare('SELECT full_name FROM players WHERE tournament_id = ?').bind(tournamentId),
    db.prepare('SELECT COALESCE(MAX(order_index), 0) AS n FROM auction_players WHERE tournament_id = ?').bind(tournamentId),
  ]);
  const check = checkPlayers(headers, records, {
    teams: teamsRes.results as { id: string; name: string; slug: string; members: number }[],
    existingNames: (namesRes.results as { full_name: string }[]).map(r => r.full_name),
    maxSquadSize: settings.max_squad_size,
  });
  rejectIfInvalid(check);
  const existingPlayers = namesRes.results.length;
  if (existingPlayers + check.rows.length > MAX_PLAYERS_PER_TOURNAMENT) {
    throw new HttpError(
      403,
      `A tournament can have at most ${MAX_PLAYERS_PER_TOURNAMENT} players (${existingPlayers} already, ${check.rows.length} in the file).`,
      'quota_players',
    );
  }

  const at = nowIso();
  let order = (orderRes.results[0] as { n: number } | undefined)?.n ?? 0;
  const playerRows: Record<string, unknown>[] = [];
  const catalogue: Record<string, unknown>[] = [];
  const members: Record<string, unknown>[] = [];
  for (const row of check.rows) {
    const playerId = crypto.randomUUID();
    playerRows.push({
      id: playerId,
      tournament_id: tournamentId,
      full_name: row.full_name,
      nickname: row.nickname,
      photo_url: row.photo_url,
      position: row.position,
      player_number: row.player_number,
      rating: row.rating,
      notes: row.notes,
      registration_status: row.registration_status,
      phone: row.phone,
      created_at: at,
      updated_at: at,
    });
    if (row.registration_status === 'auction_pool') {
      catalogue.push({
        id: crypto.randomUUID(),
        tournament_id: tournamentId,
        player_id: playerId,
        order_index: ++order,
        status: 'upcoming',
        starting_bid: row.starting_bid ?? settings.min_starting_bid,
      });
    } else if (row.team_id) {
      members.push({
        id: crypto.randomUUID(),
        tournament_id: tournamentId,
        team_id: row.team_id,
        player_id: playerId,
        assignment_type: 'pre_registered',
        acquisition_price: 0,
        jersey_number: row.player_number,
        assigned_at: at,
      });
    }
  }
  await db.batch([
    bulkInsert(
      db,
      'players',
      ['id', 'tournament_id', 'full_name', 'nickname', 'photo_url', 'position', 'player_number', 'rating', 'notes', 'registration_status', 'phone', 'created_at', 'updated_at'],
      playerRows,
    ),
    bulkInsert(db, 'auction_players', ['id', 'tournament_id', 'player_id', 'order_index', 'status', 'starting_bid'], catalogue),
    bulkInsert(db, 'team_members', ['id', 'tournament_id', 'team_id', 'player_id', 'assignment_type', 'acquisition_price', 'jersey_number', 'assigned_at'], members),
    // Team captains not linked to a player yet get the imported player with their name (0020).
    ...RECONCILE_SQL.map(sql => db.prepare(sql).bind(tournamentId)),
  ]);
  notify(c, tournamentId, 'auction', 'import');
  return json({ created: playerRows.length, auction_pool: catalogue.length, pre_registered: playerRows.length - catalogue.length, warnings: check.warnings }, 201);
}
