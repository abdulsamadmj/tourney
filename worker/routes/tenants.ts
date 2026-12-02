/**
 * Tournaments as tenants: list mine, slug check, create, delete, transfer ownership.
 *
 * WP2 owns this file. Contract: docs/design/MULTI_TENANT.md sections 2.4 (roles), 3.1 (endpoints,
 * behaviour) and 6.2 (caps and rate limits in worker/limits.ts). Shared types: src/types/tenancy.ts.
 * Slug rules: src/lib/tournament/slug.ts (slugProblem, suggestSlug).
 */
import type { Ctx } from '../context';
import { notImplemented } from '../http';

type Params = Record<string, string>;

/** GET /api/tournaments (user) -> TournamentSummary[], owner first then newest. */
export async function list(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: requireUser; memberships of the session (platform admin: own memberships only).
  throw notImplemented('Listing tournaments');
}

/** GET /api/slug-check?slug= (organiser) -> SlugCheck */
export async function slugCheck(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: requireOrganiser; slugProblem() then a lookup; suggestion via suggestSlug().
  throw notImplemented('Slug check');
}

/** POST /api/tournaments (organiser) CreateTournamentInput -> 201 TournamentBundle (viewer owner) */
export async function create(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: quota MAX_TOURNAMENTS_PER_ACCOUNT, tournamentCreateRateRule, one D1 batch:
  // tournaments + tournament_settings + auctions + tournament_members (owner).
  throw notImplemented('Creating a tournament');
}

/** DELETE /api/tournaments/:id {confirm_name} (owner) -> {success: true} */
export async function remove(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: name_mismatch, auction_live; delete captain accounts + tournament in one batch;
  // R2 prefix cleanup in waitUntil.
  throw notImplemented('Deleting a tournament');
}

/** POST /api/tournaments/:id/transfer {user_id} (owner) -> {success: true} */
export async function transfer(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: target must be an admin member (400 not_a_member); demote first, then promote, one batch.
  throw notImplemented('Transferring ownership');
}
