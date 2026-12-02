/**
 * AuthEngine on better-auth 1.7.29 (docs/design/AUTH_PLATFORM_PLAN.md sections 2.2, 2.4, 3.1).
 * The ONLY file that imports better-auth.
 *
 * DORMANT: gate G0 (WP-A) measured its first use in a fresh isolate at ~50 ms CPU on workerd, over
 * the 10 ms of Workers Free, so engine.ts loads handRolled.ts instead and this file is not in the
 * Worker bundle. It is kept working (the engine contract tests in session.test.ts run against both
 * engines) so a move to Workers Paid can switch back with one line in engine.ts.
 *
 * - Bridge, not a move: better-auth's `user` is our `auth_users` (same ids); sessions, accounts and
 *   verifications live in auth_sessions / auth_accounts / auth_verifications (migration 0006).
 * - Passwords: our PBKDF2 (password.ts) through emailAndPassword.password.hash/verify. The hash lives
 *   in auth_accounts.password (provider 'credential') and is mirrored to auth_users.password_hash so
 *   the previous Worker keeps working after a code rollback.
 * - Calls go through auth.api.* in process (never auth.handler); better-auth's own HTTP endpoints are
 *   not routed. Password changes and admin resets are plain SQL with our PBKDF2 (cheaper, and the
 *   fallback engine of plan 1.4 would do the same).
 * - Tests only: GOOGLE_OAUTH_MOCK on localhost points the authorize URL and the token request at the
 *   fake Google (worker/__tests__/http/fakeGoogle.ts).
 */
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { admin } from 'better-auth/plugins/admin';
import type { GoogleCallbackError } from '../../src/types/tenancy';
import type { Ctx } from '../context';
import { HttpError, badRequest } from '../http';
import { enforceRate, effectiveLimits, signupRateRules } from '../limits';
import { auditStatement } from '../platform/audit';
import { effectiveSignupMode } from '../platform/settings';
import { endOtherSessions, readCredential, unlinkGoogleAccount, writeCredential } from './accounts';
import { googleConfigured, type AuthCookies, type AuthEngine, type EngineConfig, type GoogleStartOptions } from './engine';
import { isPlaceholderEmail } from './invite';
import { NO_PASSWORD_ACCOUNT, hashIterations, hashPassword, iterationsFrom, needsRehash, verifyPassword } from './password';
import { clientIp, organiserDisplayName, ttlDays } from './session';

const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Impersonation sessions: 30 minutes. */
export const IMPERSONATION_SECONDS = 30 * 60;

// ---------------------------------------------------------------- fake Google (tests, localhost only)

let mockTokenBase: string | null = null;
let fetchWrapped = false;

/** Routes the one outbound Google call (the token endpoint) to the fake when a mock engine exists. */
function installGoogleMock(base: string): void {
  mockTokenBase = base;
  if (fetchWrapped) return;
  fetchWrapped = true;
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (mockTokenBase && url.startsWith(GOOGLE_TOKEN_URL)) {
      return real(`${mockTokenBase}/token`, input instanceof Request ? new Request(`${mockTokenBase}/token`, input) : init);
    }
    return real(input, init);
  }) as typeof fetch;
}

// ---------------------------------------------------------------- errors

type ApiErrorLike = { statusCode: number; body?: { code?: string; message?: string } };

function apiError(e: unknown): ApiErrorLike | null {
  return e instanceof APIError ? (e as unknown as ApiErrorLike) : null;
}

/** better-auth's own error strings -> the codes the SPA handles on /login?error= and /account?error=. */
export function normaliseCallbackError(raw: string | null | undefined): GoogleCallbackError {
  const v = (raw ?? '').toLowerCase();
  if (v === 'account_not_linked' || v === 'account not linked') return 'account_not_linked';
  if (v === 'signup_disabled' || v === 'signup disabled') return 'signup_disabled';
  if (v.includes('banned')) return 'banned';
  if (v === 'access_denied') return 'access_denied';
  if (v.includes('state') || v === 'please_restart_the_process' || v === 'invalid_callback_request') return 'state_mismatch';
  return 'google_failed';
}

// ---------------------------------------------------------------- the instance

