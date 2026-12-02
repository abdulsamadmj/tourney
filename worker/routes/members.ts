/**
 * Co-admins: member list, co-admin invite links (/join#<token>), leave / remove.
 *
 * Contract: docs/design/MULTI_TENANT.md sections 2.4 and 3.1; table member_invites (migration
 * 0005). The token is 32 random bytes (base64url, 43 chars) and only its SHA-256 is stored, so
 * the link is shown once. Links are single use and expire after MEMBER_INVITE_TTL_DAYS.
 */
import { isInviteToken, isPlaceholderEmail, randomToken, sha256Hex } from '../auth/invite';
import { clientIp } from '../auth/session';
import type {
  AcceptedInvite,
  Member,
  MemberInvite,
  MemberInviteLink,
  MemberInvitePreview,
  MembersList,
  TournamentRole,
} from '../../src/types/tenancy';
import { requireTournamentRole, requireUser, tournamentRole, type Ctx } from '../context';
import { findTournament } from '../db/queries';
import { HttpError, json, notFound, readJson, str } from '../http';
import {
  MAX_CO_ADMINS_PER_TOURNAMENT,
  MAX_MEMBERSHIPS_PER_ACCOUNT,
  MAX_OPEN_MEMBER_INVITES,
  MEMBER_INVITE_TTL_DAYS,
  enforceRate,
  memberInviteRateRule,
} from '../limits';

type Params = Record<string, string>;

// ---------------------------------------------------------------- invite state

export interface MemberInviteRow {
  id: string;
  tournament_id: string;
  label: string | null;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  accepted_at: string | null;
}

/** State of a stored co-admin invite at `now` (ms). Accepted wins over revoked wins over expired. */
export function memberInviteState(row: Pick<MemberInviteRow, 'accepted_at' | 'revoked_at' | 'expires_at'>, now: number): MemberInvite['state'] {
  if (row.accepted_at) return 'accepted';
  if (row.revoked_at) return 'revoked';
  const expires = Date.parse(row.expires_at);
  if (!Number.isFinite(expires) || expires <= now) return 'expired';
  return 'active';
}

const INVITE_ERRORS = {
  invalid: ['invite_invalid', 'This invite link is not valid. Check that you opened the whole link, or ask for a new one.'],
  expired: ['invite_expired', 'This invite link has expired. Ask the tournament owner for a new one.'],
  revoked: ['invite_revoked', 'This invite link was turned off by the tournament owner. Ask them for a new one.'],
  accepted: ['invite_used', 'This invite link has already been used. Ask the tournament owner for a new one.'],
} as const;

/** The 401 for an invite that cannot be used. */
export function inviteError(state: Exclude<MemberInvite['state'], 'active'> | 'invalid'): HttpError {
  const [code, message] = INVITE_ERRORS[state];
  return new HttpError(401, message, code);
}

/** Failed lookups share the per-IP window of captain invite links (login_attempts). */
const FAIL_KEY = '#member-invite';
const FAIL_WINDOW_MINUTES = 15;
const MAX_FAILS_PER_IP = 30;

export interface FoundInvite extends MemberInviteRow {
  t_name: string;
  t_slug: string;
  t_logo_url: string | null;
  inviter_name: string | null;
}

/**
 * Looks up an active co-admin invite by its token, or throws: 429 after too many failed lookups
 * from this IP, 401 invite_invalid / invite_expired / invite_revoked / invite_used otherwise
 * (each failure is counted). One SHA-256 and two D1 reads.
 */
export async function findActiveMemberInvite(c: Ctx, token: unknown): Promise<FoundInvite> {
  const db = c.env.DB;
  const ip = clientIp(c.request);
  const since = new Date(Date.now() - FAIL_WINDOW_MINUTES * 60_000).toISOString();
  const fails = await db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND attempted_at > ?').bind(ip, since).first<{ n: number }>();
  if ((fails?.n ?? 0) >= MAX_FAILS_PER_IP) {
    throw new HttpError(429, `Too many failed attempts. Try again in ${FAIL_WINDOW_MINUTES} minutes.`, 'rate_limited');
  }
  const row = isInviteToken(token)
    ? await db
        .prepare(
          `SELECT i.id, i.tournament_id, i.label, i.created_by, i.created_at, i.expires_at, i.revoked_at, i.accepted_at,
                  t.name AS t_name, t.slug AS t_slug, t.logo_url AS t_logo_url, p.display_name AS inviter_name
             FROM member_invites i
             JOIN tournaments t ON t.id = i.tournament_id
             LEFT JOIN profiles p ON p.id = i.created_by
            WHERE i.token_hash = ?`,
        )
        .bind(await sha256Hex(token))
        .first<FoundInvite>()
    : null;
  const state = row ? memberInviteState(row, Date.now()) : 'invalid';
  if (!row || state !== 'active') {
    await db.prepare('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)').bind(FAIL_KEY, ip, new Date().toISOString()).run();
    throw inviteError(state === 'active' ? 'invalid' : state);
  }
  return row;
}

