/**
 * /api/auth/*: cookie sessions (replaces Supabase Auth). Admins sign in with email +
 * password (PBKDF2, the only PBKDF2 on any request); captains with an invite link.
 */
import { INVITE_SESSION_DAYS, hashInviteToken, inviteState, isInviteToken, isPlaceholderEmail } from '../auth/invite';
import { dummyHash, hashIterations, hashPassword, iterationsFrom, needsRehash, passwordProblem, verifyPassword } from '../auth/password';
import { clearSessionCookie, clientIp, createSession, destroySession, sessionCookie } from '../auth/session';
import { turnstileMode } from '../auth/turnstile';
import type { AppConfig, Membership, SessionPayload } from '../../src/types/tenancy';
import { requireUser, type Ctx } from '../context';
import { findCaptainTeam, getProfile } from '../db/queries';
import { HttpError, badRequest, json, readJson, str } from '../http';
import { APP_LIMITS } from '../limits';

const WINDOW_MINUTES = 15;
const MAX_FAILS_PER_EMAIL = 8;
const MAX_FAILS_PER_IP = 30;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** SIGNUP_MODE var: open | invite | closed (anything else: closed). */
export function signupMode(env: Env): AppConfig['signup'] {
  const v = (env.SIGNUP_MODE ?? '').trim().toLowerCase();
  return v === 'open' || v === 'invite' ? v : 'closed';
}

/**
 * Platform configuration for the SPA (inside every SessionPayload). Sign-up is reported `closed`
 * when the mode is closed, or when no Turnstile secret is set outside localhost (sign-up would 503).
 * On localhost without a secret Turnstile is skipped, so sign-up follows the mode.
 */
export function appConfig(c: Pick<Ctx, 'env' | 'url'>): AppConfig {
  const mode = signupMode(c.env);
  return {
    signup: turnstileMode(c) === 'unavailable' ? 'closed' : mode,
    turnstile_site_key: c.env.TURNSTILE_SITE_KEY?.trim() || null,
    email: false,
    default_tournament_slug: c.env.DEFAULT_TOURNAMENT_SLUG?.trim() || null,
    limits: { ...APP_LIMITS },
  };
}

/** Payload for a signed-out browser. */
export function signedOutPayload(c: Ctx): SessionPayload {
  return { user: null, profile: null, captainTeam: null, captainTournament: null, memberships: [], config: appConfig(c) };
}

/**
 * Session payload for /api/auth/me, /login, /signup and /invite: profile, captain team and
 * tournament, memberships (owner first, then newest) and the platform config.
 */
export async function sessionPayload(c: Ctx, userId: string, email: string, mustChangePassword: boolean): Promise<SessionPayload> {
  const db = c.env.DB;
  const [profile, captainTeam, extra] = await Promise.all([
    getProfile(db, userId),
    findCaptainTeam(db, userId),
    db.batch([
      db.prepare('SELECT email_verified_at, is_platform_admin FROM auth_users WHERE id = ?').bind(userId),
      db
        .prepare(
          `SELECT t.id, t.slug, t.name FROM profiles p JOIN tournaments t ON t.id = p.tournament_id
            WHERE p.id = ? AND p.role = 'captain'`,
        )
        .bind(userId),
      db
        .prepare(
          `SELECT m.tournament_id, t.slug, t.name, m.role, t.status, t.tournament_date, t.logo_url
             FROM tournament_members m JOIN tournaments t ON t.id = m.tournament_id
            WHERE m.user_id = ?
            ORDER BY m.role = 'owner' DESC, t.created_at DESC`,
        )
        .bind(userId),
    ]),
  ]);
  const user = (extra[0].results[0] ?? null) as { email_verified_at: string | null; is_platform_admin: number } | null;
  const captainTournament = (extra[1].results[0] ?? null) as { id: string; slug: string; name: string } | null;
  const isCaptain = profile?.role === 'captain';
  return {
    user: {
      id: userId,
      email: isPlaceholderEmail(email) ? null : email,
      must_change_password: mustChangePassword,
      email_verified: Boolean(user?.email_verified_at),
      is_platform_admin: user?.is_platform_admin === 1,
    },
    profile,
    captainTeam: isCaptain ? captainTeam : null,
    captainTournament: isCaptain ? captainTournament : null,
    memberships: isCaptain ? [] : (extra[2].results as unknown as Membership[]),
    config: appConfig(c),
  };
}

