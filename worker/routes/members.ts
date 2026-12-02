/**
 * Co-admins: member list, co-admin invite links (/join#<token>), leave / remove.
 *
 * WP2 owns this file. Contract: docs/design/MULTI_TENANT.md sections 2.4 and 3.1; table
 * member_invites (migration 0005, only the SHA-256 of the token is stored, single use,
 * MEMBER_INVITE_TTL_DAYS). Shared types: src/types/tenancy.ts.
 */
import type { Ctx } from '../context';
import { notImplemented } from '../http';

type Params = Record<string, string>;

/** GET /api/tournaments/:id/members (admin) -> MembersList (invites for the owner only) */
export async function list(_c: Ctx, _p: Params): Promise<Response> {
  // WP2
  throw notImplemented('Listing members');
}

/** POST /api/tournaments/:id/member-invites {label?} (owner) -> 201 MemberInviteLink */
export async function createInvite(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: MAX_CO_ADMINS_PER_TOURNAMENT, MAX_OPEN_MEMBER_INVITES, memberInviteRateRule.
  throw notImplemented('Creating a co-admin invite');
}

/** DELETE /api/tournaments/:id/member-invites/:inviteId (owner) -> {success: true} */
export async function revokeInvite(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: the invite must belong to :id (404 otherwise).
  throw notImplemented('Revoking a co-admin invite');
}

/** DELETE /api/tournaments/:id/members/:userId (owner, or an admin removing themself) -> {success: true} */
export async function removeMember(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: 400 owner_cannot_leave.
  throw notImplemented('Removing a member');
}

/** POST /api/member-invites/preview {token} (anyone) -> MemberInvitePreview */
export async function previewInvite(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: 401 invite_invalid / invite_expired / invite_revoked / invite_used; IP fail limit.
  throw notImplemented('Previewing a co-admin invite');
}

/** POST /api/member-invites/accept {token} (organiser) -> AcceptedInvite */
export async function acceptInvite(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: 403 captain_account, 403 quota_members; one guarded batch (accepted_at IS NULL AND revoked_at IS NULL).
  throw notImplemented('Accepting a co-admin invite');
}
