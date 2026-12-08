/**
 * Captains and their invite links (the tournament's owner and co-admins only).
 *
 *   GET    /api/admin/captains?tournament_id=     that tournament's captains with team, player and link status
 *   POST   /api/admin/captains                    {team_id, display_name, email?, phone?} -> captain + invite link
 *                                                 (links the same-name player, or adds one to the team)
 *   POST   /api/players/:id/captain               {team_id?} make this player their team's captain
 *   PATCH  /api/admin/captains/:id                {phone} the captain's WhatsApp number (null or '' clears it)
 *   POST   /api/admin/captains/:id/invite         regenerate: revokes the old link(s), returns a new one
 *   POST   /api/admin/captains/:id/invite/share   one more link, nobody signed out (auction console share button)
 *   DELETE /api/admin/captains/:id/invite         revoke (the link stops working, its sessions end)
 *   POST   /api/admin/invites/regenerate          {tournament_id} new links for every captain (CSV export)
 *
 * A captain belongs to the tournament in profiles.tournament_id. Routes on one captain answer
 * 404 when the caller does not manage that tournament, so captain ids of other tournaments
 * cannot be probed.
 *
 * Links are shown once: only their SHA-256 is stored, so a lost link is regenerated, not
 * looked up. Captains created here have no password (NO_PASSWORD); an email is optional and
 * only recorded on the profile.
 *
 * A captain is a player (migration 0020, docs/design/CAPTAIN_AS_PLAYER.md): the account (auth_users +
 * profiles) is only the credential behind the player row that has `user_id` = the account id. The
 * person (name, phone, photo, squad) is the player. teams.captain_user_id still names the account
 * (every existing query, the auction room and the captain pages read it), and players.is_captain is
 * re-derived from it after every change (worker/db/captainLink.ts). A captain's number is their
 * player's phone, one number: PATCH writes the player. Accounts not linked to a player (from before
 * 0020, or captaining no team) keep using profiles.phone and the account name.
 *
 * One person, one account (player module, 0019): a player with a player login who is made captain
 * keeps that account, converted into the captain account (its links keep working, now as the
 * captain); a captain-player never gets a separate player login (worker/routes/players.ts).
 *
 * Changing a team's captain never deletes the old account and never revokes a link: the old
 * account just captains nothing (it cannot bid; its player keeps `user_id`, so making them captain
 * again reuses the same account and links). Revoke its link on the Captains page if it should stop
 * signing in. Other captains' links and sessions are never touched.
 *
 * Phone numbers are normalised like player phones (src/lib/phone.ts) and private
 * (worker/schema.ts PRIVATE_COLUMNS): only these admin routes and GET /api/captains (also
 * admin-only) return a captain's number.
 */
import {
  INSERT_INVITES_SQL,
  NO_PASSWORD,
  inviteJson,
  inviteState,
  inviteUrl,
  isPlaceholderEmail,
  makeInvite,
  placeholderEmail,
  type InviteRow,
  type NewInvite,
} from '../auth/invite';
import { notify, requireRowRole, requireTournamentRole, requireUser, roleAtLeast, tournamentRole, type Ctx } from '../context';
import { HttpError, badRequest, conflict, id, json, notFound, nowIso, readJson, str } from '../http';
import { EMAIL_RE } from './auth';
import { queryTournamentId } from './tournaments';
import { normalizePhone } from '../../src/lib/phone';
import { CAPTAIN_PLAYER_JOIN, captainNameSql, captainPhoneSql } from '../db/queries';
import { FLAGS_SQL, MERGE_LOGIN_SQL } from '../db/captainLink';
import { MAX_PLAYERS_PER_TOURNAMENT } from '../limits';

export interface InviteLink {
  captain_user_id: string;
  /** The captain's player (0020); absent on links of accounts not linked to a player. */
  player_id?: string | null;
  display_name: string;
  email: string | null;
  team_id: string | null;
  team_name: string | null;
  url: string;
  expires_at: string;
}

