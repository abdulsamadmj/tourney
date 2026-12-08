/**
 * Captains and their sign-in links (the tournament's owner and co-admins only).
 *
 *   GET    /api/admin/captains?tournament_id=     the tournament's captain players, team and link status
 *   POST   /api/admin/captains                    {team_id, display_name, phone?} -> captain + sign-in link
 *                                                 (the same-name player, or a new one on the team)
 *   POST   /api/players/:id/captain               {team_id?} make this player their team's captain
 *   PATCH  /api/admin/captains/:id                {phone} the captain's WhatsApp number (null or '' clears it)
 *   POST   /api/admin/captains/:id/invite         regenerate: revokes the old link(s), returns a new one
 *   POST   /api/admin/captains/:id/invite/share   one more link, nobody signed out (auction console share button)
 *   DELETE /api/admin/captains/:id/invite         revoke (the link stops working, its sessions end)
 *   POST   /api/admin/invites/regenerate          {tournament_id} new links for every captain (CSV export)
 *
 * A captain is a player, and only a player (migration 0021, docs/design/CAPTAIN_AS_PLAYER.md):
 * the player row flagged players.is_captain on their team's squad. There is no captain table, no
 * captain profile and no teams.captain_user_id. A captain signs in with their player's account
 * (players.user_id: an auth_users row, a credential only, with its invites and sessions), the same
 * account a non-captain player signs in with (worker/routes/players.ts). Making a player captain
 * never makes a second account: theirs is reused, or one is made for them.
 *
 * `:id` on the routes below is the captain's account id (GET's `id`, a Team's derived
 * `captain_user_id`) or their player id. Routes answer 404 when the caller does not manage the
 * captain's tournament, so ids of other tournaments cannot be probed.
 *
 * Changing a team's captain never deletes an account and never revokes a link: the old captain is
 * a player again (Actor role 'player': their link keeps signing them in, to their player page; it
 * no longer bids or sees squad phones). Revoke it on the Players page if it should stop.
 *
 * Links are shown once: only their SHA-256 is stored, so a lost link is regenerated, not looked up.
 * A captain's number is their player's phone (private: worker/schema.ts PRIVATE_COLUMNS); only these
 * admin routes and GET /api/captains (also admin-only) return it.
 */
import { INSERT_INVITES_SQL, inviteJson, inviteState, inviteUrl, makeInvite, type InviteRow, type NewInvite } from '../auth/invite';
import { notify, requireRowRole, requireTournamentRole, requireUser, roleAtLeast, tournamentRole, type Ctx } from '../context';
import { HttpError, badRequest, conflict, id, json, notFound, nowIso, readJson, str } from '../http';
import { EMAIL_RE } from './auth';
import { queryTournamentId } from './tournaments';
import { normalizePhone } from '../../src/lib/phone';
import { setCaptainStatements, teamCaptainPlayerSql } from '../db/captains';
import { MAX_PLAYERS_PER_TOURNAMENT } from '../limits';
import { newAccountStatements } from './players';

export interface InviteLink {
  /** The captain's sign-in account. */
  captain_user_id: string;
  /** The captain's player. */
  player_id?: string | null;
  display_name: string;
  /** Always null: a captain has no email on file (0021: no captain profile). Kept for the API shape. */
  email: string | null;
  team_id: string | null;
  team_name: string | null;
  url: string;
  expires_at: string;
}

/** Revoke an account's open links and end the sessions they opened. */
function revokeStatements(db: D1Database, userIds: string[], now: string): D1PreparedStatement[] {
  const ids = JSON.stringify(userIds);
  return [
    db.prepare(`UPDATE invites SET revoked_at = ? WHERE revoked_at IS NULL AND user_id IN (SELECT value FROM json_each(?))`).bind(now, ids),
    db.prepare(`DELETE FROM sessions WHERE invite_id IS NOT NULL AND user_id IN (SELECT value FROM json_each(?))`).bind(ids),
  ];
}

const insertInvites = (db: D1Database, invites: NewInvite[]) => db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify(invites.map(inviteJson)));

/** A captain as the routes answer them (the shape of the old captain profile list, from the player). */
interface CaptainRow {
  /** The sign-in account, or the player id while the player has none. */
  id: string;
  user_id: string | null;
  display_name: string;
  email: null;
  phone: string | null;
  player_id: string;
  team_id: string;
  team_name: string;
  team_slug: string;
}

