/**
 * Who may run a match (docs/design/MATCHDAY.md, roles): the tournament's owner, its co-admins,
 * platform admins, and its active referees (tournament_referees, 0015). A referee account is an
 * auth user with a profiles row of kind 'captain' and NO tournament, so every other check in the app
 * (tournamentRole, scopedActor, captain routes, admin routes) gives it nothing; only the routes that
 * call these helpers let it in.
 */
import type { Tournament } from '../../src/types/database.types';
import { blockedByDisable, roleAtLeast, tournamentRole, viewError, type Ctx } from '../context';
import { findTournament } from '../db/queries';
import { HttpError, forbidden, notFound, unauthorized } from '../http';

export type MatchControlRole = 'admin' | 'referee';

/** Whether `userId` is an active (not revoked) referee of the tournament. */
export async function isReferee(db: D1Database, userId: string, tournamentId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM tournament_referees WHERE tournament_id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(tournamentId, userId)
    .first<{ ok: number }>();
  return !!row;
}

/** A referee-shaped account: kind 'captain' without a captain tournament (organisers and captains never are). */
export function mayBeReferee(c: Ctx): boolean {
  const a = c.session?.actor;
  return !!a && a.role === 'captain' && !a.captainTournamentId;
}

/** The session's match-control role in a tournament, or null. One D1 read for non-admins. */
export async function matchControlRole(c: Ctx, tournamentId: string): Promise<MatchControlRole | null> {
  const actor = c.session?.actor;
  if (!actor || blockedByDisable(actor, tournamentId)) return null;
  if (roleAtLeast(tournamentRole(c, tournamentId), 'admin')) return 'admin';
  if (!mayBeReferee(c)) return null;
  return (await isReferee(c.env.DB, actor.userId, tournamentId)) ? 'referee' : null;
}

/** 401 signed out, 403 tournament_disabled / forbidden without the right. */
export async function requireMatchControl(c: Ctx, tournamentId: string): Promise<MatchControlRole> {
  const actor = c.session?.actor;
  if (!actor) throw unauthorized();
  if (blockedByDisable(actor, tournamentId)) throw new HttpError(403, 'This tournament has been disabled by the platform.', 'tournament_disabled');
  const role = await matchControlRole(c, tournamentId);
  if (!role) throw forbidden('Only the referees and admins of this tournament can run its matches.');
  return role;
}

/**
 * visibleTournament() that also lets the tournament's referees see a private tournament (the
 * referee console, its realtime socket). Same errors otherwise.
 */
export async function visibleOrReferee(c: Ctx, tournamentId: string): Promise<Tournament> {
  const t = await findTournament(c.env.DB, { id: tournamentId });
  if (!t) throw notFound('Tournament not found');
  const err = viewError(c, t);
  if (!err) return t;
  if (err.code === 'not_found' && !t.disabled_at && mayBeReferee(c) && (await isReferee(c.env.DB, c.session!.actor.userId, t.id))) return t;
  throw err;
}
