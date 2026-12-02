/**
 * WP1: DELETE THIS FILE. Temporary shims so the existing routes compile and behave exactly as
 * before multi-tenancy (global profiles.role check) until the WP1 authorisation sweep replaces
 * every call with requireTournamentRole / requireRowRole / visibleTournament / scopedActor
 * (worker/context.ts, route table in docs/design/MULTI_TENANT.md section 2.4).
 *
 * Checklist for WP1: `grep -rn "legacyAuth\|requireAdmin\|isAdmin(" worker` must return nothing.
 */
import { requireUser, type Ctx } from './context';
import type { Actor } from './auth/session';
import { forbidden } from './http';

/** @deprecated WP1: replace with requireTournamentRole(c, tournamentId, 'admin') or requireRowRole(). */
export function requireAdmin(c: Ctx): Actor {
  const actor = requireUser(c);
  if (actor.role !== 'admin') throw forbidden('Admin access required');
  return actor;
}

/** @deprecated WP1: replace with canView() / tournamentRole(). */
export const isAdmin = (c: Ctx) => c.session?.actor.role === 'admin';