/** Captain players of tournament ?1 (with team), `extra` narrows (binds from ?2). */
const captainsSql = (extra = '') => `SELECT COALESCE(pl.user_id, pl.id) AS id, pl.user_id, pl.full_name AS display_name, NULL AS email, pl.phone,
        pl.id AS player_id, t.id AS team_id, t.name AS team_name, t.slug AS team_slug
   FROM players pl JOIN team_members m ON m.player_id = pl.id JOIN teams t ON t.id = m.team_id
  WHERE pl.tournament_id = ?1 AND pl.is_captain = 1 ${extra}
  ORDER BY t.name, pl.full_name`;

/** GET /api/admin/captains?tournament_id=: the tournament's captains, their team, latest link and active sessions. */
export async function list(c: Ctx): Promise<Response> {
  requireUser(c);
  const tournamentId = queryTournamentId(c);
  requireTournamentRole(c, tournamentId, 'admin');
  const db = c.env.DB;
  const now = nowIso();
  const accounts = `SELECT user_id FROM players WHERE tournament_id = ?1 AND is_captain = 1 AND user_id IS NOT NULL`;
  const [captains, invites, sessions] = await db.batch([
    db.prepare(captainsSql()).bind(tournamentId),
    db
      .prepare(
        `SELECT i.id, i.user_id, i.created_at, i.expires_at, i.revoked_at, i.last_used_at, i.use_count
           FROM invites i WHERE i.user_id IN (${accounts}) ORDER BY i.created_at DESC`,
      )
      .bind(tournamentId),
    db.prepare(`SELECT s.user_id, COUNT(*) AS n FROM sessions s WHERE s.user_id IN (${accounts}) AND s.expires_at > ?2 GROUP BY s.user_id`).bind(tournamentId, now),
  ]);
  const latest = new Map<string, InviteRow>();
  for (const i of invites.results as unknown as InviteRow[]) if (!latest.has(i.user_id)) latest.set(i.user_id, i);
  const sessionCount = new Map((sessions.results as { user_id: string; n: number }[]).map(r => [r.user_id, r.n]));
  const at = Date.now();
  return json(
    (captains.results as unknown as CaptainRow[]).map(({ user_id, ...r }) => {
      const inv = user_id ? latest.get(user_id) : undefined;
      return {
        ...r,
        active_sessions: user_id ? (sessionCount.get(user_id) ?? 0) : 0,
        invite: inv
          ? {
              id: inv.id,
              state: inviteState(inv, at),
              created_at: inv.created_at,
              expires_at: inv.expires_at,
              revoked_at: inv.revoked_at,
              last_used_at: inv.last_used_at,
              use_count: inv.use_count,
            }
          : null,
      };
    }),
  );
}

/** `phone` of a body normalised (src/lib/phone.ts): undefined when not sent; 400 when not a phone number. */
function bodyPhone(body: Record<string, unknown>): string | null | undefined {
  if (!('phone' in body) || body.phone === undefined) return undefined;
  const r = normalizePhone(body.phone);
  if (!r.ok) throw badRequest(`phone ${r.error}`, [{ field: 'phone', message: r.error }]);
  return r.value;
}

/** A player as the captain routes need it: squad team, auction catalogue state, account, flag. */
export interface CaptainCandidate {
  id: string;
  tournament_id: string;
  full_name: string;
  user_id: string | null;
  is_captain: number;
  registration_status: string;
  team_id: string | null;
  team_name: string | null;
  pool_status: string | null;
  in_ring: number;
}

export const CANDIDATE_SELECT = `SELECT pl.id, pl.tournament_id, pl.full_name, pl.user_id, pl.is_captain, pl.registration_status,
        m.team_id, mt.name AS team_name, a.status AS pool_status,
        EXISTS (SELECT 1 FROM auctions au WHERE au.current_player_id = pl.id) AS in_ring
   FROM players pl
   LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
   LEFT JOIN teams mt ON mt.id = m.team_id
   LEFT JOIN auction_players a ON a.player_id = pl.id AND a.tournament_id = pl.tournament_id`;

export interface CaptainTeam {
  id: string;
  name: string;
  tournament_id: string;
  /** The current captain player (derived from the flag), or null. */
  captain_player_id: string | null;
  /** That player's account, or null. */
  captain_user_id: string | null;
}

export const CAPTAIN_TEAM_SELECT = `SELECT t.id, t.name, t.tournament_id, ${teamCaptainPlayerSql('t')} AS captain_player_id,
        (SELECT cp.user_id FROM players cp WHERE cp.id = ${teamCaptainPlayerSql('t')}) AS captain_user_id
   FROM teams t`;

