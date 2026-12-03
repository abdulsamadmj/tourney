/**
 * /api/auth/*: cookie sessions. Organisers sign in with email + password through the auth engine
 * (worker/auth/engine.ts; PBKDF2 is the only expensive step; organiser sessions in auth_sessions);
 * captains with an invite link (own `sessions` table, no engine). docs/design/AUTH_PLATFORM_PLAN.md 3.2.
 *
 * Google sign-in: routes/google.ts. AppConfig.google and the effective sign-up mode come from the
 * platform settings (read in the same batch as the rest of the session payload).
 */
import { getEngine, withCookies } from '../auth/engine';
import { INVITE_SESSION_DAYS, hashInviteToken, inviteState, isInviteToken, isPlaceholderEmail } from '../auth/invite';
import { passwordProblem } from '../auth/password';
import {
  clearOrganiserCookies,
  clearSessionCookie,
  clientIp,
  createSession,
  destroyOrganiserSession,
  destroySession,
  sessionCookie,
  ttlDays,
} from '../auth/session';
import { SETTINGS_SQL, getSettings, parseSettingRows, signupModeVar, stricterMode } from '../platform/settings';
import { turnstileMode } from '../auth/turnstile';
import type { PlatformSettings } from '../../src/types/platform';
import type { AppConfig, Membership, SessionPayload } from '../../src/types/tenancy';
import { requireUser, type Ctx } from '../context';
import { findCaptainTeam, getProfile } from '../db/queries';
import { HttpError, badRequest, json, readJson, str } from '../http';
import { APP_LIMITS } from '../limits';
import { googleEnabledWith } from './google';

const WINDOW_MINUTES = 15;
const MAX_FAILS_PER_EMAIL = 8;
const MAX_FAILS_PER_IP = 30;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** SIGNUP_MODE var: open | invite | closed (anything else: closed). The setting can only make it stricter. */
export function signupMode(env: Env): AppConfig['signup'] {
  return signupModeVar(env);
}

/**
 * Platform configuration for the SPA, from already loaded settings (pure). Sign-up is the stricter of
 * the SIGNUP_MODE var (kill switch) and the signup_mode setting, and is reported `closed` when no
 * Turnstile secret is set outside localhost (password sign-up would 503). On localhost without a
 * secret Turnstile is skipped, so sign-up follows the mode. `google`: both Google secrets are set and
 * the setting google_signin is on.
 */
export function buildAppConfig(c: Pick<Ctx, 'env' | 'url'>, settings: PlatformSettings): AppConfig {
  const mode = stricterMode(signupMode(c.env), settings.signup_mode);
  return {
    signup: turnstileMode(c) === 'unavailable' ? 'closed' : mode,
    // Only ask the browser for a Turnstile token when the server will check one (secret set).
    turnstile_site_key: turnstileMode(c) === 'required' ? c.env.TURNSTILE_SITE_KEY?.trim() || null : null,
    email: false,
    default_tournament_slug: c.env.DEFAULT_TOURNAMENT_SLUG?.trim() || null,
    // The owned-tournaments cap is a platform setting (effectiveLimits reads the same row), so the
    // dashboard's "n of N" matches what POST /api/tournaments enforces.
    limits: { ...APP_LIMITS, tournaments_per_account: settings.tournaments_per_account },
    google: googleEnabledWith(c.env, settings),
  };
}

/** Platform configuration for the SPA (inside every SessionPayload). One settings query per request. */
export async function appConfig(c: Pick<Ctx, 'env' | 'url'>): Promise<AppConfig> {
  return buildAppConfig(c, await getSettings(c));
}

/** Payload for a signed-out browser (one query: the platform settings). */
export async function signedOutPayload(c: Ctx): Promise<SessionPayload> {
  return { user: null, impersonation: null, profile: null, captainTeam: null, captainTournament: null, memberships: [], config: await appConfig(c) };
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
      db
        .prepare(
          `SELECT u.email_verified, u.platform_role,
                  EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential' AND a.password IS NOT NULL) AS has_password,
                  EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'google') AS google_linked
             FROM auth_users u WHERE u.id = ?`,
        )
        .bind(userId),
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
      db.prepare(SETTINGS_SQL),
    ]),
  ]);
  const settings = parseSettingRows((extra[3].results ?? []) as { key: string; value: string }[]);
  const user = (extra[0].results[0] ?? null) as { email_verified: number; platform_role: string; has_password: number; google_linked: number } | null;
  const captainTournament = (extra[1].results[0] ?? null) as { id: string; slug: string; name: string } | null;
  const isCaptain = profile?.role === 'captain';
  return {
    user: {
      id: userId,
      email: isPlaceholderEmail(email) ? null : email,
      must_change_password: mustChangePassword,
      email_verified: user?.email_verified === 1,
      is_platform_admin: user?.platform_role === 'admin',
      has_password: user?.has_password === 1,
      google_linked: user?.google_linked === 1,
    },
    impersonation:
      c.session?.impersonatedBy && c.session.actor.userId === userId
        ? { by_email: c.session.impersonatorEmail ?? '', expires_at: c.session.expiresAt }
        : null,
    profile,
    captainTeam: isCaptain ? captainTeam : null,
    captainTournament: isCaptain ? captainTournament : null,
    memberships: isCaptain ? [] : (extra[2].results as unknown as Membership[]),
    config: buildAppConfig(c, settings),
  };
}