function build(config: EngineConfig) {
  const { env, baseURL, secret, googleMock } = config;
  const db = env.DB;
  const iterations = iterationsFrom(env.PASSWORD_HASH_ITERATIONS);
  if (googleMock) installGoogleMock(googleMock);

  /** A Ctx for code that needs one inside better-auth hooks (rate limits, settings, audit). */
  const hookCtx = (ep: { headers?: Headers; request?: Request } | null | undefined): Ctx => {
    const request = ep?.request ?? new Request(baseURL, { headers: ep?.headers ?? {} });
    return {
      request,
      env,
      url: new URL(baseURL),
      exec: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      session: null,
    };
  };
  const isGoogleSignIn = (ep: { path?: string } | null | undefined) => !!ep?.path?.startsWith('/callback/');
  const audit = (ep: { headers?: Headers; request?: Request } | null | undefined, entry: Parameters<typeof auditStatement>[1]) =>
    auditStatement(hookCtx(ep), entry);

  return betterAuth({
    database: db,
    secret,
    baseURL,
    basePath: '/api/auth',
    trustedOrigins: [baseURL],
    telemetry: { enabled: false },
    rateLimit: { enabled: false }, // ours are in D1 (worker/limits.ts)
    logger: { level: 'error' },
    onAPIError: { errorURL: '/login' },
    advanced: {
      cookiePrefix: 'tf',
      // No runtime schema introspection (a PRAGMA per table on first use): migration 0006 is the
      // schema, and the unit tests run better-auth against it.
      database: { generateId: () => crypto.randomUUID(), validateSchema: false },
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    user: {
      modelName: 'auth_users',
      fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
      // auth_users.password_hash is NOT NULL with no default; better-auth must supply a value.
      additionalFields: { password_hash: { type: 'string', required: false, defaultValue: NO_PASSWORD_ACCOUNT, input: false, returned: false } },
    },
    session: {
      modelName: 'auth_sessions',
      expiresIn: ttlDays(env) * 86400,
      updateAge: 86400,
      fields: {
        userId: 'user_id',
        expiresAt: 'expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
      },
    },
    account: {
      modelName: 'auth_accounts',
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      // Explicit linking only; implicit linking stays gated on a verified local email (default).
      accountLinking: { enabled: true, allowDifferentEmails: true },
    },
    verification: {
      modelName: 'auth_verifications',
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 256,
      requireEmailVerification: false,
      password: {
        hash: (p: string) => hashPassword(p, iterations),
        verify: ({ hash, password }: { hash: string; password: string }) => verifyPassword(password, hash),
      },
    },
    socialProviders: googleConfigured(env)
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID!.trim(),
            clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
            prompt: 'select_account',
            disableImplicitSignUp: true, // a new account only when our start route passes requestSignUp
            disableIdTokenSignIn: true, // redirect flow only
          },
        }
      : {},
    plugins: [
      admin({
        adminRoles: ['admin'],
        impersonationSessionDuration: IMPERSONATION_SECONDS,
        schema: {
          user: { fields: { role: 'platform_role', banned: 'disabled', banReason: 'disabled_reason', banExpires: 'disabled_until' } },
          session: { fields: { impersonatedBy: 'impersonated_by' } },
        },
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          async before(user, ep) {
            const email = String(user.email ?? '').toLowerCase();
            if (isPlaceholderEmail(email)) throw new APIError('BAD_REQUEST', { message: 'This address cannot be used.', code: 'invalid_email' });
            if (isGoogleSignIn(ep)) {
              // Email sign-ups were checked by our route; a Google sign-up is checked here.
              const c = hookCtx(ep);
              if ((await effectiveSignupMode(c)) === 'closed') {
                throw new APIError('FORBIDDEN', { message: 'Sign-up is closed.', code: 'signup_disabled' });
              }
              const limits = await effectiveLimits(c);
              try {
                await enforceRate(c, signupRateRules(clientIp(c.request), limits.signups_global_day));
              } catch (e) {
                if (e instanceof HttpError) throw new APIError('TOO_MANY_REQUESTS', { message: e.message, code: 'rate_limited' });
                throw e;
              }
            }
            return { data: { ...user, email, name: organiserDisplayName(String(user.name ?? ''), email) } };
          },
          async after(user, ep) {
            const at = new Date().toISOString();
            const email = String(user.email).toLowerCase();
            await db.batch([
              db
                .prepare(`INSERT OR IGNORE INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)`)
                .bind(user.id, organiserDisplayName(String(user.name ?? ''), email), email, at, at),
              audit(ep, {
                action: 'user.signup',
                target_type: 'user',
                target_id: user.id,
                target_label: email,
                detail: { method: isGoogleSignIn(ep) ? 'google' : 'password' },
                actor: { userId: user.id, email },
              }),
            ]);
          },
        },
      },
      session: {
        create: {
          async before(session) {
            const p = await db.prepare('SELECT role FROM profiles WHERE id = ?').bind(session.userId).first<{ role: string }>();
            if (p?.role === 'captain') {
              throw new APIError('FORBIDDEN', { message: 'Captains sign in with their invite link.', code: 'captain_account' });
            }
          },
          async after(session) {
            if ((session as { impersonatedBy?: string | null }).impersonatedBy) return;
            await db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(new Date().toISOString(), session.userId).run();
          },
        },
      },
      account: {
        create: {
          async before(account) {
            if (account.providerId !== 'google') return;
            // A Google address equal to the account's own email, verified by Google, verifies it.
            const claims = decodeIdToken(account.idToken);
            if (claims?.email && claims.email_verified === true) {
              await db
                .prepare('UPDATE auth_users SET email_verified = 1 WHERE id = ? AND email = ? AND email_verified = 0')
                .bind(account.userId, String(claims.email).toLowerCase())
                .run();
            }
            // No Google token is stored at rest.
            return { data: { ...account, accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null } };
          },
          async after(account, ep) {
            if (account.providerId === 'google') {
              const u = await db.prepare('SELECT email FROM auth_users WHERE id = ?').bind(account.userId).first<{ email: string }>();
              await audit(ep, {
                action: 'user.google_linked',
                target_type: 'user',
                target_id: account.userId,
                target_label: u?.email ?? null,
                actor: { userId: account.userId, email: u?.email ?? null },
              }).run();
            } else if (account.providerId === 'credential' && account.password) {
              await mirrorPassword(db, account.userId, account.password);
            }
          },
        },
        update: {
          async before(data) {
            const d = data as Record<string, unknown>;
            if ('accessToken' in d || 'refreshToken' in d || 'idToken' in d) {
              return { data: { ...d, accessToken: null, refreshToken: null, idToken: null } };
            }
          },
          async after(account) {
            if (account.providerId === 'credential' && account.password) await mirrorPassword(db, account.userId, account.password);
          },
        },
      },
    },
  });
}