/** GET /api/auth/me: current session (200 with nulls when signed out, so no console noise). */
export async function me(c: Ctx): Promise<Response> {
  if (!c.session) return json(signedOutPayload(c));
  const { actor, mustChangePassword } = c.session;
  return json(await sessionPayload(c, actor.userId, actor.email, mustChangePassword));
}

/** POST /api/auth/login {email, password} */
export async function login(c: Ctx): Promise<Response> {
  const body = await readJson(c.request, 4096);
  const email = (str(body, 'email', { required: true, max: 254 }) ?? '').trim().toLowerCase();
  const password = str(body, 'password', { required: true, max: 256 }) ?? '';
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address.');

  const db = c.env.DB;
  const ip = clientIp(c.request);
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const [byEmail, byIp] = await db.batch<{ n: number }>([
    db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE email = ? AND attempted_at > ?').bind(email, since),
    db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND attempted_at > ?').bind(ip, since),
  ]);
  if ((byEmail.results[0]?.n ?? 0) >= MAX_FAILS_PER_EMAIL || (byIp.results[0]?.n ?? 0) >= MAX_FAILS_PER_IP) {
    throw new HttpError(429, `Too many failed sign-in attempts. Try again in ${WINDOW_MINUTES} minutes.`, 'rate_limited');
  }

  const user = await db
    .prepare('SELECT id, email, password_hash, disabled, must_change_password FROM auth_users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string; password_hash: string; disabled: number; must_change_password: number }>();
  // Always run one PBKDF2 at the configured cost, so unknown emails and password-less
  // (invite-only) accounts take as long as wrong passwords.
  const iterations = iterationsFrom(c.env.PASSWORD_HASH_ITERATIONS);
  const stored = user && hashIterations(user.password_hash) !== null ? user.password_hash : null;
  const valid = (await verifyPassword(password, stored ?? dummyHash(iterations))) && stored !== null;
  const profile = user && valid ? await getProfile(db, user.id) : null;
  if (!user || !valid || user.disabled === 1 || !profile) {
    await db.prepare('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)').bind(email, ip, new Date().toISOString()).run();
    // Opportunistic cleanup of old attempts.
    c.exec.waitUntil(db.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(since).run());
    throw new HttpError(401, 'Invalid email or password.', 'invalid_credentials');
  }

  const now = new Date().toISOString();
  const statements = [
    db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(now, user.id),
    db.prepare('DELETE FROM login_attempts WHERE email = ?').bind(email),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(user.id, now),
  ];
  // Cost changed since this hash was made (PASSWORD_HASH_ITERATIONS raised or lowered):
  // re-hash now. This costs a second PBKDF2 on this one sign-in only.
  if (needsRehash(user.password_hash, iterations)) {
    statements.push(
      db.prepare('UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(password, iterations), now, user.id),
    );
  }
  await db.batch(statements);
  const { token, maxAge } = await createSession(c.env, user.id, c.request);
  const payload = await sessionPayload(c, user.id, user.email, user.must_change_password === 1);
  return json(payload, 200, { 'set-cookie': sessionCookie(c.request, token, maxAge) });
}

const INVITE_FAIL_KEY = '#invite';

const INVITE_ERRORS = {
  invalid: 'This invite link is not valid. Check that you opened the whole link, or ask the organiser for a new one.',
  revoked: 'This invite link was turned off by the organiser. Ask them for a new one.',
  expired: 'This invite link has expired. Ask the organiser for a new one.',
} as const;

/**
 * Where a signed-in user lands after an invite link: the captain's tournament auction
 * (`/t/<slug>/captain/auction`), or `/dashboard` for an organiser account. A captain not bound
 * to a tournament gets the old path, which the SPA's LegacyRedirect resolves.
 */
export function inviteLanding(role: string | undefined, tournamentSlug: string | null | undefined): string {
  if (role === 'admin') return '/dashboard';
  return tournamentSlug ? `/t/${encodeURIComponent(tournamentSlug)}/captain/auction` : '/captain/auction';
}

/**
 * POST /api/auth/invite {token}: sign in with a captain invite link. The SPA route /invite
 * reads the token from the URL fragment and posts it here as JSON; the response sets a
 * 30-day session cookie and names the page to open (`redirect`). A classic form post
 * (application/x-www-form-urlencoded) gets a 303 redirect instead, so it also works without
 * the SPA. Costs one SHA-256 and a few D1 queries: no PBKDF2.
 */
export async function invite(c: Ctx): Promise<Response> {
  const type = (c.request.headers.get('content-type') ?? '').toLowerCase();
  const isForm = type.startsWith('application/x-www-form-urlencoded');
  let token: unknown;
  if (isForm) {
    const text = await c.request.text();
    if (text.length > 1024) throw badRequest('Request body too large');
    token = new URLSearchParams(text).get('token');
  } else {
    token = (await readJson(c.request, 1024)).token;
  }

  const db = c.env.DB;
  const ip = clientIp(c.request);
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const fails = await db
    .prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND attempted_at > ?')
    .bind(ip, since)
    .first<{ n: number }>();
  if ((fails?.n ?? 0) >= MAX_FAILS_PER_IP) {
    throw new HttpError(429, `Too many failed sign-in attempts. Try again in ${WINDOW_MINUTES} minutes.`, 'rate_limited');
  }

  const row = isInviteToken(token)
    ? await db
        .prepare(
          `SELECT i.id, i.user_id, i.expires_at, i.revoked_at, u.email, u.disabled, u.must_change_password, p.role,
                  t.slug AS tournament_slug
             FROM invites i JOIN auth_users u ON u.id = i.user_id JOIN profiles p ON p.id = u.id
             LEFT JOIN tournaments t ON t.id = p.tournament_id
            WHERE i.token_hash = ?`,
        )
        .bind(await hashInviteToken(token))
        .first<{
          id: string;
          user_id: string;
          expires_at: string;
          revoked_at: string | null;
          email: string;
          disabled: number;
          must_change_password: number;
          role: string;
          tournament_slug: string | null;
        }>()
    : null;
  const state = !row || row.disabled === 1 ? 'invalid' : inviteState(row, Date.now());
  if (!row || state !== 'active') {
    await db.prepare('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)').bind(INVITE_FAIL_KEY, ip, new Date().toISOString()).run();
    throw new HttpError(401, INVITE_ERRORS[state === 'active' ? 'invalid' : state], `invite_${state === 'active' ? 'invalid' : state}`);
  }

  // Replace whatever session this browser had (another captain, an old link).
  if (c.session) await destroySession(c.env, c.request);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE invites SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').bind(now, row.id),
    db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(now, row.user_id),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(row.user_id, now),
  ]);
  const { token: sessionToken, maxAge } = await createSession(c.env, row.user_id, c.request, { days: INVITE_SESSION_DAYS, inviteId: row.id });
  const cookie = sessionCookie(c.request, sessionToken, maxAge);
  const redirect = inviteLanding(row.role, row.tournament_slug);
  if (isForm) {
    return new Response(null, { status: 303, headers: { location: redirect, 'set-cookie': cookie, 'cache-control': 'no-store' } });
  }
  const payload = await sessionPayload(c, row.user_id, row.email, row.must_change_password === 1);
  return json({ ...payload, redirect }, 200, { 'set-cookie': cookie });
}

/** POST /api/auth/logout */
export async function logout(c: Ctx): Promise<Response> {
  await destroySession(c.env, c.request);
  return json({ success: true }, 200, { 'set-cookie': clearSessionCookie(c.request) });
}

/** POST /api/auth/password {current_password, new_password}: also signs out other sessions. */
export async function changePassword(c: Ctx): Promise<Response> {
  const actor = requireUser(c);
  const body = await readJson(c.request, 4096);
  const current = str(body, 'current_password', { required: true, max: 256 }) ?? '';
  const next = body.new_password;
  const problem = passwordProblem(next);
  if (problem) throw badRequest(problem);
  const db = c.env.DB;
  const row = await db.prepare('SELECT password_hash FROM auth_users WHERE id = ?').bind(actor.userId).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    throw new HttpError(401, 'Current password is incorrect.', 'invalid_credentials');
  }
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE auth_users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?')
      .bind(await hashPassword(next as string, iterationsFrom(c.env.PASSWORD_HASH_ITERATIONS)), now, actor.userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(actor.userId, c.session!.sessionId),
  ]);
  return json({ success: true });
}
