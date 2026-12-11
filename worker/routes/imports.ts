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
import { HttpError, badRequest, id, json, notFound, nowIso, readJson } from '../http';
import { MAX_PLAYERS_PER_TOURNAMENT, MAX_TEAMS_PER_TOURNAMENT } from '../limits';
import type { CsvRecord } from '../../src/lib/import/csv';
import { MAX_IMPORT_ROWS, checkPlayers, checkTeams, type ImportCheck, type RowIssue } from '../../src/lib/import/rules';
import { featuresOf } from '../../src/lib/sport/sport';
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
 * POST /api/admin/import/teams: teams + wallets + ledger rows; for every row with captain_name a
 * captain and their sign-in link (only in this response). A captain is a player (0021,
 * docs/design/CAPTAIN_AS_PLAYER.md): the tournament's player with that name (case and outer spaces
 * ignored) on no team joins the new squad as its captain (players.is_captain, assignment
 * 'captain'), else a player is created there (pre-registered, all-rounder). A same-name player
 * already on another team is refused (422 with the line). The player's sign-in account is reused or
 * made. A players CSV imported next merges into these captains instead of duplicating them.
 * `captain_email` is still validated but not stored (a captain has no profile).
 */
export async function teams(c: Ctx): Promise<Response> {
  const { tournamentId, headers, records } = await readImport(c);
  const db = c.env.DB;
  const settings = await findSettings(db, tournamentId);
  if (!settings) throw notFound('Tournament not found');
  const [existing, playersRes] = await db.batch([
    db.prepare('SELECT name, slug FROM teams WHERE tournament_id = ?').bind(tournamentId),
    db
      .prepare(
        `SELECT pl.id, pl.full_name, pl.user_id, pl.registration_status, m.team_id, t.name AS team_name,
                EXISTS (SELECT 1 FROM auctions au WHERE au.current_player_id = pl.id) AS in_ring
           FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id LEFT JOIN teams t ON t.id = m.team_id
          WHERE pl.tournament_id = ? ORDER BY pl.created_at, pl.id`,
      )
      .bind(tournamentId),
  ]);
  const check = checkTeams(headers, records, {
    existing: existing.results as { name: string; slug: string }[],
    maxTeams: settings.max_teams,
  });
  rejectIfInvalid(check);
  // The captains' players: same name on no team (the oldest), else a new one.
  type Existing = { id: string; full_name: string; user_id: string | null; registration_status: string; team_id: string | null; team_name: string | null; in_ring: number };
  const byName = new Map<string, Existing[]>();
  for (const p of playersRes.results as unknown as Existing[]) {
    const k = p.full_name.trim().toLowerCase();
    byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  const captainErrors: RowIssue[] = [];
  const taken = new Set<string>();
  const captainOf = new Map<number, Existing | null>();
  for (const row of check.rows) {
    if (!row.captain_name) continue;
    const same = (byName.get(row.captain_name.trim().toLowerCase()) ?? []).filter(p => !taken.has(p.id));
    const free = same.find(p => !p.team_id) ?? null;
    if (!free && same.length) {
      captainErrors.push({ line: row.line, field: 'captain_name', message: `${same[0].full_name} already plays for ${same[0].team_name ?? 'another team'}; a captain captains their own team` });
    } else if (free && (free.in_ring || free.registration_status === 'withdrawn')) {
      captainErrors.push({ line: row.line, field: 'captain_name', message: `${free.full_name} is ${free.in_ring ? 'in the auction ring' : 'withdrawn'}` });
    }
    if (free) taken.add(free.id);
    captainOf.set(row.line, free);
  }
  rejectIfInvalid({ rows: [], errors: captainErrors, warnings: check.warnings });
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
  const newPlayers: Record<string, unknown>[] = [];
  /** Existing players taking a squad: they leave the auction catalogue, pre-registered. */
  const fromPool: string[] = [];
  /** players.user_id for players given a new account. */
  const accounts: Array<{ id: string; user_id: string }> = [];
  const members: Record<string, unknown>[] = [];
  const captainIds: string[] = [];
  const invites: Awaited<ReturnType<typeof makeInvite>>[] = [];
  const links: Array<{ team_id: string; team_name: string; captain_user_id: string; player_id: string; display_name: string; email: string | null; url: string; expires_at: string }> = [];
  const existingPlayers = (playersRes.results as unknown[]).length;
  for (const row of check.rows) {
    const teamId = crypto.randomUUID();
    if (row.captain_name) {
      const found = captainOf.get(row.line) ?? null;
      const playerId = found?.id ?? crypto.randomUUID();
      const name = found?.full_name.trim() ?? row.captain_name.trim();
      if (!found) {
        newPlayers.push({ id: playerId, tournament_id: tournamentId, full_name: name, position: 'ALL_ROUNDER', registration_status: 'pre_registered', created_at: at, updated_at: at });
      } else if (found.registration_status === 'auction_pool') {
        fromPool.push(playerId);
      }
      let userId = found?.user_id ?? null;
      if (!userId) {
        userId = crypto.randomUUID();
        users.push({ id: userId, email: placeholderEmail(userId), password_hash: NO_PASSWORD, name, created_at: at, updated_at: at });
        accounts.push({ id: playerId, user_id: userId });
      }
      members.push({ id: crypto.randomUUID(), tournament_id: tournamentId, team_id: teamId, player_id: playerId, assignment_type: 'captain', acquisition_price: 0, assigned_at: at });
      captainIds.push(playerId);
      const invite = await makeInvite(userId, now);
      invites.push(invite);
      links.push({
        team_id: teamId,
        team_name: row.name,
        captain_user_id: userId,
        player_id: playerId,
        display_name: name,
        email: null,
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
      created_at: at,
      updated_at: at,
    });
  }
  if (existingPlayers + newPlayers.length > MAX_PLAYERS_PER_TOURNAMENT) {
    throw new HttpError(403, `A tournament can have at most ${MAX_PLAYERS_PER_TOURNAMENT} players.`, 'quota_players');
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

  // Order matters for foreign keys and the captain triggers: accounts -> teams -> players ->
  // squads -> flags -> wallets/ledger/invites.
  const ids = (list: string[]) => JSON.stringify(list);
  await db.batch([
    bulkInsert(db, 'auth_users', ['id', 'email', 'password_hash', 'name', 'created_at', 'updated_at'], users),
    bulkInsert(db, 'teams', ['id', 'tournament_id', 'name', 'slug', 'primary_color', 'secondary_color', 'created_at', 'updated_at'], teamRows),
    bulkInsert(db, 'players', ['id', 'tournament_id', 'full_name', 'position', 'registration_status', 'created_at', 'updated_at'], newPlayers),
    db
      .prepare(
        `UPDATE players SET user_id = (SELECT json_extract(value, '$.user_id') FROM json_each(?1) WHERE json_extract(value, '$.id') = players.id), updated_at = ?2
          WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1)) AND user_id IS NULL`,
      )
      .bind(JSON.stringify(accounts), at),
    db.prepare("DELETE FROM auction_players WHERE tournament_id = ? AND status <> 'sold' AND player_id IN (SELECT value FROM json_each(?))").bind(tournamentId, ids(fromPool)),
    db.prepare("UPDATE players SET registration_status = 'pre_registered', updated_at = ? WHERE id IN (SELECT value FROM json_each(?))").bind(at, ids(fromPool)),
    bulkInsert(db, 'team_members', ['id', 'tournament_id', 'team_id', 'player_id', 'assignment_type', 'acquisition_price', 'assigned_at'], members),
    db.prepare('UPDATE players SET is_captain = 1, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))').bind(at, ids(captainIds)),
    bulkInsert(db, 'team_wallets', ['id', 'tournament_id', 'team_id', 'allocated_tokens', 'spent_tokens', 'updated_at'], wallets),
    bulkInsert(db, 'token_transactions', ['id', 'tournament_id', 'team_id', 'transaction_type', 'amount', 'description', 'created_at'], ledger),
    db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify(invites.map(inviteJson))),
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
 *
 * A row named like a captain player (case and outer spaces ignored; e.g. made by a teams CSV with
 * captain_name) is MERGED into that player instead of adding a second one: position, rating and the
 * file's other details are written to the captain (empty cells keep what is there); their team and
 * registration stay (a captain stays on their squad; a different team in the file is a warning).
 */
export async function players(c: Ctx): Promise<Response> {
  const { tournamentId, headers, records } = await readImport(c);
  const db = c.env.DB;
  const settings = await findSettings(db, tournamentId);
  if (!settings) throw notFound('Tournament not found');
  const [teamsRes, namesRes, orderRes, captainsRes, sportRes] = await db.batch([
    db.prepare(
      `SELECT t.id, t.name, t.slug, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS members
         FROM teams t WHERE t.tournament_id = ?`,
    ).bind(tournamentId),
    db.prepare('SELECT full_name FROM players WHERE tournament_id = ?').bind(tournamentId),
    db.prepare('SELECT COALESCE(MAX(order_index), 0) AS n FROM auction_players WHERE tournament_id = ?').bind(tournamentId),
    db
      .prepare(
        `SELECT pl.id, pl.full_name, m.team_id, t.name AS team_name FROM players pl
           JOIN team_members m ON m.player_id = pl.id JOIN teams t ON t.id = m.team_id
          WHERE pl.tournament_id = ? AND pl.is_captain = 1`,
      )
      .bind(tournamentId),
    db.prepare('SELECT sport FROM tournaments WHERE id = ?').bind(tournamentId),
  ]);
  // Badminton: position optional, everyone pre-registered (no auction).
  const features = featuresOf((sportRes.results[0] as { sport: string | null } | undefined) ?? null);
  // Rows that are a captain already in (the first row of each captain's name): merged, not added.
  const key = (name: string) => name.trim().toLowerCase();
  const captains = new Map((captainsRes.results as { id: string; full_name: string; team_id: string; team_name: string }[]).map(p => [key(p.full_name), p]));
  const mergeLines = new Map<number, { id: string; full_name: string; team_id: string; team_name: string }>();
  for (const r of records) {
    const cap = captains.get(key(r.values.full_name ?? ''));
    if (cap && ![...mergeLines.values()].includes(cap)) mergeLines.set(r.line, cap);
  }
  const teamsCtx = teamsRes.results as { id: string; name: string; slug: string; members: number }[];
  const captainNames = new Set(captains.keys());
  const check = checkPlayers(
    headers,
    records.filter(r => !mergeLines.has(r.line)),
    {
      teams: teamsCtx,
      existingNames: (namesRes.results as { full_name: string }[]).map(r => r.full_name).filter(n => !captainNames.has(key(n))),
      maxSquadSize: settings.max_squad_size,
      features,
    },
  );
  // The merged rows: the same rules, but they never join a squad (their captain has one).
  const merged = mergeLines.size
    ? checkPlayers(headers, records.filter(r => mergeLines.has(r.line)), { teams: teamsCtx.map(t => ({ ...t, members: 0 })), existingNames: [], features })
    : { rows: [], errors: [], warnings: [] };
  const mergeWarnings: RowIssue[] = merged.rows
    .filter(r => r.team_id && r.team_id !== mergeLines.get(r.line)!.team_id)
    .map(r => ({ line: r.line, field: 'team', message: `${r.full_name} is the captain of ${mergeLines.get(r.line)!.team_name}; the team in the file is ignored` }));
  rejectIfInvalid({ rows: [], errors: [...check.errors, ...merged.errors].sort((a, b) => a.line - b.line), warnings: [...check.warnings, ...merged.warnings] });
  check.warnings.push(...merged.warnings, ...mergeWarnings);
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
  const updates = merged.rows.map(r => ({
    id: mergeLines.get(r.line)!.id,
    nickname: r.nickname,
    photo_url: r.photo_url,
    position: r.position,
    player_number: r.player_number,
    // An empty rating cell keeps the captain's rating (the rules default it to 75).
    rating: (records.find(x => x.line === r.line)?.values.rating ?? '').trim() ? r.rating : null,
    notes: r.notes,
    phone: r.phone,
  }));
  const f = (col: string) => `json_extract(u.value, '$.${col}')`;
  await db.batch([
    db
      .prepare(
        `UPDATE players SET
            nickname = COALESCE((SELECT ${f('nickname')} FROM json_each(?1) u WHERE ${f('id')} = players.id), nickname),
            photo_url = COALESCE((SELECT ${f('photo_url')} FROM json_each(?1) u WHERE ${f('id')} = players.id), photo_url),
            position = COALESCE((SELECT ${f('position')} FROM json_each(?1) u WHERE ${f('id')} = players.id), position),
            player_number = COALESCE((SELECT ${f('player_number')} FROM json_each(?1) u WHERE ${f('id')} = players.id), player_number),
            rating = COALESCE((SELECT ${f('rating')} FROM json_each(?1) u WHERE ${f('id')} = players.id), rating),
            notes = COALESCE((SELECT ${f('notes')} FROM json_each(?1) u WHERE ${f('id')} = players.id), notes),
            phone = COALESCE((SELECT ${f('phone')} FROM json_each(?1) u WHERE ${f('id')} = players.id), phone),
            updated_at = ?2
          WHERE id IN (SELECT ${f('id')} FROM json_each(?1) u)`,
      )
      .bind(JSON.stringify(updates), at),
    bulkInsert(
      db,
      'players',
      ['id', 'tournament_id', 'full_name', 'nickname', 'photo_url', 'position', 'player_number', 'rating', 'notes', 'registration_status', 'phone', 'created_at', 'updated_at'],
      playerRows,
    ),
    bulkInsert(db, 'auction_players', ['id', 'tournament_id', 'player_id', 'order_index', 'status', 'starting_bid'], catalogue),
    bulkInsert(db, 'team_members', ['id', 'tournament_id', 'team_id', 'player_id', 'assignment_type', 'acquisition_price', 'jersey_number', 'assigned_at'], members),
  ]);
  notify(c, tournamentId, 'auction', 'import');
  return json(
    { created: playerRows.length, merged: updates.length, auction_pool: catalogue.length, pre_registered: playerRows.length - catalogue.length, warnings: check.warnings },
    201,
  );
}