type Auth = ReturnType<typeof build>;

/** Copies a credential hash to auth_users.password_hash (rollback safety, plan 2.4). */
function mirrorPassword(db: D1Database, userId: string, hash: string): Promise<unknown> {
  return db.prepare('UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(hash, new Date().toISOString(), userId).run();
}

/** Claims of an ID token (decode only: it arrived over TLS from Google's token endpoint). */
function decodeIdToken(token: string | null | undefined): Record<string, unknown> | null {
  if (!token) return null;
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const cookiesOf = (h: Headers | null | undefined): string[] => (h ? h.getSetCookie() : []);

// ---------------------------------------------------------------- the engine

export function createEngine(config: EngineConfig): AuthEngine {
  const auth: Auth = build(config);
  const db = config.env.DB;
  const iterations = iterationsFrom(config.env.PASSWORD_HASH_ITERATIONS);

  const requireOrganiserSession = (c: Ctx) => {
    if (!c.session) throw new HttpError(401, 'Sign in required', 'unauthorized');
    return c.session;
  };

  return {
    async signUpEmail(c, input) {
      try {
        const r = await auth.api.signUpEmail({
          body: { email: input.email, password: input.password, name: input.name },
          headers: c.request.headers,
          returnHeaders: true,
        });
        return { userId: r.response.user.id, setCookies: cookiesOf(r.headers) };
      } catch (e) {
        const err = apiError(e);
        if (err && (err.statusCode === 422 || /ALREADY_EXISTS/i.test(err.body?.code ?? ''))) {
          throw new HttpError(409, 'An account with this email already exists. Sign in instead.', 'email_taken', { field: 'email' });
        }
        if (err && err.statusCode < 500) throw new HttpError(err.statusCode, err.body?.message ?? 'Sign-up failed.', err.body?.code?.toLowerCase() ?? 'bad_request');
        throw e;
      }
    },

    async signInEmail(c, email, password) {
      let r;
      try {
        r = await auth.api.signInEmail({ body: { email, password }, headers: c.request.headers, returnHeaders: true });
      } catch (e) {
        const err = apiError(e);
        if (err?.body?.code === 'BANNED_USER') throw new HttpError(403, 'This account has been disabled.', 'account_disabled');
        if (err?.body?.code === 'captain_account') return null;
        if (err && err.statusCode === 401) return null;
        if (err && err.statusCode < 500) return null;
        throw e;
      }
      const userId = r.response.user.id;
      // The cost changed since this hash was made (PASSWORD_HASH_ITERATIONS): re-hash now, once.
      const acc = await readCredential(db, userId);
      if (acc?.password && hashIterations(acc.password) !== null && needsRehash(acc.password, iterations)) {
        await writeCredential(db, userId, await hashPassword(password, iterations));
      }
      return { userId, setCookies: cookiesOf(r.headers) };
    },

    async signOut(c) {
      try {
        const r = await auth.api.signOut({ headers: c.request.headers, returnHeaders: true });
        return { setCookies: cookiesOf(r.headers) };
      } catch (e) {
        if (apiError(e)) return { setCookies: [] };
        throw e;
      }
    },

    async refresh(c) {
      if (c.session?.kind !== 'organiser') return { setCookies: [] };
      const r = await auth.api.getSession({ headers: c.request.headers, returnHeaders: true });
      return { setCookies: cookiesOf(r.headers) };
    },

    async changePassword(c, current, next) {
      const s = requireOrganiserSession(c);
      const acc = await readCredential(db, s.actor.userId);
      if (!acc?.password) throw new HttpError(400, 'This account has no password yet. Set one instead.', 'no_password');
      if (!(await verifyPassword(current, acc.password))) return false;
      await writeCredential(db, s.actor.userId, await hashPassword(next, iterations), endOtherSessions(db, s));
      return true;
    },

    async setOwnPassword(c, next) {
      const s = requireOrganiserSession(c);
      const acc = await readCredential(db, s.actor.userId);
      if (acc?.password) throw new HttpError(400, 'This account already has a password. Change it instead.', 'password_already_set');
      await writeCredential(db, s.actor.userId, await hashPassword(next, iterations));
    },

    async adminSetPassword(_c, userId, next) {
      await writeCredential(db, userId, await hashPassword(next, iterations));
    },

    async googleStart(c, o: GoogleStartOptions) {
      if (!googleConfigured(c.env)) throw new HttpError(404, 'Google sign-in is off.', 'google_off');
      let r;
      try {
        r =
          o.intent === 'link'
            ? await auth.api.linkSocialAccount({
                body: { provider: 'google', callbackURL: o.next, errorCallbackURL: '/account', disableRedirect: true },
                headers: c.request.headers,
                returnHeaders: true,
              })
            : await auth.api.signInSocial({
                body: {
                  provider: 'google',
                  callbackURL: o.next,
                  errorCallbackURL: '/login',
                  newUserCallbackURL: '/new',
                  requestSignUp: o.allowSignUp,
                  disableRedirect: true,
                },
                headers: c.request.headers,
                returnHeaders: true,
              });
      } catch (e) {
        const err = apiError(e);
        if (err && err.statusCode < 500) throw new HttpError(err.statusCode, err.body?.message ?? 'Google sign-in could not start.', 'google_start_failed');
        throw e;
      }
      let url = (r.response as { url?: string }).url;
      if (!url) throw new HttpError(500, 'Google sign-in could not start.', 'google_start_failed');
      if (config.googleMock && url.startsWith(GOOGLE_AUTHORIZE_URL)) url = `${config.googleMock}/authorize${url.slice(GOOGLE_AUTHORIZE_URL.length)}`;
      return { url, setCookies: cookiesOf(r.headers) };
    },

    async callback(c) {
      const res = (await auth.api.callbackOAuth({
        method: 'GET',
        params: { id: 'google' },
        query: Object.fromEntries(c.url.searchParams) as Record<string, string>,
        headers: c.request.headers,
        asResponse: true,
      })) as Response;
      const headers = new Headers({ 'cache-control': 'no-store' });
      for (const cookie of res.headers.getSetCookie()) headers.append('set-cookie', cookie);
      let location = res.headers.get('location') ?? '/login?error=google_failed';
      try {
        const u = new URL(location, c.url.origin);
        if (u.origin !== c.url.origin) throw new Error('off-site');
        const error = u.searchParams.get('error');
        if (error) {
          const target = u.pathname === '/account' ? '/account' : '/login';
          location = `${target}?error=${normaliseCallbackError(error)}`;
        } else {
          location = u.pathname + u.search + u.hash;
        }
      } catch {
        location = '/login?error=google_failed';
      }
      headers.set('location', location);
      return new Response(null, { status: 302, headers });
    },

    async unlinkGoogle(c) {
      // Plain SQL: better-auth's unlink-account wants a "fresh" session (signed in within a day).
      await unlinkGoogleAccount(db, requireOrganiserSession(c).actor.userId);
    },

    async impersonate(c, userId) {
      const s = requireOrganiserSession(c);
      if (s.kind !== 'organiser') throw new HttpError(400, 'Sign out and sign in again to use "View as".', 'sign_in_again');
      try {
        const r = await auth.api.impersonateUser({ body: { userId }, headers: c.request.headers, returnHeaders: true });
        return { setCookies: cookiesOf(r.headers) };
      } catch (e) {
        const err = apiError(e);
        if (err && err.statusCode < 500) throw new HttpError(err.statusCode === 403 ? 400 : err.statusCode, err.body?.message ?? 'Cannot view as this user.', 'impersonation_refused');
        throw e;
      }
    },

    async stopImpersonating(c) {
      if (!c.session?.impersonatedBy) throw badRequest('Not viewing as anyone.');
      try {
        const r = await auth.api.stopImpersonating({ headers: c.request.headers, returnHeaders: true });
        return { setCookies: cookiesOf(r.headers) };
      } catch (e) {
        const err = apiError(e);
        if (err && err.statusCode < 500) throw new HttpError(400, err.body?.message ?? 'Could not stop viewing as this user.', 'impersonation_stop_failed');
        throw e;
      }
    },
  } satisfies AuthEngine;
}

export type { AuthCookies };
