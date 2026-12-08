/**
 * Per-request context, auth guards and shared lookups used by the route handlers.
 *
 * Authorisation is per tournament (docs/design/MULTI_TENANT.md section 2.3):
 *   owner / admin  rows in tournament_members (loaded with the session, no extra query);
 *   captain        a sign-in account whose player (players.user_id) is flagged is_captain on a squad of
 *                  the tournament (0021: a captain is only a player with the flag);
 *   platform admin auth_users.platform_role = 'admin' (0006), acts as owner everywhere and opens /api/platform.
 * A tournament disabled by the platform (tournaments.disabled_at) is invisible (404) to everyone but a
 * platform admin, and its members get 403 `tournament_disabled` (AUTH_PLATFORM_PLAN.md 3.4).
 * Actor.role is only the account kind (worker/auth/session.ts ActorRole); it grants nothing by
 * itself. A player who captains nothing (Actor role 'player') has no tournament role: it can read
 * its tournament (isPlayerOf) and change its own photo. A referee ('referee') only runs matches
 * (worker/matchday/access.ts).
 */
import type { SessionInfo, Actor, TournamentRole } from './auth/session';
import { HttpError, forbidden, notFound, unauthorized } from './http';
import type { Topic } from './auction/room';
import type { Tournament } from '../src/types/database.types';
import { findTournament, type PhoneScope } from './db/queries';

export interface Ctx {
  request: Request;
  env: Env;
  url: URL;
  exec: ExecutionContext;
  session: SessionInfo | null;
}

export type { TournamentRole };
/** Role of a session in one tournament. Null: no role (public reads only). */
export type EffectiveRole = TournamentRole | 'captain' | null;

/** Tables whose rows carry a tournament_id (requireRowRole / ownerTournament). */
export type TournamentTable = 'teams' | 'players' | 'matches' | 'auctions';

/** Signed-in user or 401. */
export function requireUser(c: Ctx): Actor {
  if (!c.session) throw unauthorized();
  return c.session.actor;
}

/**
 * Platform admin or an error: 401 when signed out, 404 otherwise (the console surface is invisible).
 * While a platform admin views as someone else the session is that user's, so this is 404 too.
 */
export function requirePlatformAdmin(c: Ctx): Actor {
  const actor = requireUser(c);
  if (!actor.isPlatformAdmin || c.session?.impersonatedBy) throw notFound();
  return actor;
}

/** The tournament was disabled by the platform and the actor is not a platform admin. */
export function blockedByDisable(actor: Actor | null | undefined, tournamentId: string): boolean {
  return !!actor && !actor.isPlatformAdmin && !!actor.disabledTournaments?.includes(tournamentId);
}

const tournamentDisabled = () => new HttpError(403, 'This tournament has been disabled by the platform.', 'tournament_disabled');

/** Signed-in organiser account (profiles.role === 'admin') or 401 / 403. For create-tournament, accept-invite. */
export function requireOrganiser(c: Ctx): Actor {
  const actor = requireUser(c);
  if (actor.role !== 'admin') throw new HttpError(403, 'This needs an organiser account.', 'forbidden');
  return actor;
}

/** Role of an actor in a tournament (pure; see tournamentRole). */
export function actorTournamentRole(actor: Actor | null | undefined, tournamentId: string): EffectiveRole {
  if (!actor) return null;
  if (actor.role === 'admin') {
    if (actor.isPlatformAdmin) return 'owner';
    return actor.memberships[tournamentId] ?? null;
  }
  if (actor.role === 'captain' && actor.captainTournamentId === tournamentId) return 'captain';
  return null;
}

/** Role of the current session in a tournament. Synchronous. Platform admin -> 'owner'. */
export function tournamentRole(c: Ctx, tournamentId: string): EffectiveRole {
  return actorTournamentRole(c.session?.actor, tournamentId);
}

/** Whether `role` satisfies `min` ('admin' accepts owner and admin). */
export function roleAtLeast(role: EffectiveRole, min: 'admin' | 'owner'): boolean {
  if (min === 'owner') return role === 'owner';
  return role === 'owner' || role === 'admin';
}

/** 401 when signed out, 403 `forbidden` when the role is below `min`. 'admin' accepts owner and admin. */
export function requireTournamentRole(c: Ctx, tournamentId: string, min: 'admin' | 'owner'): Actor {
  const actor = requireUser(c);
  if (blockedByDisable(actor, tournamentId)) throw tournamentDisabled();
  if (!roleAtLeast(tournamentRole(c, tournamentId), min)) {
    throw forbidden(min === 'owner' ? 'Only the tournament owner can do this.' : 'You do not manage this tournament.');
  }
  return actor;
}

/** Tournament id that owns a row (for permission and visibility checks), or 404. */
export async function ownerTournament(c: Ctx, table: TournamentTable, id: string): Promise<string> {
  const row = await c.env.DB.prepare(`SELECT tournament_id FROM ${table} WHERE id = ?`).bind(id).first<{ tournament_id: string }>();
  if (!row) throw notFound(`${table.slice(0, -1)} not found`);
  return row.tournament_id;
}