const publicInvite = (row: MemberInviteRow, now: number): MemberInvite => ({
  id: row.id,
  label: row.label,
  created_at: row.created_at,
  expires_at: row.expires_at,
  state: memberInviteState(row, now),
});

/** 404 when the platform admin (who has a role everywhere) names a tournament that does not exist. */
async function existingTournament(c: Ctx, tournamentId: string) {
  const t = await findTournament(c.env.DB, { id: tournamentId });
  if (!t) throw notFound('Tournament not found');
  return t;
}

const countAdmins = (db: D1Database, tournamentId: string) =>
  db.prepare(`SELECT COUNT(*) AS n FROM tournament_members WHERE tournament_id = ? AND role = 'admin'`).bind(tournamentId);

const coAdminCapError = () =>
  new HttpError(403, `A tournament can have at most ${MAX_CO_ADMINS_PER_TOURNAMENT} co-admins.`, 'quota_members', { limit: MAX_CO_ADMINS_PER_TOURNAMENT });

// ---------------------------------------------------------------- routes

/** GET /api/tournaments/:id/members (admin) -> MembersList (invites for the owner only) */
export async function list(c: Ctx, p: Params): Promise<Response> {
  const actor = requireTournamentRole(c, p.id, 'admin');
  await existingTournament(c, p.id);
  const isOwner = tournamentRole(c, p.id) === 'owner';
  const db = c.env.DB;
  const [membersRes, invitesRes] = await db.batch([
    db
      .prepare(
        `SELECT m.user_id, COALESCE(pr.display_name, u.email) AS display_name, u.email, m.role, m.created_at
           FROM tournament_members m
           JOIN auth_users u ON u.id = m.user_id
           LEFT JOIN profiles pr ON pr.id = m.user_id
          WHERE m.tournament_id = ?
          ORDER BY m.role = 'owner' DESC, m.created_at, m.user_id`,
      )
      .bind(p.id),
    isOwner
      ? db
          .prepare(
            `SELECT id, tournament_id, label, created_by, created_at, expires_at, revoked_at, accepted_at
               FROM member_invites WHERE tournament_id = ? ORDER BY created_at DESC LIMIT 50`,
          )
          .bind(p.id)
      : db.prepare('SELECT 1 WHERE 0'),
  ]);
  const now = Date.now();
  const members: Member[] = (membersRes.results as { user_id: string; display_name: string; email: string; role: TournamentRole; created_at: string }[]).map(m => ({
    user_id: m.user_id,
    display_name: m.display_name,
    email: isPlaceholderEmail(m.email) ? null : m.email,
    role: m.role,
    created_at: m.created_at,
    is_you: m.user_id === actor.userId,
  }));
  const invites = isOwner ? (invitesRes.results as unknown as MemberInviteRow[]).map(r => publicInvite(r, now)) : [];
  const body: MembersList = { members, invites };
  return json(body);
}

/** POST /api/tournaments/:id/member-invites {label?} (owner) -> 201 MemberInviteLink */
export async function createInvite(c: Ctx, p: Params): Promise<Response> {
  const actor = requireTournamentRole(c, p.id, 'owner');
  const body = await readJson(c.request, 2048);
  const label = str(body, 'label', { max: 80 })?.trim() || null;
  await existingTournament(c, p.id);

  const db = c.env.DB;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const [admins, open] = await db.batch<{ n: number }>([
    countAdmins(db, p.id),
    db
      .prepare('SELECT COUNT(*) AS n FROM member_invites WHERE tournament_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?')
      .bind(p.id, now),
  ]);
  if ((admins.results[0]?.n ?? 0) >= MAX_CO_ADMINS_PER_TOURNAMENT) throw coAdminCapError();
  if ((open.results[0]?.n ?? 0) >= MAX_OPEN_MEMBER_INVITES) {
    throw new HttpError(403, `At most ${MAX_OPEN_MEMBER_INVITES} invite links can be open at once. Revoke one first.`, 'quota_members', {
      limit: MAX_OPEN_MEMBER_INVITES,
    });
  }
  await enforceRate(c, [memberInviteRateRule(actor.userId)]);

  const token = randomToken();
  const row: MemberInviteRow = {
    id: crypto.randomUUID(),
    tournament_id: p.id,
    label,
    created_by: actor.userId,
    created_at: now,
    expires_at: new Date(nowMs + MEMBER_INVITE_TTL_DAYS * 86_400_000).toISOString(),
    revoked_at: null,
    accepted_at: null,
  };
  await db
    .prepare(
      `INSERT INTO member_invites (id, tournament_id, role, token_hash, label, created_by, created_at, expires_at)
       VALUES (?, ?, 'admin', ?, ?, ?, ?, ?)`,
    )
    .bind(row.id, row.tournament_id, await sha256Hex(token), row.label, row.created_by, row.created_at, row.expires_at)
    .run();
  const link: MemberInviteLink = { ...publicInvite(row, nowMs), url: `${c.url.origin}/join#${token}` };
  return json(link, 201);
}