/** GET /api/auth/me: current session (200 with nulls when signed out, so no console noise). */
export async function me(c: Ctx): Promise<Response> {
  if (!c.session) return json(await signedOutPayload(c));
  const { actor, mustChangePassword } = c.session;
  // Sliding expiry for organiser sessions happens here only, and loads the engine only when due.
  const refreshed = sessionDueForRefresh(c) ? await (await getEngine(c)).refresh(c) : { setCookies: [] };
  return json(await sessionPayload(c, actor.userId, actor.email, mustChangePassword), 200, withCookies(undefined, refreshed.setCookies));
}

/** Organiser sessions are extended once older than a day (better-auth's updateAge); skip the engine otherwise. */
export function sessionDueForRefresh(c: Pick<Ctx, 'session' | 'env'>, now = Date.now()): boolean {
  const s = c.session;
  if (!s || s.kind !== 'organiser' || s.impersonatedBy) return false;
  const ttlMs = ttlDays(c.env) * 86_400_000;
  return Date.parse(s.expiresAt) - ttlMs + 86_400_000 <= now;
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

  // One PBKDF2 either way (unknown email, password-less account, wrong password); a disabled
  // account gets the same 401 as a wrong password.
  const engine = await getEngine(c);
  let signedIn: Awaited<ReturnType<typeof engine.signInEmail>> = null;
  try {
    signedIn = await engine.signInEmail(c, email, password);
  } catch (e) {
    if (!(e instanceof HttpError && e.code === 'account_disabled')) throw e;
  }
  if (!signedIn) {
    await db.prepare('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)').bind(email, ip, new Date().toISOString()).run();
    // Opportunistic cleanup of old attempts.
    c.exec.waitUntil(db.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(since).run());
    throw new HttpError(401, 'Invalid email or password.', 'invalid_credentials');
  }

  const user = await db
    .prepare('SELECT id, email, must_change_password FROM auth_users WHERE id = ?')
    .bind(signedIn.userId)
    .first<{ id: string; email: string; must_change_password: number }>();
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('DELETE FROM login_attempts WHERE email = ?').bind(email),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(signedIn.userId, now),
  ]);
  // One identity per browser: an organiser sign-in ends the tf_session one (and a previous
  // organiser session of this browser, which the new cookie replaces).
  if (c.session?.kind === 'legacy') await destroySession(c.env, c.request);
  else if (c.session?.kind === 'organiser') await destroyOrganiserSession(c.env, c.request);
  const payload = await sessionPayload(c, signedIn.userId, user?.email ?? email, user?.must_change_password === 1);
  return json(payload, 200, withCookies({ 'set-cookie': clearSessionCookie(c.request) }, signedIn.setCookies));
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

  // Replace whatever session this browser had (another captain, an old link, an organiser).
  if (c.session) await Promise.all([destroySession(c.env, c.request), destroyOrganiserSession(c.env, c.request)]);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE invites SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').bind(now, row.id),
    db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(now, row.user_id),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(row.user_id, now),
  ]);
  const { token: sessionToken, maxAge } = await createSession(c.env, row.user_id, c.request, { days: INVITE_SESSION_DAYS, inviteId: row.id });
  const cookie = sessionCookie(c.request, sessionToken, maxAge);
  const cookies = withCookies({ 'set-cookie': cookie }, clearOrganiserCookies(c.request));
  const redirect = inviteLanding(row.role, row.tournament_slug);
  if (isForm) {
    cookies.set('location', redirect);
    cookies.set('cache-control', 'no-store');
    return new Response(null, { status: 303, headers: cookies });
  }
  // The new captain session is not c.session: no impersonation, no organiser fields.
  const payload = await sessionPayload({ ...c, session: null }, row.user_id, row.email, row.must_change_password === 1);
  return json({ ...payload, redirect }, 200, cookies);
}

/** POST /api/auth/logout */
export async function logout(c: Ctx): Promise<Response> {
  // Ends whichever session the browser has and clears both cookie families. No engine needed:
  // deleting the auth_sessions row is all an engine sign-out does.
  await Promise.all([destroySession(c.env, c.request), destroyOrganiserSession(c.env, c.request)]);
  return json({ success: true }, 200, withCookies({ 'set-cookie': clearSessionCookie(c.request) }, clearOrganiserCookies(c.request)));
}

/** POST /api/auth/password {current_password, new_password}: also signs out other sessions. */
export async function changePassword(c: Ctx): Promise<Response> {
  const actor = requireUser(c);
  const body = await readJson(c.request, 4096);
  const current = str(body, 'current_password', { required: true, max: 256 }) ?? '';
  const next = body.new_password;
  const problem = passwordProblem(next);
  if (problem) throw badRequest(problem);
  if (actor.role !== 'admin') throw new HttpError(401, 'Current password is incorrect.', 'invalid_credentials');
  const ok = await (await getEngine(c)).changePassword(c, current, next as string);
  if (!ok) throw new HttpError(401, 'Current password is incorrect.', 'invalid_credentials');
  await c.env.DB.prepare('UPDATE auth_users SET must_change_password = 0 WHERE id = ?').bind(actor.userId).run();
  return json({ success: true });
}

/**
 * POST /api/auth/password/set {new_password}: first password of an account that has none (signed up
 * with Google). 400 password_already_set when it has one (use POST /api/auth/password instead).
 */
export async function setPassword(c: Ctx): Promise<Response> {
  const actor = requireUser(c);
  if (actor.role !== 'admin') throw new HttpError(403, 'This needs an organiser account.', 'forbidden');
  const body = await readJson(c.request, 4096);
  const problem = passwordProblem(body.new_password);
  if (problem) throw badRequest(problem, { field: 'new_password' });
  await (await getEngine(c)).setOwnPassword(c, body.new_password as string);
  return json({ success: true });
}