/**
 * ownerTournament() + requireTournamentRole() for a row id. 401 when signed out (checked first,
 * so anonymous writes never learn whether an id exists), 404 when the row does not exist.
 */
export async function requireRowRole(
  c: Ctx,
  table: TournamentTable,
  id: string,
  min: 'admin' | 'owner',
): Promise<{ actor: Actor; tournamentId: string }> {
  requireUser(c);
  const tournamentId = await ownerTournament(c, table, id);
  const actor = requireTournamentRole(c, tournamentId, min);
  return { actor, tournamentId };
}

/** Same rule as visibleTournament for an already loaded row. A disabled tournament: platform admins only. */
export function canView(c: Ctx, t: Pick<Tournament, 'id' | 'is_public'> & { disabled_at?: string | null }): boolean {
  if (t.disabled_at) return !!c.session?.actor.isPlatformAdmin;
  return t.is_public || tournamentRole(c, t.id) !== null || isPlayerOf(c, t.id);
}

/**
 * A player of this tournament who captains nothing (Actor role 'player'). Read access only: a player sees their
 * private tournament like the public sees a public one, and has no EffectiveRole (tournamentRole is
 * null), so no write route, phone scope or AuctionRoom actor ever accepts them.
 */
export function isPlayerOf(c: Pick<Ctx, 'session'>, tournamentId: string): boolean {
  const a = c.session?.actor;
  return a?.role === 'player' && a.player?.tournamentId === tournamentId;
}

/**
 * Why a loaded tournament row is not visible, or null when it is. A tournament disabled by the
 * platform: 403 `tournament_disabled` for its own members and captains (the SPA shows them the
 * "disabled by the platform" page), 404 for everyone else; platform admins still see it.
 */
export function viewError(c: Ctx, t: Pick<Tournament, 'id' | 'is_public'> & { disabled_at?: string | null }): HttpError | null {
  if (t.disabled_at && !c.session?.actor.isPlatformAdmin) return tournamentRole(c, t.id) !== null ? tournamentDisabled() : notFound('Tournament not found');
  return canView(c, t) ? null : notFound('Tournament not found');
}

/** Public tournament, or a private one the session has any role in. Otherwise 404 (disabled: see viewError). */
export async function visibleTournament(c: Ctx, tournamentId: string): Promise<Tournament> {
  const t = await findTournament(c.env.DB, { id: tournamentId });
  if (!t) throw notFound('Tournament not found');
  const err = viewError(c, t);
  if (err) throw err;
  return t;
}

/**
 * Whose player phone numbers (players.phone, 0011) this session may read in a tournament: every
 * player for its owner, co-admins and platform admins ('all'); the squads of the teams a captain
 * of the tournament captains; nobody otherwise (the public, organisers of other tournaments).
 * Call after the visibility check.
 */
export async function phoneScope(c: Ctx, tournamentId: string): Promise<PhoneScope> {
  const role = tournamentRole(c, tournamentId);
  if (roleAtLeast(role, 'admin')) return 'all';
  if (role !== 'captain') return null;
  // The captain's team: their player's squad (players.is_captain), read with this request's session.
  const teamId = c.session!.actor.captainTeamId;
  return teamId ? { teamIds: [teamId] } : null;
}

/**
 * Actor to hand to the AuctionRoom: `role` is rewritten to the role IN THIS tournament
 * ('admin' for owner / admin, 'captain' for its captains). 403 when the session has no role.
 * worker/auction/rules.ts and room.ts keep checking actor.role and need no change.
 */
export function scopedActor(c: Ctx, tournamentId: string): Actor {
  const actor = requireUser(c);
  if (blockedByDisable(actor, tournamentId)) throw tournamentDisabled();
  const role = tournamentRole(c, tournamentId);
  if (!role) throw forbidden('You have no role in this tournament.');
  return { ...actor, role: role === 'captain' ? 'captain' : 'admin' };
}

export function room(env: Env, tournamentId: string) {
  return env.AUCTION_ROOM.getByName(tournamentId);
}

/** Tell realtime subscribers of a tournament that something on `topic` changed. */
export function notify(c: Ctx, tournamentId: string, topic: Topic, reason: string): void {
  c.exec.waitUntil(
    room(c.env, tournamentId)
      .notify(topic, reason, tournamentId)
      .catch(e => console.error(JSON.stringify({ event: 'notify_failed', tournamentId, topic, message: String(e) }))),
  );
}

/** Paths an impersonated (read-only) session may still write to. */
const IMPERSONATION_WRITE_ALLOWED = new Set(['/api/platform/impersonation/stop']);

/**
 * "View as" is read-only (AUTH_PLATFORM_PLAN.md 2.5): while a platform admin impersonates someone,
 * every non-GET/HEAD request except stopping is refused with 403 impersonation_read_only.
 */
export function impersonationGuard(method: string, pathname: string, session: { impersonatedBy: string | null } | null): void {
  if (!session?.impersonatedBy || method === 'GET' || method === 'HEAD') return;
  if (IMPERSONATION_WRITE_ALLOWED.has(pathname)) return;
  throw new HttpError(403, 'You are viewing as another user (read-only). Stop viewing to make changes.', 'impersonation_read_only');
}
