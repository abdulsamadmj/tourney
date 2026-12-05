/**
 * Captains and their invite links (the tournament's owner and co-admins only).
 *
 *   GET    /api/admin/captains?tournament_id=     that tournament's captains with team and link status
 *   POST   /api/admin/captains                    {team_id, display_name, email?, phone?} -> captain + invite link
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
 * profiles.phone is the captain's number, for sending them their link on WhatsApp (Teams page).
 * Normalised like player phones (src/lib/phone.ts) and private (worker/schema.ts PRIVATE_COLUMNS):
 * only these admin routes and GET /api/captains (also admin-only) return it.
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
import { notify, requireTournamentRole, requireUser, roleAtLeast, tournamentRole, type Ctx } from '../context';
import { badRequest, conflict, id, json, notFound, nowIso, readJson, str } from '../http';
import { EMAIL_RE } from './auth';
import { queryTournamentId } from './tournaments';
import { normalizePhone } from '../../src/lib/phone';
import { captainPhoneSql } from '../db/queries';

export interface InviteLink {
  captain_user_id: string;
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
        `SELECT p.id, p.display_name, p.email, ${captainPhoneSql('p')} AS phone, t.id AS team_id, t.name AS team_name, t.slug AS team_slug
           FROM profiles p LEFT JOIN teams t ON t.captain_user_id = p.id
          WHERE p.role = 'captain' AND p.tournament_id = ?1 ORDER BY t.name IS NULL, t.name, p.display_name`,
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

/** POST /api/admin/captains {team_id, display_name, email?, phone?}: captain account + team + invite link. */
export async function create(c: Ctx): Promise<Response> {
  requireUser(c);
  const body = await readJson(c.request, 4096);
  const teamId = id(body, 'team_id')!;
  const displayName = (str(body, 'display_name', { required: true, max: 120 }) ?? '').trim();
  if (!displayName) throw badRequest('display_name is required');
  const rawEmail = (str(body, 'email', { max: 254 }) ?? '').trim().toLowerCase();
  if (rawEmail && !EMAIL_RE.test(rawEmail)) throw badRequest('Enter a valid email address.');
  const phone = bodyPhone(body) ?? null;

  const db = c.env.DB;
  const team = await db
    .prepare('SELECT id, name, tournament_id, captain_user_id FROM teams WHERE id = ?')
    .bind(teamId)
    .first<{ id: string; name: string; tournament_id: string; captain_user_id: string | null }>();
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

  const userId = crypto.randomUUID();
  const now = nowIso();
  const invite = await makeInvite(userId);
  const res = await db.batch([
    db
      .prepare('INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(userId, placeholderEmail(userId), NO_PASSWORD, now, now),
    db
      .prepare(`INSERT INTO profiles (id, display_name, email, phone, role, tournament_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'captain', ?, ?, ?)`)
      .bind(userId, displayName, rawEmail || null, phone, team.tournament_id, now, now),
    db.prepare('UPDATE teams SET captain_user_id = ?, updated_at = ? WHERE id = ? AND captain_user_id IS NULL').bind(userId, now, teamId),
    insertInvites(db, [invite]),
  ]);
  if (res[2].meta.changes !== 1) {
    // Another admin assigned a captain in between: undo the account (profile and invite cascade).
    await db.prepare('DELETE FROM auth_users WHERE id = ?').bind(userId).run();
    throw conflict(`Team "${team.name}" already has a captain.`);
  }
  notify(c, team.tournament_id, 'auction', 'captain');
  const link: InviteLink = {
    captain_user_id: userId,
    display_name: displayName,
    email: rawEmail || null,
    team_id: team.id,
    team_name: team.name,
    url: inviteUrl(c.url.origin, invite.token),
    expires_at: invite.expiresAt,
  };
  return json(link, 201);
}

/**
 * A captain of a tournament the caller manages (owner / co-admin). 401 when signed out;
 * 404 when the captain does not exist or belongs to another tournament. Captains created
 * before profiles.tournament_id fall back to their team's tournament.
 */
async function managedCaptain(c: Ctx, userId: string): Promise<CaptainRow> {
  requireUser(c);
  const row = await c.env.DB.prepare(
    `SELECT p.id, p.display_name, p.email, ${captainPhoneSql('p')} AS phone, t.id AS team_id, t.name AS team_name, t.slug AS team_slug,
            COALESCE(p.tournament_id, t.tournament_id) AS tournament_id
       FROM profiles p LEFT JOIN teams t ON t.captain_user_id = p.id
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
 * clears it. Answers the captain as GET /api/admin/captains lists them (without the link status).
 */
export async function update(c: Ctx, p: Record<string, string>): Promise<Response> {
  const captain = await managedCaptain(c, p.id);
  const body = await readJson(c.request, 1024);
  const phone = bodyPhone(body);
  if (phone === undefined) throw badRequest('Nothing to update: send phone.');
  await c.env.DB.prepare('UPDATE profiles SET phone = ?, updated_at = ? WHERE id = ?').bind(phone, nowIso(), captain.id).run();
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
      `SELECT p.id, p.display_name, p.email, p.phone, t.id AS team_id, t.name AS team_name, t.slug AS team_slug
         FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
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
      display_name: r.display_name,
      email: isPlaceholderEmail(r.email) ? null : r.email,
      team_id: r.team_id,
      team_name: r.team_name,
      url: inviteUrl(c.url.origin, invites[i].token),
      expires_at: invites[i].expiresAt,
    })),
  );
}