/**
 * A statement that aborts the whole D1 batch (a NOT NULL violation, "guard failed") when `when` holds:
 * D1 batches are transactions, so a lost race undoes every write of the batch instead of leaving
 * half of them. `when` is a WHERE clause on teams / players with its binds.
 */
export function abortWhen(db: D1Database, table: 'teams' | 'players', when: string, ...binds: unknown[]): D1PreparedStatement {
  const col = table === 'teams' ? 'name' : 'full_name';
  return db.prepare(`UPDATE ${table} SET ${col} = NULL WHERE ${when}`).bind(...binds);
}
export const isGuardAbort = (e: unknown) => /NOT NULL constraint failed: (teams\.name|players\.full_name)|captain_not_on_squad|team_has_captain/i.test(String(e));

export interface CaptainPlan {
  statements: D1PreparedStatement[];
  /** The captain's sign-in account (existing, or made by these statements). */
  userId: string;
  createdAccount: boolean;
  /** The team's previous captain player, if another. */
  previousCaptainPlayerId: string | null;
  previousCaptainUserId: string | null;
}

/**
 * The writes that make `player` the captain of `team` (one D1 batch, all or nothing):
 * - the player must be on that team's squad, or on no team: then they join it (assignment_type
 *   'captain', price 0, within max_squad_size), leaving the auction catalogue if they were in the
 *   pool (as Assign to team does; refused while they are in the ring). Withdrawn players and
 *   players on another team are refused (409);
 * - their sign-in account is players.user_id, or a new one (no password; no link yet: share one
 *   from the Teams, Captains or Players page);
 * - the team's previous captain is unflagged, this player flagged (players.is_captain).
 * `phone` (undefined = leave) sets the player's number.
 */