/** Revoke a user's open links and end the sessions they opened. */
function revokeStatements(db: D1Database, userIds: string[], now: string): D1PreparedStatement[] {
  const ids = JSON.stringify(userIds);
  return [
    db.prepare(`UPDATE invites SET revoked_at = ? WHERE revoked_at IS NULL AND user_id IN (SELECT value FROM json_each(?))`).bind(now, ids),
    db.prepare(`DELETE FROM sessions WHERE invite_id IS NOT NULL AND user_id IN (SELECT value FROM json_each(?))`).bind(ids),
  ];
}

const insertInvites = (db: D1Database, invites: NewInvite[]) => db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify(invites.map(inviteJson)));

interface CaptainRow {
  id: string;
  display_name: string;
  email: string | null;
  phone: string | null;
  /** The linked player (0020), or null. */
  player_id: string | null;
  team_id: string | null;
  team_name: string | null;
  team_slug: string | null;
}

/** GET /api/admin/captains?tournament_id=: the tournament's captains, their team, latest link and active sessions. */
export async function list(c: Ctx): Promise<Response> {
  requireUser(c);
  const tournamentId = queryTournamentId(c);
  requireTournamentRole(c, tournamentId, 'admin');
  const db = c.env.DB;
  const now = nowIso();
  const [captains, invites, sessions] = await db.batch([
    db
      .prepare(
        `SELECT p.id, ${captainNameSql('p')} AS display_name, p.email, ${captainPhoneSql('p')} AS phone, lp.id AS player_id,
                t.id AS team_id, t.name AS team_name, t.slug AS team_slug
           FROM profiles p LEFT JOIN teams t ON t.captain_user_id = p.id ${CAPTAIN_PLAYER_JOIN('p')}
          WHERE p.role = 'captain' AND p.tournament_id = ?1 ORDER BY t.name IS NULL, t.name, display_name`,
      )
      .bind(tournamentId),
    db
      .prepare(
        `SELECT i.id, i.user_id, i.created_at, i.expires_at, i.revoked_at, i.last_used_at, i.use_count
           FROM invites i JOIN profiles p ON p.id = i.user_id AND p.role = 'captain' AND p.tournament_id = ?1
          ORDER BY i.created_at DESC`,
      )
      .bind(tournamentId),
    db
      .prepare(
        `SELECT s.user_id, COUNT(*) AS n FROM sessions s JOIN profiles p ON p.id = s.user_id AND p.role = 'captain' AND p.tournament_id = ?1
          WHERE s.expires_at > ?2 GROUP BY s.user_id`,
      )
      .bind(tournamentId, now),
  ]);
  const latest = new Map<string, InviteRow>();
  for (const i of invites.results as unknown as InviteRow[]) if (!latest.has(i.user_id)) latest.set(i.user_id, i);
  const sessionCount = new Map((sessions.results as { user_id: string; n: number }[]).map(r => [r.user_id, r.n]));
  const at = Date.now();
  return json(
    (captains.results as unknown as CaptainRow[]).map(r => {
      const inv = latest.get(r.id);
      return {
        ...r,
        email: isPlaceholderEmail(r.email) ? null : r.email,
        active_sessions: sessionCount.get(r.id) ?? 0,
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

/** A player as the captain routes need it: squad team, auction catalogue state, account. */
interface CaptainCandidate {
  id: string;
  tournament_id: string;
  full_name: string;
  user_id: string | null;
  registration_status: string;
  team_id: string | null;
  team_name: string | null;
  pool_status: string | null;
  in_ring: number;
  /** The player's own player login (0019 player_accounts), if any: it becomes the captain account. */
  login_user_id?: string | null;
}

const CANDIDATE_SELECT = `SELECT pl.id, pl.tournament_id, pl.full_name, pl.user_id, pl.registration_status,
        m.team_id, mt.name AS team_name, a.status AS pool_status,
        EXISTS (SELECT 1 FROM auctions au WHERE au.current_player_id = pl.id) AS in_ring,
        (SELECT pa.user_id FROM player_accounts pa WHERE pa.player_id = pl.id) AS login_user_id
   FROM players pl
   LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
   LEFT JOIN teams mt ON mt.id = m.team_id
   LEFT JOIN auction_players a ON a.player_id = pl.id AND a.tournament_id = pl.tournament_id`;

interface CaptainTeam {
  id: string;
  name: string;
  tournament_id: string;
  captain_user_id: string | null;
}

/**
 * A statement that aborts the whole D1 batch (a NOT NULL violation, "guard failed") when `when` holds:
 * D1 batches are transactions, so a lost race undoes every write of the batch instead of leaving
 * half of them. `when` is a WHERE clause on teams / players with its binds.
 */
function abortWhen(db: D1Database, table: 'teams' | 'players', when: string, ...binds: unknown[]): D1PreparedStatement {
  const col = table === 'teams' ? 'name' : 'full_name';
  return db.prepare(`UPDATE ${table} SET ${col} = NULL WHERE ${when}`).bind(...binds);
}
const isGuardAbort = (e: unknown) => /NOT NULL constraint failed: (teams\.name|players\.full_name)/i.test(String(e));

interface CaptainPlan {
  statements: D1PreparedStatement[];
  userId: string;
  createdAccount: boolean;
  /** The player's own player login (0019) became the captain account (its links keep working). */
  convertedLogin: boolean;
  previousCaptainId: string | null;
}

/**
 * The writes that make `player` the captain of `team` (one D1 batch, all or nothing):
 * - the player must be on that team's squad, or on no team: then they join it (assignment_type
 *   'captain', price 0, within max_squad_size), leaving the auction catalogue if they were in the
 *   pool (as Assign to team does; refused while they are in the ring). Withdrawn players and
 *   players on another team are refused;
 * - the account behind the player is reused (players.user_id); else their own player login (0019
 *   player_accounts, the Players page link) becomes the captain account: a captain profile is added
 *   to that same auth user, so the links and sessions they already have keep working and now sign
 *   in as the captain (one person, one account), and the player_accounts row goes once the profile
 *   exists (the 0019 trigger never deletes an account with a profile); else an account is created
 *   (auth_users + profiles, no password, the player's name; no invite link yet: share one from the
 *   Teams or Captains page);
 * - teams.captain_user_id points at it; the previous captain's account is kept and captains nothing;
 * - players.is_captain re-derived for the tournament.
 * `phone` (undefined = leave) sets the player's number; `email` is recorded on the account.
 */
async function captainPlan(
  db: D1Database,
  player: CaptainCandidate,
  team: CaptainTeam,
  o: { email?: string | null; phone?: string | null; now: string; requireFreeTeam?: boolean },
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

  // The account: the player's own, else a new one.
  let userId = player.user_id;
  if (userId) {
    const other = await db
      .prepare('SELECT name FROM teams WHERE captain_user_id = ? AND id <> ? LIMIT 1')
      .bind(userId, team.id)
      .first<{ name: string }>();
    if (other) throw conflict(`${player.full_name} already captains ${other.name}. Make someone else captain of ${other.name} first.`);
  }
  const login = userId ? null : (player.login_user_id ?? null);
  const createdAccount = !userId && !login;
  if (!userId && login) {
    userId = login;
    out.push(
      db
        .prepare(`INSERT INTO profiles (id, display_name, email, phone, role, tournament_id, created_at, updated_at) VALUES (?, ?, ?, NULL, 'captain', ?, ?, ?)`)
        .bind(userId, player.full_name.trim(), o.email || null, T, o.now, o.now),
      // Lost a race: the player was linked to another account, or their login was revoked away, meanwhile.
      abortWhen(db, 'players', 'id = ? AND user_id IS NOT NULL', player.id),
      abortWhen(db, 'players', 'id = ? AND NOT EXISTS (SELECT 1 FROM player_accounts WHERE player_id = ? AND user_id = ?)', player.id, player.id, userId),
    );
  } else if (!userId) {
    userId = crypto.randomUUID();
    out.push(
      db
        .prepare('INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(userId, placeholderEmail(userId), NO_PASSWORD, o.now, o.now),
      db
        .prepare(`INSERT INTO profiles (id, display_name, email, phone, role, tournament_id, created_at, updated_at) VALUES (?, ?, ?, NULL, 'captain', ?, ?, ?)`)
        .bind(userId, player.full_name.trim(), o.email || null, T, o.now, o.now),
      // Lost a race: someone linked this player to another account meanwhile.
      abortWhen(db, 'players', 'id = ? AND user_id IS NOT NULL', player.id),
    );
  } else if (o.email) {
    out.push(db.prepare('UPDATE profiles SET email = ?, updated_at = ? WHERE id = ?').bind(o.email, o.now, userId));
  }
  out.push(
    o.phone !== undefined
      ? db.prepare('UPDATE players SET user_id = ?, phone = ?, updated_at = ? WHERE id = ?').bind(userId, o.phone, o.now, player.id)
      : db.prepare('UPDATE players SET user_id = ?, updated_at = ? WHERE id = ?').bind(userId, o.now, player.id),
  );
  // Create (by name) only fills a team with no captain: lost a race with another admin -> abort.
  if (o.requireFreeTeam) out.push(abortWhen(db, 'teams', 'id = ? AND captain_user_id IS NOT NULL AND captain_user_id <> ?', team.id, userId));
  out.push(
    db.prepare('UPDATE teams SET captain_user_id = ?, updated_at = ? WHERE id = ?').bind(userId, o.now, team.id),
    db.prepare(FLAGS_SQL).bind(T),
    // One person, one account: a converted login loses its player_accounts row (the profile above
    // exists by now, so the 0019 trigger keeps the user); a login left next to an existing captain
    // account is merged into it (links and sessions move over).
    ...MERGE_LOGIN_SQL.map(q => db.prepare(q).bind(T)),
  );
  return {
    statements: out,
    userId,
    createdAccount,
    convertedLogin: !!login,
    previousCaptainId: team.captain_user_id && team.captain_user_id !== userId ? team.captain_user_id : null,
  };
}

/**
 * POST /api/admin/captains {team_id, display_name, email?, phone?}: the team's captain by name, with
 * an invite link (shown once). The captain is a player: the player of this tournament with that
 * name (case and outer spaces ignored) on this team, else on no team, becomes the captain (joining
 * the squad if needed, see captainPlan); with none, a player is added to the team (pre-registered,
 * all-rounder). A same-name player on another team is refused (409) rather than duplicated. `phone`
 * becomes the player's number.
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
  const team = await db.prepare('SELECT id, name, tournament_id, captain_user_id FROM teams WHERE id = ?').bind(teamId).first<CaptainTeam>();
  if (!team) throw notFound('Team not found');
  requireTournamentRole(c, team.tournament_id, 'admin');
  if (team.captain_user_id) throw conflict(`Team "${team.name}" already has a captain.`);
  // The email is contact information for this tournament only: the captain signs in with the
  // invite link and the account's sign-in email is a placeholder. Checking it against every
  // account would leak other tournaments' captains and let one organiser squat an address
  // (blocking that person's own sign-up), so only this tournament's captains can clash.
  if (
    rawEmail &&
    (await db
      .prepare(`SELECT 1 FROM profiles WHERE role = 'captain' AND tournament_id = ? AND email = ?`)
      .bind(team.tournament_id, rawEmail)
      .first())
  ) {
    throw conflict(`${rawEmail} is already a captain in this tournament.`);
  }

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
    player = { id: playerId, tournament_id: team.tournament_id, full_name: displayName, user_id: null, registration_status: 'pre_registered', team_id: null, team_name: null, pool_status: null, in_ring: 0 };
  }

  const plan = await captainPlan(db, player, team, { email: rawEmail || null, phone, now, requireFreeTeam: true });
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
    email: rawEmail || null,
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
 * names the team and joins its squad (captainPlan has the rules). The account behind the player is
 * reused (or their player login converted, see captainPlan) or created; the team's previous captain
 * keeps their account and links but captains nothing.
 * No invite link is made here: share one from the Teams page (captains.share) when needed.
 */
export async function makeCaptain(c: Ctx, p: Record<string, string>): Promise<Response> {
  const { tournamentId } = await requireRowRole(c, 'players', p.id, 'admin');
  const body = await readJson(c.request, 1024);
  const db = c.env.DB;
  const player = await db.prepare(`${CANDIDATE_SELECT} WHERE pl.id = ?`).bind(p.id).first<CaptainCandidate>();
  if (!player) throw notFound('Player not found');
  const teamId = (body.team_id === undefined || body.team_id === null || body.team_id === '' ? null : id(body, 'team_id')) ?? player.team_id;
  if (!teamId) throw badRequest(`${player.full_name} is on no team: send team_id.`);
  const team = await db
    .prepare('SELECT id, name, tournament_id, captain_user_id FROM teams WHERE id = ? AND tournament_id = ?')
    .bind(teamId, tournamentId)
    .first<CaptainTeam>();
  if (!team) throw badRequest('That team is not in this tournament.');
  const now = nowIso();
  if (player.user_id && team.captain_user_id === player.user_id) {
    return json({ captain_user_id: player.user_id, player_id: player.id, team_id: team.id, team_name: team.name, created_account: false, converted_player_login: false, previous_captain_user_id: null });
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
    converted_player_login: plan.convertedLogin,
    previous_captain_user_id: plan.previousCaptainId,
  });
}

/**
 * A captain of a tournament the caller manages (owner / co-admin). 401 when signed out;
 * 404 when the captain does not exist or belongs to another tournament. Captains created
 * before profiles.tournament_id fall back to their team's tournament.
 */
async function managedCaptain(c: Ctx, userId: string): Promise<CaptainRow> {
  requireUser(c);
  const row = await c.env.DB.prepare(
    `SELECT p.id, ${captainNameSql('p')} AS display_name, p.email, ${captainPhoneSql('p')} AS phone, lp.id AS player_id,
            t.id AS team_id, t.name AS team_name, t.slug AS team_slug, COALESCE(p.tournament_id, t.tournament_id) AS tournament_id
       FROM profiles p LEFT JOIN teams t ON t.captain_user_id = p.id ${CAPTAIN_PLAYER_JOIN('p')}
      WHERE p.id = ? AND p.role = 'captain'`,
  )
    .bind(userId)
    .first<CaptainRow & { tournament_id: string | null }>();
  if (!row || !row.tournament_id || !roleAtLeast(tournamentRole(c, row.tournament_id), 'admin')) throw notFound('Captain not found');
  const { tournament_id: _, ...captain } = row;
  return captain;
}

/**
 * PATCH /api/admin/captains/:id {phone}: the captain's WhatsApp number, normalised; null or ''
 * clears it. One number: a captain linked to a player (0020) has it on the player row (the same
 * number the Players page shows); an account with no player keeps it on the profile. Answers the
 * captain as GET /api/admin/captains lists them (without the link status).
 */
export async function update(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  const body = await readJson(c.request, 1024);
  const phone = bodyPhone(body);
  if (phone === undefined) throw badRequest('Nothing to update: send phone.');
  const db = c.env.DB;
  const now = nowIso();
  if (captain.player_id) await db.prepare('UPDATE players SET phone = ?, updated_at = ? WHERE id = ?').bind(phone, now, captain.player_id).run();
  else await db.prepare('UPDATE profiles SET phone = ?, updated_at = ? WHERE id = ?').bind(phone, now, captain.id).run();
  return json({ ...captain, email: isPlaceholderEmail(captain.email) ? null : captain.email, phone });
}

/** POST /api/admin/captains/:id/invite: new link; the previous one stops working. */
export async function regenerate(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  const db = c.env.DB;
  const invite = await makeInvite(captain.id);
  await db.batch([...revokeStatements(db, [captain.id], invite.createdAt), insertInvites(db, [invite])]);
  const link: InviteLink = {
    captain_user_id: captain.id,
    player_id: captain.player_id,
    display_name: captain.display_name,
    email: isPlaceholderEmail(captain.email) ? null : captain.email,
    team_id: captain.team_id,
    team_name: captain.team_name,
    url: inviteUrl(c.url.origin, invite.token),
    expires_at: invite.expiresAt,
  };
  return json(link, 201);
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
  const db = c.env.DB;
  const invite = await makeInvite(captain.id);
  await db.batch([
    insertInvites(db, [invite]),
    db
      .prepare(
        `UPDATE invites SET revoked_at = ?1
          WHERE user_id = ?2 AND revoked_at IS NULL
            AND id NOT IN (SELECT id FROM invites WHERE user_id = ?2 AND revoked_at IS NULL AND expires_at > ?1
                            ORDER BY created_at DESC, id DESC LIMIT ?3)`,
      )
      .bind(invite.createdAt, captain.id, MAX_SHARED_LINKS),
  ]);
  const link: InviteLink = {
    captain_user_id: captain.id,
    player_id: captain.player_id,
    display_name: captain.display_name,
    email: isPlaceholderEmail(captain.email) ? null : captain.email,
    team_id: captain.team_id,
    team_name: captain.team_name,
    url: inviteUrl(c.url.origin, invite.token),
    expires_at: invite.expiresAt,
  };
  return json(link, 201);
}

/** DELETE /api/admin/captains/:id/invite: the link stops working and its sessions end. */
export async function revoke(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  const db = c.env.DB;
  const [revoked, ended] = await db.batch(revokeStatements(db, [captain.id], nowIso()));
  return json({ success: true, revoked: revoked.meta.changes, sessions_ended: ended.meta.changes });
}

/**
 * POST /api/admin/invites/regenerate {tournament_id}: a new link for every captain of the
 * tournament's teams (old links stop working), for the "Export invite links CSV" button.
 */
export async function regenerateAll(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request, 1024);
  const tournamentId = id(body, 'tournament_id')!;
  requireTournamentRole(c, tournamentId, 'admin');
  const db = c.env.DB;
  const { results } = await db
    .prepare(
      `SELECT p.id, ${captainNameSql('p')} AS display_name, p.email, ${captainPhoneSql('p')} AS phone, lp.id AS player_id,
              t.id AS team_id, t.name AS team_name, t.slug AS team_slug
         FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain' ${CAPTAIN_PLAYER_JOIN('p')}
        WHERE t.tournament_id = ? ORDER BY t.name`,
    )
    .bind(tournamentId)
    .all<CaptainRow>();
  if (!results.length) return json([]);
  const now = new Date();
  const invites = await Promise.all(results.map(r => makeInvite(r.id, now)));
  await db.batch([...revokeStatements(db, results.map(r => r.id), now.toISOString()), insertInvites(db, invites)]);
  return json(
    results.map((r, i): InviteLink => ({
      captain_user_id: r.id,
      player_id: r.player_id,
      display_name: r.display_name,
      email: isPlaceholderEmail(r.email) ? null : r.email,
      team_id: r.team_id,
      team_name: r.team_name,
      url: inviteUrl(c.url.origin, invites[i].token),
      expires_at: invites[i].expiresAt,
    })),
  );
}