/** DELETE /api/tournaments/:id/member-invites/:inviteId (owner) -> {success: true} */
export async function revokeInvite(c: Ctx, p: Params): Promise<Response> {
  requireTournamentRole(c, p.id, 'owner');
  const db = c.env.DB;
  const row = await db
    .prepare('SELECT accepted_at, revoked_at FROM member_invites WHERE id = ? AND tournament_id = ?')
    .bind(p.inviteId, p.id)
    .first<{ accepted_at: string | null; revoked_at: string | null }>();
  if (!row) throw notFound('Invite not found');
  if (row.accepted_at) throw new HttpError(409, 'This invite has already been accepted. Remove the member instead.', 'invite_used');
  if (!row.revoked_at) {
    await db
      .prepare('UPDATE member_invites SET revoked_at = ? WHERE id = ? AND tournament_id = ? AND revoked_at IS NULL AND accepted_at IS NULL')
      .bind(new Date().toISOString(), p.inviteId, p.id)
      .run();
  }
  return json({ success: true });
}

/** DELETE /api/tournaments/:id/members/:userId (owner, or an admin removing themself) -> {success: true} */
export async function removeMember(c: Ctx, p: Params): Promise<Response> {
  const actor = requireUser(c);
  const self = p.userId === actor.userId;
  if (self) requireTournamentRole(c, p.id, 'admin');
  else requireTournamentRole(c, p.id, 'owner');
  const db = c.env.DB;
  const target = await db
    .prepare('SELECT role FROM tournament_members WHERE tournament_id = ? AND user_id = ?')
    .bind(p.id, p.userId)
    .first<{ role: TournamentRole }>();
  if (!target) throw notFound('Not a member of this tournament');
  if (target.role === 'owner') {
    throw new HttpError(400, 'The owner cannot leave or be removed. Transfer ownership first, or delete the tournament.', 'owner_cannot_leave');
  }
  await db.prepare(`DELETE FROM tournament_members WHERE tournament_id = ? AND user_id = ? AND role = 'admin'`).bind(p.id, p.userId).run();
  return json({ success: true });
}

/** POST /api/member-invites/preview {token} (anyone) -> MemberInvitePreview */
export async function previewInvite(c: Ctx, _p: Params): Promise<Response> {
  const body = await readJson(c.request, 1024);
  const row = await findActiveMemberInvite(c, body.token);
  const preview: MemberInvitePreview = {
    tournament: { name: row.t_name, slug: row.t_slug, logo_url: row.t_logo_url },
    role: 'admin',
    inviter_name: row.inviter_name,
  };
  return json(preview);
}

/** POST /api/member-invites/accept {token} (organiser) -> AcceptedInvite */
export async function acceptInvite(c: Ctx, _p: Params): Promise<Response> {
  const actor = requireUser(c);
  if (actor.role !== 'admin') {
    throw new HttpError(403, 'Captain accounts cannot join as co-admins. Sign out, then sign in or create an organiser account.', 'captain_account');
  }
  const body = await readJson(c.request, 1024);
  const row = await findActiveMemberInvite(c, body.token);
  const accepted: AcceptedInvite = { tournament: { id: row.tournament_id, slug: row.t_slug, name: row.t_name }, role: 'admin' };
  // Already a member (or the owner): nothing to do, and the link stays usable for someone else.
  if (actor.memberships[row.tournament_id]) return json(accepted);

  const db = c.env.DB;
  const [admins, mine] = await db.batch<{ n: number }>([
    countAdmins(db, row.tournament_id),
    db.prepare('SELECT COUNT(*) AS n FROM tournament_members WHERE user_id = ?').bind(actor.userId),
  ]);
  if ((admins.results[0]?.n ?? 0) >= MAX_CO_ADMINS_PER_TOURNAMENT) throw coAdminCapError();
  if ((mine.results[0]?.n ?? 0) >= MAX_MEMBERSHIPS_PER_ACCOUNT) {
    throw new HttpError(403, `An account can help run at most ${MAX_MEMBERSHIPS_PER_ACCOUNT} tournaments.`, 'quota_members', {
      limit: MAX_MEMBERSHIPS_PER_ACCOUNT,
    });
  }

  const now = new Date().toISOString();
  // Claim the invite and add the membership atomically. The INSERT only fires when this request's
  // UPDATE claimed the invite, so two people racing for one link cannot both join.
  const [claim] = await db.batch([
    db
      .prepare(
        `UPDATE member_invites SET accepted_by = ?1, accepted_at = ?2
          WHERE id = ?3 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?2`,
      )
      .bind(actor.userId, now, row.id),
    db
      .prepare(
        `INSERT INTO tournament_members (tournament_id, user_id, role, invited_by, created_at)
         SELECT tournament_id, ?1, 'admin', created_by, ?2 FROM member_invites
          WHERE id = ?3 AND accepted_by = ?1 AND accepted_at = ?2
         ON CONFLICT (tournament_id, user_id) DO NOTHING`,
      )
      .bind(actor.userId, now, row.id),
  ]);
  if (!claim.meta.changes) throw inviteError('accepted');
  return json(accepted);
}