export async function captainPlan(
  db: D1Database,
  player: CaptainCandidate,
  team: CaptainTeam,
  o: { phone?: string | null; now: string; requireFreeTeam?: boolean },
): Promise<CaptainPlan> {
  const T = team.tournament_id;
  if (player.tournament_id !== T) throw badRequest('That team is not in this tournament.');
  if (player.team_id && player.team_id !== team.id) {
    throw conflict(`${player.full_name} plays for ${player.team_name ?? 'another team'}. A captain captains their own team.`);
  }
  const out: D1PreparedStatement[] = [];
  if (!player.team_id) {
    if (player.registration_status === 'withdrawn') throw conflict(`${player.full_name} is withdrawn. Set them back to pre-registered first.`);
    if (player.in_ring || player.pool_status === 'in_ring') throw conflict(`${player.full_name} is in the auction ring. Sell or mark unsold first.`);
    const room = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM team_members m WHERE m.team_id = ?1) AS n,
                (SELECT max_squad_size FROM tournament_settings WHERE tournament_id = ?2) AS cap`,
      )
      .bind(team.id, T)
      .first<{ n: number; cap: number | null }>();
    if (room?.cap && room.n + 1 > room.cap) throw conflict(`${team.name} already has ${room.n} players (max_squad_size is ${room.cap}).`);
    if (player.registration_status === 'auction_pool') {
      out.push(
        db.prepare("DELETE FROM auction_players WHERE tournament_id = ? AND player_id = ? AND status <> 'sold'").bind(T, player.id),
        db.prepare("UPDATE players SET registration_status = 'pre_registered', updated_at = ? WHERE id = ?").bind(o.now, player.id),
      );
    }
    out.push(
      db
        .prepare(
          `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at)
           VALUES (?, ?, ?, ?, 'captain', 0, (SELECT player_number FROM players WHERE id = ?), ?)`,
        )
        .bind(crypto.randomUUID(), T, team.id, player.id, player.id, o.now),
    );
  }

  // The account: the player's own, else a new one (a credential only).
  let userId = player.user_id;
  const createdAccount = !userId;
  if (!userId) {
    userId = crypto.randomUUID();
    out.push(...newAccountStatements(db, userId, player, o.now));
  }
  if (o.phone !== undefined) out.push(db.prepare('UPDATE players SET phone = ?, updated_at = ? WHERE id = ?').bind(o.phone, o.now, player.id));
  // Create (by name) only fills a team with no captain: lost a race with another admin -> abort.
  if (o.requireFreeTeam) {
    out.push(
      abortWhen(
        db,
        'teams',
        'id = ?1 AND EXISTS (SELECT 1 FROM team_members m JOIN players p ON p.id = m.player_id WHERE m.team_id = ?1 AND p.is_captain = 1 AND p.id <> ?2)',
        team.id,
        player.id,
      ),
    );
  }
  out.push(...setCaptainStatements(db, team.id, player.id, o.now));
  const previous = team.captain_player_id && team.captain_player_id !== player.id ? team.captain_player_id : null;
  return { statements: out, userId, createdAccount, previousCaptainPlayerId: previous, previousCaptainUserId: previous ? team.captain_user_id : null };
}

/**
 * POST /api/admin/captains {team_id, display_name, phone?}: the team's captain by name, with a
 * sign-in link (shown once). The player of this tournament with that name (case and outer spaces
 * ignored) on this team, else on no team, becomes the captain (joining the squad if needed, see
 * captainPlan); with none, a player is added to the team (pre-registered, all-rounder). A same-name
 * player on another team is refused (409) rather than duplicated. `phone` becomes the player's
 * number. `email` is still accepted (validated) but not stored: a captain has no profile.
 */
export async function create(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request, 4096);
  const teamId = id(body, 'team_id')!;
  const displayName = (str(body, 'display_name', { required: true, max: 120 }) ?? '').trim();
  if (!displayName) throw badRequest('display_name is required');
  const rawEmail = (str(body, 'email', { max: 254 }) ?? '').trim().toLowerCase();
  if (rawEmail && !EMAIL_RE.test(rawEmail)) throw badRequest('Enter a valid email address.');
  const phone = bodyPhone(body);

  const db = c.env.DB;
  const team = await db.prepare(`${CAPTAIN_TEAM_SELECT} WHERE t.id = ?`).bind(teamId).first<CaptainTeam>();
  if (!team) throw notFound('Team not found');
  requireTournamentRole(c, team.tournament_id, 'admin');
  if (team.captain_player_id) throw conflict(`Team "${team.name}" already has a captain.`);

  // The captain's player: same name on this team, else on no team.
  const { results: sameName } = await db
    .prepare(
      `${CANDIDATE_SELECT}
        WHERE pl.tournament_id = ?1 AND lower(trim(pl.full_name)) = lower(?2)
        ORDER BY CASE WHEN m.team_id = ?3 THEN 0 WHEN m.team_id IS NULL THEN 1 ELSE 2 END, pl.created_at, pl.id`,
    )
    .bind(team.tournament_id, displayName, team.id)
    .all<CaptainCandidate>();
  const now = nowIso();
  let player = sameName.find(p => !p.team_id || p.team_id === team.id) ?? null;
  const statements: D1PreparedStatement[] = [];
  if (!player && sameName.length) {
    throw conflict(`A player called ${sameName[0].full_name} plays for ${sameName[0].team_name ?? 'another team'}. Make them captain of their own team on the Players page, or give this captain a different name.`);
  }
  if (!player) {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM players WHERE tournament_id = ?').bind(team.tournament_id).first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_PLAYERS_PER_TOURNAMENT) {
      throw new HttpError(403, `A tournament can have at most ${MAX_PLAYERS_PER_TOURNAMENT} players.`, 'quota_players');
    }
    const playerId = crypto.randomUUID();
    statements.push(
      db
        .prepare(
          `INSERT INTO players (id, tournament_id, full_name, position, registration_status, phone, created_at, updated_at)
           VALUES (?, ?, ?, 'ALL_ROUNDER', 'pre_registered', ?, ?, ?)`,
        )
        .bind(playerId, team.tournament_id, displayName, phone ?? null, now, now),
    );
    player = { id: playerId, tournament_id: team.tournament_id, full_name: displayName, user_id: null, is_captain: 0, registration_status: 'pre_registered', team_id: null, team_name: null, pool_status: null, in_ring: 0 };
  }

  const plan = await captainPlan(db, player, team, { phone, now, requireFreeTeam: true });
  const invite = await makeInvite(plan.userId);
  try {
    await db.batch([...statements, ...plan.statements, insertInvites(db, [invite])]);
  } catch (e) {
    if (isGuardAbort(e)) throw conflict(`Team "${team.name}" already has a captain.`);
    throw e;
  }
  notify(c, team.tournament_id, 'auction', 'captain');
  const link: InviteLink = {
    captain_user_id: plan.userId,
    player_id: player.id,
    display_name: player.full_name.trim(),
    email: null,
    team_id: team.id,
    team_name: team.name,
    url: inviteUrl(c.url.origin, invite.token),
    expires_at: invite.expiresAt,
  };
  return json(link, 201);
}

/**
 * POST /api/players/:id/captain {team_id?}: this player becomes the captain of their team (the
 * tournament's owner / co-admins). `team_id` defaults to the player's squad; a player on no team
 * names the team and joins its squad (captainPlan has the rules). Their sign-in account is reused
 * or made; the team's previous captain is a player again (account and links kept).
 * No sign-in link is made here: share one from the Teams page (captains.share) when needed.
 */
export async function makeCaptain(c: Ctx, p: Record<string, string>): Promise<Response> {
  const { tournamentId } = await requireRowRole(c, 'players', p.id, 'admin');
  const body = await readJson(c.request, 1024);
  const db = c.env.DB;
  const player = await db.prepare(`${CANDIDATE_SELECT} WHERE pl.id = ?`).bind(p.id).first<CaptainCandidate>();
  if (!player) throw notFound('Player not found');
  const teamId = (body.team_id === undefined || body.team_id === null || body.team_id === '' ? null : id(body, 'team_id')) ?? player.team_id;
  if (!teamId) throw badRequest(`${player.full_name} is on no team: send team_id.`);
  const team = await db.prepare(`${CAPTAIN_TEAM_SELECT} WHERE t.id = ? AND t.tournament_id = ?`).bind(teamId, tournamentId).first<CaptainTeam>();
  if (!team) throw badRequest('That team is not in this tournament.');
  const now = nowIso();
  if (team.captain_player_id === player.id && player.user_id) {
    return json({ captain_user_id: player.user_id, player_id: player.id, team_id: team.id, team_name: team.name, created_account: false, converted_player_login: false, previous_captain_user_id: null, previous_captain_player_id: null });
  }
  const plan = await captainPlan(db, player, team, { now });
  try {
    await db.batch(plan.statements);
  } catch (e) {
    if (isGuardAbort(e)) throw conflict(`${player.full_name} was changed by someone else meanwhile. Reload and try again.`);
    throw e;
  }
  notify(c, tournamentId, 'auction', 'captain');
  notify(c, tournamentId, 'auction', 'team');
  return json({
    captain_user_id: plan.userId,
    player_id: player.id,
    team_id: team.id,
    team_name: team.name,
    created_account: plan.createdAccount,
    // Kept for the API shape: a player's login is their only account, so nothing is ever converted.
    converted_player_login: false,
    previous_captain_user_id: plan.previousCaptainUserId,
    previous_captain_player_id: plan.previousCaptainPlayerId,
  });
}

/**
 * A captain of a tournament the caller manages (owner / co-admin), by account id or player id.
 * 401 when signed out; 404 when there is no such captain or it belongs to another tournament.
 */
async function managedCaptain(c: Ctx, key: string): Promise<CaptainRow & { tournament_id: string }> {
  requireUser(c);
  const row = await c.env.DB.prepare(
    `SELECT COALESCE(pl.user_id, pl.id) AS id, pl.user_id, pl.full_name AS display_name, NULL AS email, pl.phone,
            pl.id AS player_id, t.id AS team_id, t.name AS team_name, t.slug AS team_slug, pl.tournament_id
       FROM players pl JOIN team_members m ON m.player_id = pl.id JOIN teams t ON t.id = m.team_id
      WHERE (pl.user_id = ?1 OR pl.id = ?1) AND pl.is_captain = 1
      LIMIT 1`,
  )
    .bind(key)
    .first<CaptainRow & { tournament_id: string }>();
  if (!row || !roleAtLeast(tournamentRole(c, row.tournament_id), 'admin')) throw notFound('Captain not found');
  requireTournamentRole(c, row.tournament_id, 'admin'); // 403 tournament_disabled
  return row;
}

/** The captain's account, made now if their player has none yet (the account was deleted, or a copied tournament). */
async function captainAccount(c: Ctx, captain: CaptainRow): Promise<string> {
  if (captain.user_id) return captain.user_id;
  const db = c.env.DB;
  const userId = crypto.randomUUID();
  const now = nowIso();
  try {
    await db.batch(newAccountStatements(db, userId, { id: captain.player_id, full_name: captain.display_name }, now));
  } catch (e) {
    if (isGuardAbort(e)) throw new HttpError(409, 'The captain changed while making the link. Try again.', 'conflict');
    throw e;
  }
  return userId;
}

const linkOf = (c: Ctx, captain: CaptainRow, userId: string, invite: NewInvite & { token: string }): InviteLink => ({
  captain_user_id: userId,
  player_id: captain.player_id,
  display_name: captain.display_name,
  email: null,
  team_id: captain.team_id,
  team_name: captain.team_name,
  url: inviteUrl(c.url.origin, invite.token),
  expires_at: invite.expiresAt,
});

/**
 * PATCH /api/admin/captains/:id {phone}: the captain's WhatsApp number, normalised; null or ''
 * clears it. One number: the player's (the same column the Players page edits). Answers the captain
 * as GET /api/admin/captains lists them (without the link status).
 */
export async function update(c: Ctx, p: Record<string, string>): Promise<Response> {
  const { tournament_id: _, user_id: __, ...captain } = await managedCaptain(c, p.id);
  const body = await readJson(c.request, 1024);
  const phone = bodyPhone(body);
  if (phone === undefined) throw badRequest('Nothing to update: send phone.');
  await c.env.DB.prepare('UPDATE players SET phone = ?, updated_at = ? WHERE id = ?').bind(phone, nowIso(), captain.player_id).run();
  return json({ ...captain, phone });
}

/** POST /api/admin/captains/:id/invite: new link; the previous one stops working. */
export async function regenerate(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  const userId = await captainAccount(c, captain);
  const db = c.env.DB;
  const invite = await makeInvite(userId);
  await db.batch([...revokeStatements(db, [userId], invite.createdAt), insertInvites(db, [invite])]);
  return json(linkOf(c, captain, userId, invite), 201);
}

/** Active links a captain may hold at once; sharing past this retires the oldest (sessions stay). */
export const MAX_SHARED_LINKS = 5;

/**
 * POST /api/admin/captains/:id/invite/share: one more link for the captain, for the share
 * button on the auction console. Unlike regenerate it signs nobody out and leaves earlier links
 * working, so it is safe mid-auction; only links beyond the newest MAX_SHARED_LINKS are retired.
 */
export async function share(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  const userId = await captainAccount(c, captain);
  const db = c.env.DB;
  const invite = await makeInvite(userId);
  await db.batch([
    insertInvites(db, [invite]),
    db
      .prepare(
        `UPDATE invites SET revoked_at = ?1
          WHERE user_id = ?2 AND revoked_at IS NULL
            AND id NOT IN (SELECT id FROM invites WHERE user_id = ?2 AND revoked_at IS NULL AND expires_at > ?1
                            ORDER BY created_at DESC, id DESC LIMIT ?3)`,
      )
      .bind(invite.createdAt, userId, MAX_SHARED_LINKS),
  ]);
  return json(linkOf(c, captain, userId, invite), 201);
}

/** DELETE /api/admin/captains/:id/invite: the link stops working and its sessions end. */
export async function revoke(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  if (!captain.user_id) return json({ success: true, revoked: 0, sessions_ended: 0 });
  const db = c.env.DB;
  const [revoked, ended] = await db.batch(revokeStatements(db, [captain.user_id], nowIso()));
  return json({ success: true, revoked: revoked.meta.changes, sessions_ended: ended.meta.changes });
}

/**
 * POST /api/admin/invites/regenerate {tournament_id}: a new link for every captain of the
 * tournament's teams (old links stop working), for the "Export invite links CSV" button. Captains
 * whose player has no account yet get one.
 */
export async function regenerateAll(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request, 1024);
  const tournamentId = id(body, 'tournament_id')!;
  requireTournamentRole(c, tournamentId, 'admin');
  const db = c.env.DB;
  const { results } = await db.prepare(captainsSql()).bind(tournamentId).all<CaptainRow>();
  if (!results.length) return json([]);
  const now = new Date();
  const at = now.toISOString();
  const accounts: D1PreparedStatement[] = [];
  const userIds = results.map(r => {
    if (r.user_id) return r.user_id;
    const userId = crypto.randomUUID();
    accounts.push(...newAccountStatements(db, userId, { id: r.player_id, full_name: r.display_name }, at));
    return userId;
  });
  const invites = await Promise.all(userIds.map(u => makeInvite(u, now)));
  try {
    await db.batch([...accounts, ...revokeStatements(db, userIds, at), insertInvites(db, invites)]);
  } catch (e) {
    if (isGuardAbort(e)) throw new HttpError(409, 'A captain changed while making the links. Try again.', 'conflict');
    throw e;
  }
  return json(results.map((r, i): InviteLink => linkOf(c, r, userIds[i], invites[i])));
}
