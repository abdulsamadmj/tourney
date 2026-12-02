/**
 * Platform console API: /api/platform/* (docs/design/AUTH_PLATFORM_PLAN.md section 3.3).
 *
 * WP-C: implement every handler. Rules:
 *   - First line of every handler: requirePlatformAdmin(c) (401 signed out, 404 otherwise), except
 *     stopImpersonation (needs a session with impersonatedBy).
 *   - Every write puts auditStatement(c, {...}) (worker/platform/audit.ts) in the SAME db.batch as
 *     the change. Never put a password or token in `detail`.
 *   - Types: src/types/platform.ts. Settings: worker/platform/settings.ts (validateSettingsPatch,
 *     settingStatements, getSettings). Storage column: worker/platform/storage.ts storageInfo(row).
 *   - Disabling a user: disabled = 1 (+ disabled_reason), delete their rows in auth_sessions AND sessions.
 *   - Platform admin grant/revoke writes platform_role AND is_platform_admin (rollback mirror).
 *   - reset-password: generateTempPassword() -> (await getEngine(c)).adminSetPassword -> must_change_password = 1,
 *     sessions ended; returns { temp_password } once, never logged or audited with the value.
 *   - impersonate: (await getEngine(c)).impersonate(c, userId), forward setCookies; stop: stopImpersonating.
 * The stubs below already enforce the access rule so the surface is invisible before WP-C lands.
 */
import { requirePlatformAdmin, requireUser, type Ctx } from '../context';
import { badRequest, notImplemented } from '../http';

type Params = Record<string, string>;
type Handler = (c: Ctx, p: Params) => Promise<Response>;

/** Stub: access rule first, then 501. */
const stub =
  (what: string): Handler =>
  async c => {
    requirePlatformAdmin(c);
    throw notImplemented(what); // WP-C:
  };

/** GET /api/platform/overview -> PlatformOverview */
export const overview = stub('Platform overview');
/** GET /api/platform/users?q=&kind=&status=&cursor= -> PlatformUsersPage */
export const users = stub('Platform users');
/** GET /api/platform/users/:id -> PlatformUserDetail */
export const user = stub('Platform user');
/** POST /api/platform/users/:id/disable {reason?} -> OkResult */
export const disableUser = stub('Disable user');
/** POST /api/platform/users/:id/enable -> OkResult */
export const enableUser = stub('Enable user');
/** POST /api/platform/users/:id/sign-out -> OkResult */
export const signOutUser = stub('Sign out user');
/** POST /api/platform/users/:id/reset-password -> ResetPasswordResult */
export const resetPassword = stub('Reset password');
/** POST /api/platform/users/:id/platform-admin {grant} -> OkResult */
export const setPlatformAdmin = stub('Platform admin role');
/** DELETE /api/platform/users/:id {confirm_email} -> OkResult (409 owns_tournaments) */
export const deleteUser = stub('Delete user');
/** POST /api/platform/users/:id/impersonate -> OkResult + session cookies */
export const impersonate = stub('View as');

/** GET /api/platform/tournaments?q=&status=&cursor= -> PlatformTournamentsPage */
export const tournaments = stub('Platform tournaments');
/** POST /api/platform/tournaments/:id/disable {reason?, force?} -> OkResult */
export const disableTournament = stub('Disable tournament');
/** POST /api/platform/tournaments/:id/enable -> OkResult */
export const enableTournament = stub('Enable tournament');
/** POST /api/platform/tournaments/:id/visibility {is_public} -> OkResult */
export const setVisibility = stub('Tournament visibility');
/** POST /api/platform/tournaments/:id/transfer {user_id} -> OkResult */
export const transferTournament = stub('Transfer tournament');
/** DELETE /api/platform/tournaments/:id {confirm_name} -> OkResult (409 auction_live) */
export const deleteTournament = stub('Delete tournament');

/** GET /api/platform/settings -> PlatformSettingsResponse */
export const getSettings = stub('Platform settings');
/** PATCH /api/platform/settings PlatformSettingsPatch -> PlatformSettingsResponse */
export const patchSettings = stub('Platform settings');

/** GET /api/platform/audit?action=&target=&cursor= -> AuditPage */
export const audit = stub('Audit log');
/** GET /api/platform/abuse -> AbuseReport */
export const abuse = stub('Abuse report');
/** POST /api/platform/abuse/disable-ip {ip} -> DisableIpResult */
export const disableIp = stub('Disable by IP');

/** POST /api/platform/impersonation/stop (the impersonated session itself; no platform-admin check). */
export async function stopImpersonation(c: Ctx, _p: Params): Promise<Response> {
  requireUser(c);
  if (!c.session?.impersonatedBy) throw badRequest('Not viewing as anyone.');
  throw notImplemented('Stop viewing as'); // WP-C:
}
