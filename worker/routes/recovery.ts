/**
 * Break-glass recovery link (docs/PLATFORM_ADMIN.md, "Lockout recovery"): the only way an
 * organiser signs in without Google. It cannot be requested in the app: someone with D1 access
 * mints it with `node scripts/cf-platform.ts recovery-link <email>`, which prints the SQL that stores
 * the SHA-256 of a random 32-byte token in auth_verifications (identifier `recovery:<hex>`, value
 * `{"user_id": ...}`, 15 minutes) and the link `https://<origin>/recover#<token>`.
 *
 * POST /api/auth/recover {token} -> SessionPayload & {redirect: '/account'}
 *   1. Rate limits first, always on (RATE_LIMITS=off does not apply here) and failing closed: every
 *      attempt is recorded before the token is looked at (RECOVERY_RULES), and a limiter error
 *      refuses the request.
 *   2. The row is deleted as it is read: single use, also when it turns out expired or refused.
 *   3. The account must be an enabled organiser (never a captain).
 *   4. One organiser session (the engine) and the audit row `user.recovery_login`; the browser's
 *      previous session ends (one identity per browser). The SPA then opens /account, where the
 *      organiser connects a Google account (that replaces the one they lost).
 */
import { getEngine, withCookies } from '../auth/engine';
import { isInviteToken, sha256Hex } from '../auth/invite';
import { clearSessionCookie, clientIp, destroyOrganiserSession, destroySession, isDisabled } from '../auth/session';
import type { Ctx } from '../context';
import { HttpError, json, readJson } from '../http';
import { enforceRate, type RateRule } from '../limits';
import { auditStatement } from '../platform/audit';
import { sessionPayload } from './auth';

type Params = Record<string, string>;

/** auth_verifications.identifier prefix of recovery tokens. */
export const RECOVERY_PREFIX = 'recovery:';
/** Lifetime of a recovery link (the script writes it; the route checks expires_at). */
export const RECOVERY_MINUTES = 15;
export const RECOVERY_PER_IP_HOUR = 5;
export const RECOVERY_GLOBAL_HOUR = 30;
/** Where the SPA goes after a recovery sign-in. */
export const RECOVERY_LANDING = '/account';

/** Attempts per IP and platform-wide, per hour. Applied with `always` (fail closed, no off switch). */
export function recoveryRateRules(ip: string): RateRule[] {
  return [
    { bucket: 'recovery_global', key: '*', max: RECOVERY_GLOBAL_HOUR, windowSec: 3600, message: 'Too many recovery attempts. Try again later.' },
    { bucket: 'recovery_ip', key: ip, max: RECOVERY_PER_IP_HOUR, windowSec: 3600, message: 'Too many recovery attempts. Try again in an hour.' },
  ];
}

/** auth_verifications.identifier of a token: the prefix and the SHA-256 hex (the token itself is never stored). */
export async function recoveryIdentifier(token: string): Promise<string> {
  return `${RECOVERY_PREFIX}${await sha256Hex(token)}`;
}

const invalid = () =>
  new HttpError(401, 'This recovery link is not valid or was already used. Ask the platform admin for a new one.', 'recovery_invalid');

/** POST /api/auth/recover {token} */
export async function redeem(c: Ctx, _p: Params): Promise<Response> {
  // Fail closed: if the limiter cannot count or record, enforceRate throws and nothing is redeemed.
  await enforceRate(c, recoveryRateRules(clientIp(c.request)), { always: true });
  const token = (await readJson(c.request, 1024)).token;
  if (!isInviteToken(token)) throw invalid();

  const db = c.env.DB;
  // Single use: the row is gone whatever happens next.
  const row = await db
    .prepare('DELETE FROM auth_verifications WHERE identifier = ? RETURNING value, expires_at')
    .bind(await recoveryIdentifier(token))
    .first<{ value: string; expires_at: string }>();
  if (!row) throw invalid();
  const expires = Date.parse(row.expires_at);
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    throw new HttpError(401, 'This recovery link has expired. Ask the platform admin for a new one.', 'recovery_expired');
  }
  let userId: unknown = null;
  try {
    userId = (JSON.parse(row.value) as { user_id?: unknown }).user_id;
  } catch {
    userId = null;
  }
  if (typeof userId !== 'string' || !userId) throw invalid();

  const user = await db
    .prepare(
      `SELECT u.id, u.email, u.disabled, u.disabled_until, p.role FROM auth_users u LEFT JOIN profiles p ON p.id = u.id WHERE u.id = ?`,
    )
    .bind(userId)
    .first<{ id: string; email: string; disabled: number; disabled_until: string | null; role: string | null }>();
  if (!user || user.role !== 'admin') throw invalid();
  if (isDisabled(user.disabled, user.disabled_until)) throw new HttpError(403, 'This account has been disabled.', 'account_disabled');

  // The audit row goes in the same batch as the new session.
  const audit = auditStatement(c, {
    action: 'user.recovery_login',
    target_type: 'user',
    target_id: user.id,
    target_label: user.email,
    actor: { userId: user.id, email: user.email },
  });
  const { setCookies } = await (await getEngine(c)).signInUser(c, user.id, [audit]);
  // One identity per browser: whatever this browser had before ends here.
  await Promise.all([destroySession(c.env, c.request), destroyOrganiserSession(c.env, c.request)]);
  const payload = await sessionPayload({ ...c, session: null }, user.id, user.email);
  return json({ ...payload, redirect: RECOVERY_LANDING }, 200, withCookies({ 'set-cookie': clearSessionCookie(c.request) }, setCookies));
}
