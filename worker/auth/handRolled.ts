/**
 * The auth engine (worker/auth/engine.ts), no auth library. Organisers sign in with Google only;
 * captains use invite links (routes/auth.ts, no engine).
 *
 * - Organiser sessions: a row in auth_sessions (32-char random token stored raw) and the cookie
 *   `tf.session_token` (`__Secure-` on https) = token + '.' + base64(HMAC-SHA256(secret, token)),
 *   URL-encoded, HttpOnly, SameSite=Lax, Path=/, Max-Age = SESSION_TTL_DAYS. Same format since
 *   phase 2 (better-auth's), so sessions opened before Google-only stay valid.
 * - Google: authorization code flow with PKCE (S256), a nonce echoed in the ID token, and a state
 *   that is single use, expires in 10 minutes, lives in auth_verifications and is bound to this
 *   browser by a signed `tf.state` cookie. The ID token is decoded, not verified: it arrives over
 *   TLS straight from Google's token endpoint in exchange for our code + secret + verifier (OpenID
 *   Connect Core 3.1.3.7). No Google token is stored; the Google address is kept on the account row
 *   (auth_accounts.email, 0008) and the picture on auth_users.image, both refreshed on each sign-in.
 * - Implicit linking (a Google sign-in whose email matches an existing account) only when the local
 *   email is verified and Google says the address is verified; otherwise `account_not_linked`.
 * - Linking while signed in (`intent: link`) replaces the account's Google sign-in: one Google
 *   account per organiser (the way back in after a recovery link, scripts/cf-platform.ts).
 * - Every multi-row write is one D1 batch (atomic).
 */
import type { GoogleCallbackError } from '../../src/types/tenancy';
import type { Ctx } from '../context';
import { HttpError, badRequest } from '../http';
import { enforceRate, effectiveLimits, signupRateRules } from '../limits';
import { auditStatement } from '../platform/audit';
import { effectiveSignupMode } from '../platform/settings';
import { googleConfigured, type AuthCookies, type AuthEngine, type EngineConfig, type GoogleStartOptions } from './engine';
import { NO_PASSWORD, isPlaceholderEmail } from './invite';
import { BA_COOKIE, clientIp, isDisabled, organiserCookie, organiserDisplayName, readCookie, signCookieValue, ttlDays, verifySignedCookie } from './session';

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
/** Impersonation sessions: 30 minutes. */
export const IMPERSONATION_SECONDS = 30 * 60;
const STATE_SECONDS = 10 * 60;
const UPDATE_AGE_SECONDS = 86_400;

// ---------------------------------------------------------------- small helpers

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Random [A-Za-z0-9] string (rejection sampling: no modulo bias). better-auth's session token shape. */
export function randomAlnum(length: number): string {
  const limit = 256 - (256 % ALNUM.length);
  let out = '';
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out += ALNUM[b % ALNUM.length];
    }
  }
  return out;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCE S256 code challenge of a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** Claims of a JWT (decode only). Null when malformed. */
export function decodeJwtClaims(token: unknown): Record<string, unknown> | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const p = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = new TextDecoder().decode(Uint8Array.from(atob(p.padEnd(Math.ceil(p.length / 4) * 4, '=')), ch => ch.charCodeAt(0)));
    const v = JSON.parse(json);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
}

/** Checks the ID token claims we rely on (issuer, audience, expiry, subject, email). Null when unusable. */
export function googleIdentity(claims: Record<string, unknown> | null, clientId: string, now = Date.now()): GoogleIdentity | null {
  if (!claims) return null;
  const aud = claims.aud;
  const audOk = aud === clientId || (Array.isArray(aud) && aud.includes(clientId));
  const exp = Number(claims.exp);
  if (!GOOGLE_ISSUERS.includes(String(claims.iss)) || !audOk || !Number.isFinite(exp) || exp * 1000 < now - 60_000) return null;
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) return null;
  if (typeof claims.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email)) return null;
  return {
    sub: claims.sub,
    email: claims.email.trim().toLowerCase(),
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: typeof claims.name === 'string' ? claims.name : '',
    picture: typeof claims.picture === 'string' && /^https:\/\//.test(claims.picture) ? claims.picture.slice(0, 500) : null,
  };
}

/**
 * The ID token's `nonce` claim is exactly the one sent on /authorize (Google always echoes it, and
 * so does the tests' fake Google). Strict everywhere: a missing, empty or different claim fails.
 */
export function nonceMatches(claim: unknown, expected: string | undefined): boolean {
  return typeof expected === 'string' && expected.length > 0 && claim === expected;
}

/** A same-site path, or the fallback. */
function samePath(next: unknown, fallback: string): string {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : fallback;
}

interface OAuthState {
  codeVerifier: string;
  /** OpenID Connect nonce sent on /authorize; the ID token must carry it back. */
  nonce?: string;
  intent: 'continue' | 'link';
  allowSignUp: boolean;
  next: string;
  linkUserId: string | null;
}

// ---------------------------------------------------------------- the engine

export function createEngine(config: EngineConfig): AuthEngine {
  const { env, baseURL, secret, googleMock } = config;
  const db = env.DB;
  const ttlSec = ttlDays(env) * 86_400;
  const https = baseURL.startsWith('https://');
  const cookieName = (name: string) => `${https ? '__Secure-' : ''}tf.${name}`;
  const attrs = (maxAge: number | null) => `${maxAge === null ? '' : `; Max-Age=${maxAge}`}; Path=/; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}`;
  const expire = (name: string) => `${cookieName(name)}=${attrs(0)}`;
  const redirectURI = `${baseURL}/api/auth/callback/google`;
  const authorizeURL = googleMock ? `${googleMock}/authorize` : GOOGLE_AUTHORIZE_URL;
  const tokenURL = googleMock ? `${googleMock}/token` : GOOGLE_TOKEN_URL;
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';

  const sessionCookie = async (token: string, maxAge: number | null) => `${cookieName('session_token')}=${await signCookieValue(token, secret)}${attrs(maxAge)}`;

  /** auth_sessions row + Set-Cookie. Sign-ins also stamp last_sign_in_at. `extra` joins the same batch. */
  const openSession = async (c: Ctx, userId: string, o: { impersonatedBy?: string; seconds?: number; extra?: D1PreparedStatement[] } = {}) => {
    const token = randomAlnum(32);
    const now = new Date();
    const expires = new Date(now.getTime() + (o.seconds ?? ttlSec) * 1000);
    const at = now.toISOString();
    const stmts = [
      db
        .prepare(
          `INSERT INTO auth_sessions (id, token, user_id, expires_at, created_at, updated_at, ip_address, user_agent, impersonated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          token,
          userId,
          expires.toISOString(),
          at,
          at,
          c.request.headers.get('cf-connecting-ip'),
          (c.request.headers.get('user-agent') ?? '').slice(0, 300),
          o.impersonatedBy ?? null,
        ),
    ];
    if (!o.impersonatedBy) stmts.push(db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(at, userId));
    await db.batch([...stmts, ...(o.extra ?? [])]);
    return { token, cookie: await sessionCookie(token, o.impersonatedBy ? null : ttlSec) };
  };

  /** The raw token of this request's organiser cookie when its signature is valid. */
  const cookieToken = async (c: Ctx) => verifySignedCookie(organiserCookie(c.request), secret);

  const requireSession = (c: Ctx) => {
    if (!c.session) throw new HttpError(401, 'Sign in required', 'unauthorized');
    return c.session;
  };

  /** `person`: a player's (captain or not) or a referee's sign-in account (0021): never an organiser, never Google. */
  type UserRow = { id: string; email: string; email_verified: number; disabled: number; disabled_until: string | null; platform_role: string; role: string | null; person: number };
  const userBy = (where: 'u.id = ?' | 'u.email = ?', v: string) =>
    db
      .prepare(
        `SELECT u.id, u.email, u.email_verified, u.disabled, u.disabled_until, u.platform_role, p.role,
                (p.role IS NULL AND (EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = u.id)
                  OR EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = u.id))) AS person
           FROM auth_users u LEFT JOIN profiles p ON p.id = u.id WHERE ${where}`,
      )
      .bind(v)
      .first<UserRow>();

  /** A disable whose expiry passed is lifted (better-auth's admin plugin does the same at sign-in). */
  const liftExpiredDisable = async (u: { id: string; disabled: number; disabled_until: string | null }) => {
    if (u.disabled === 1 && u.disabled_until && !isDisabled(u.disabled, u.disabled_until)) {
      await db.prepare('UPDATE auth_users SET disabled = 0, disabled_reason = NULL, disabled_until = NULL WHERE id = ?').bind(u.id).run();
    }
  };

  const fail = (target: string, code: GoogleCallbackError, cookies: string[] = []) => {
    const h = new Headers({ location: `${target}?error=${code}`, 'cache-control': 'no-store' });
    for (const x of cookies) h.append('set-cookie', x);
    return new Response(null, { status: 302, headers: h });
  };

  return {
    async signOut(c) {
      const token = await cookieToken(c);
      if (token) await db.prepare('DELETE FROM auth_sessions WHERE token = ?').bind(token).run();
      return { setCookies: [expire('session_token')] };
    },

    async refresh(c) {
      const s = c.session;
      if (s?.kind !== 'organiser' || s.impersonatedBy) return { setCookies: [] };
      const now = Date.now();
      if (Date.parse(s.expiresAt) - ttlSec * 1000 + UPDATE_AGE_SECONDS * 1000 > now) return { setCookies: [] };
      const token = await cookieToken(c);
      if (!token) return { setCookies: [] };
      await db
        .prepare('UPDATE auth_sessions SET expires_at = ?, updated_at = ? WHERE id = ?')
        .bind(new Date(now + ttlSec * 1000).toISOString(), new Date(now).toISOString(), s.sessionId)
        .run();
      return { setCookies: [await sessionCookie(token, ttlSec)] };
    },

    async googleStart(c, o: GoogleStartOptions) {
      if (!googleConfigured(env)) throw new HttpError(404, 'Google sign-in is off.', 'google_off');
      let linkUserId: string | null = null;
      if (o.intent === 'link') {
        const s = requireSession(c);
        if (s.actor.role !== 'admin' || s.impersonatedBy) throw new HttpError(403, 'This needs an organiser account.', 'forbidden');
        linkUserId = s.actor.userId;
      }
      const state = randomAlnum(32);
      const codeVerifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
      const nonce = randomAlnum(32);
      const value: OAuthState = {
        codeVerifier,
        nonce,
        intent: o.intent,
        allowSignUp: o.intent === 'continue' && o.allowSignUp,
        next: samePath(o.next, o.intent === 'link' ? '/account' : '/dashboard'),
        linkUserId,
      };
      const at = new Date();
      await db
        .prepare('INSERT INTO auth_verifications (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), `oauth:${state}`, JSON.stringify(value), new Date(at.getTime() + STATE_SECONDS * 1000).toISOString(), at.toISOString(), at.toISOString())
        .run();
      const url = new URL(authorizeURL);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectURI,
        scope: 'openid email profile',
        state,
        code_challenge: await pkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        nonce,
        prompt: 'select_account',
      }).toString();
      return { url: url.toString(), setCookies: [`${cookieName('state')}=${await signCookieValue(state, secret)}${attrs(STATE_SECONDS)}`] };
    },

    async callback(c) {
      const q = c.url.searchParams;
      const stateParam = q.get('state') ?? '';
      const clearState = expire('state');
      const cookieState = await verifySignedCookie(readCookie(c.request, cookieName('state')), secret);
      // Single use: the row goes whatever happens next.
      const row =
        stateParam && stateParam.length <= 64
          ? await db
              .prepare('DELETE FROM auth_verifications WHERE identifier = ? RETURNING value, expires_at')
              .bind(`oauth:${stateParam}`)
              .first<{ value: string; expires_at: string }>()
          : null;
      let st: OAuthState | null = null;
      try {
        st = row ? (JSON.parse(row.value) as OAuthState) : null;
      } catch {
        st = null;
      }
      if (!st || !cookieState || cookieState !== stateParam || Date.parse(row!.expires_at) <= Date.now()) return fail('/login', 'state_mismatch', [clearState]);
      const errorTarget = st.intent === 'link' ? '/account' : '/login';
      const providerError = q.get('error');
      if (providerError) return fail(errorTarget, providerError === 'access_denied' ? 'access_denied' : 'google_failed', [clearState]);
      const code = q.get('code');
      if (!code || !clientId || !clientSecret) return fail(errorTarget, 'google_failed', [clearState]);

      // The one outbound call: code + secret + PKCE verifier for tokens.
      let idToken: unknown = null;
      try {
        const res = await fetch(tokenURL, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectURI,
            code_verifier: st.codeVerifier,
          }).toString(),
          redirect: 'manual',
        });
        if (res.ok) idToken = ((await res.json()) as { id_token?: unknown }).id_token;
      } catch {
        idToken = null;
      }
      const claims = decodeJwtClaims(idToken);
      const g = googleIdentity(claims, clientId);
      if (!g || !nonceMatches(claims?.nonce, st.nonce)) return fail(errorTarget, 'google_failed', [clearState]);
      const at = new Date().toISOString();
      const linked = await db
        .prepare(`SELECT user_id FROM auth_accounts WHERE provider_id = 'google' AND account_id = ?`)
        .bind(g.sub)
        .first<{ user_id: string }>();
      const accountInsert = (userId: string) =>
        db
          .prepare(`INSERT INTO auth_accounts (id, account_id, provider_id, user_id, scope, email, created_at, updated_at) VALUES (?, ?, 'google', ?, 'openid,email,profile', ?, ?, ?)`)
          .bind(crypto.randomUUID(), g.sub, userId, g.email, at, at);
      const linkedAudit = (userId: string, email: string, detail: Record<string, unknown> | null = null) =>
        auditStatement(c, { action: 'user.google_linked', target_type: 'user', target_id: userId, target_label: email, detail, actor: { userId, email } });
      const verifyIfSame = (userId: string) =>
        db.prepare('UPDATE auth_users SET email_verified = 1 WHERE id = ? AND email = ? AND ?').bind(userId, g.email, g.emailVerified ? 1 : 0);
      /** Keeps the shown Google address and picture current (same batch as the session). */
      const refreshProfile = (userId: string) => [
        db.prepare(`UPDATE auth_accounts SET email = ?, updated_at = ? WHERE provider_id = 'google' AND account_id = ?`).bind(g.email, at, g.sub),
        db.prepare('UPDATE auth_users SET image = COALESCE(?, image) WHERE id = ?').bind(g.picture, userId),
      ];

      // ---- connect Google to the signed-in account (replaces the Google account it had)
      if (st.intent === 'link') {
        const s = c.session;
        if (!s || s.kind !== 'organiser' || s.actor.userId !== st.linkUserId) return fail('/account', 'state_mismatch', [clearState]);
        if (linked && linked.user_id !== s.actor.userId) return fail('/account', 'google_in_use', [clearState]);
        const userId = s.actor.userId;
        if (linked) {
          await db.batch(refreshProfile(userId));
        } else {
          const previous = await db
            .prepare(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = ? AND provider_id = 'google'`)
            .bind(userId)
            .first<{ n: number }>();
          await db.batch([
            db.prepare(`DELETE FROM auth_accounts WHERE user_id = ? AND provider_id = 'google'`).bind(userId),
            accountInsert(userId),
            verifyIfSame(userId),
            db.prepare('UPDATE auth_users SET image = COALESCE(?, image) WHERE id = ?').bind(g.picture, userId),
            linkedAudit(userId, s.actor.email, Number(previous?.n) > 0 ? { replaced: true } : null),
          ]);
        }
        const h = new Headers({ location: st.next, 'cache-control': 'no-store' });
        h.append('set-cookie', clearState);
        return new Response(null, { status: 302, headers: h });
      }

      // ---- sign in, or sign up
      let user = linked ? await userBy('u.id = ?', linked.user_id) : null;
      let isNew = false;
      if (!user) {
        const byEmail = await userBy('u.email = ?', g.email);
        if (byEmail) {
          // Implicit linking only into a verified local address, with a verified Google address.
          if (!(byEmail.email_verified === 1 && g.emailVerified) || byEmail.person === 1) return fail('/login', 'account_not_linked', [clearState]);
          await db.batch([accountInsert(byEmail.id), linkedAudit(byEmail.id, byEmail.email)]);
          user = byEmail;
        } else {
          if (!st.allowSignUp || (await effectiveSignupMode(c)) === 'closed' || isPlaceholderEmail(g.email)) return fail('/login', 'signup_disabled', [clearState]);
          try {
            await enforceRate(c, signupRateRules(clientIp(c.request), (await effectiveLimits(c)).signups_global_day));
          } catch (e) {
            if (e instanceof HttpError) return fail('/login', 'google_failed', [clearState]);
            throw e;
          }
          const userId = crypto.randomUUID();
          const name = organiserDisplayName(g.name, g.email);
          try {
            await db.batch([
              db
                .prepare(
                  `INSERT INTO auth_users (id, email, password_hash, name, email_verified, image, platform_role, created_at, updated_at)
                   VALUES (?, ?, '${NO_PASSWORD}', ?, ?, ?, 'user', ?, ?)`,
                )
                .bind(userId, g.email, name, g.emailVerified ? 1 : 0, g.picture, at, at),
              db.prepare(`INSERT INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)`).bind(userId, name, g.email, at, at),
              accountInsert(userId),
              auditStatement(c, { action: 'user.signup', target_type: 'user', target_id: userId, target_label: g.email, detail: { method: 'google' }, actor: { userId, email: g.email } }),
              linkedAudit(userId, g.email),
            ]);
          } catch (e) {
            if (/UNIQUE constraint failed/i.test(String(e))) return fail('/login', 'account_not_linked', [clearState]);
            throw e;
          }
          user = { id: userId, email: g.email, email_verified: g.emailVerified ? 1 : 0, disabled: 0, disabled_until: null, platform_role: 'user', role: 'admin', person: 0 };
          isNew = true;
        }
      }
      if (user.person === 1) return fail('/login', 'google_failed', [clearState]);
      if (isDisabled(user.disabled, user.disabled_until)) return fail('/login', 'banned', [clearState]);
      await liftExpiredDisable(user);
      const s = await openSession(c, user.id, { extra: isNew ? [] : refreshProfile(user.id) });
      // New organisers go to the create wizard, unless they came to accept a co-admin invite: back to /join.
      const landing = isNew ? (/^\/join(\?|#|$)/.test(st.next) ? '/join' : '/new') : st.next;
      const h = new Headers({ location: landing, 'cache-control': 'no-store' });
      h.append('set-cookie', clearState);
      h.append('set-cookie', s.cookie);
      return new Response(null, { status: 302, headers: h });
    },

    async signInUser(c, userId, extra = []) {
      const s = await openSession(c, userId, { extra });
      return { setCookies: [s.cookie] };
    },

    async impersonate(c, userId) {
      const s = requireSession(c);
      if (s.kind !== 'organiser' || s.impersonatedBy) throw new HttpError(400, 'Sign out and sign in again to use "View as".', 'sign_in_again');
      const adminToken = await cookieToken(c);
      if (!adminToken) throw new HttpError(400, 'Sign out and sign in again to use "View as".', 'sign_in_again');
      const target = await userBy('u.id = ?', userId);
      if (!target) throw new HttpError(404, 'User not found', 'not_found');
      if (target.platform_role === 'admin' || target.role !== 'admin' || isDisabled(target.disabled, target.disabled_until) || target.id === s.actor.userId) {
        throw new HttpError(400, 'Only active organiser accounts that are not platform admins can be viewed.', 'impersonation_refused');
      }
      const opened = await openSession(c, target.id, { impersonatedBy: s.actor.userId, seconds: IMPERSONATION_SECONDS });
      // The admin's own session is kept in a signed cookie (better-auth's "token:dontRemember" format).
      const stash = `${cookieName('admin_session')}=${await signCookieValue(`${adminToken}:`, secret)}${attrs(ttlSec)}`;
      return { setCookies: [stash, opened.cookie] };
    },

    async stopImpersonating(c) {
      const s = c.session;
      if (!s?.impersonatedBy) throw badRequest('Not viewing as anyone.');
      const stashed = await verifySignedCookie(readCookie(c.request, cookieName('admin_session')), secret);
      const adminToken = stashed?.split(':')[0] ?? '';
      const admin = adminToken
        ? await db.prepare('SELECT user_id, expires_at FROM auth_sessions WHERE token = ?').bind(adminToken).first<{ user_id: string; expires_at: string }>()
        : null;
      await db.prepare('DELETE FROM auth_sessions WHERE id = ?').bind(s.sessionId).run();
      if (!admin || admin.user_id !== s.impersonatedBy || Date.parse(admin.expires_at) <= Date.now()) {
        // The admin session is gone: end the impersonation and sign out.
        return { setCookies: [expire('admin_session'), expire('session_token')] };
      }
      return { setCookies: [expire('admin_session'), await sessionCookie(adminToken, ttlSec)] };
    },
  } satisfies AuthEngine;
}

export type { AuthCookies };
/** Cookie name of the organiser session on plain http (tests). */
export const SESSION_COOKIE_NAME = BA_COOKIE;
