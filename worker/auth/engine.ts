/**
 * The auth engine seam (docs/design/AUTH_PLATFORM_PLAN.md section 3.1).
 *
 * Routes never import an auth library: they call this interface, loaded lazily, once per isolate,
 * only by the requests that need it (sign-in, sign-up, Google start and callback, link, password,
 * impersonation, and /me when the session is due for extension).
 *
 * Two implementations, same tables, same cookie format, same contract tests
 * (worker/__tests__/session.test.ts):
 *   handRolled.ts  IN USE. The fallback of plan 1.4 (no dependency).
 *   betterAuth.ts  better-auth 1.7.29, dormant: gate G0 measured its first use in a fresh isolate
 *                  at ~50 ms CPU on workerd (sign-in 49, sign-up 52, Google callback 57; 18-25 ms
 *                  even with module-scope construction) against the 10 ms of Workers Free. It is not
 *                  in the Worker bundle while ENGINE below points elsewhere. Switch back (e.g. on
 *                  Workers Paid) by changing ENGINE; nothing else changes.
 */
import type { Ctx } from '../context';
import { HttpError } from '../http';
import { authSecret, isLocalUrl } from './session';

export interface AuthCookies {
  /** Set-Cookie header values to forward on the response, in order. */
  setCookies: string[];
}

export interface GoogleStartOptions {
  intent: 'continue' | 'link';
  /** A new account may be created by this sign-in (sign-up mode open, or invite with a usable token). */
  allowSignUp: boolean;
  /** Same-site path to land on after success (already checked by the route). */
  next: string;
}

export interface AuthEngine {
  /** Creates user + credential account + session. Throws HttpError 409 email_taken. */
  signUpEmail(c: Ctx, input: { email: string; password: string; name: string }): Promise<AuthCookies & { userId: string }>;
  /** null = wrong email or password (one PBKDF2 either way). Throws 403 account_disabled. */
  signInEmail(c: Ctx, email: string, password: string): Promise<(AuthCookies & { userId: string }) | null>;
  signOut(c: Ctx): Promise<AuthCookies>;
  /** Extends the session when it is older than a day; returns the refreshed cookie, or none. */
  refresh(c: Ctx): Promise<AuthCookies>;
  /** false = current password wrong. Also ends the user's other sessions (both tables). Throws 400 no_password. */
  changePassword(c: Ctx, current: string, next: string): Promise<boolean>;
  /** First password for a Google-only account (the caller's own). Throws 400 password_already_set. */
  setOwnPassword(c: Ctx, next: string): Promise<void>;
  /** Platform admin sets a password for someone else (creates the credential account if missing). */
  adminSetPassword(c: Ctx, userId: string, next: string): Promise<void>;
  googleStart(c: Ctx, o: GoogleStartOptions): Promise<AuthCookies & { url: string }>;
  /** GET /api/auth/callback/google. Always a redirect (302); `?error=` codes are normalised (GoogleCallbackError). */
  callback(c: Ctx): Promise<Response>;
  /** Throws 400 last_sign_in_method when Google is the only sign-in method. */
  unlinkGoogle(c: Ctx): Promise<void>;
  /** Needs the caller's own better-auth session (400 sign_in_again for a legacy session). */
  impersonate(c: Ctx, userId: string): Promise<AuthCookies>;
  stopImpersonating(c: Ctx): Promise<AuthCookies>;
}

/** Both Google secrets are set (non-empty). */
export function googleConfigured(env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

/**
 * Base URL of the fake Google server, when GOOGLE_OAUTH_MOCK is set AND the request host is
 * localhost (tests only). Ignored everywhere else.
 */
export function googleMockBase(c: Pick<Ctx, 'env' | 'url'>): string | null {
  const v = c.env.GOOGLE_OAUTH_MOCK?.trim();
  if (!v || !isLocalUrl(c.url)) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** Origin better-auth runs under: the request origin on localhost, else BETTER_AUTH_URL (request origin if unset). */
export function authBaseURL(c: Pick<Ctx, 'env' | 'url'>): string {
  if (isLocalUrl(c.url)) return c.url.origin;
  const configured = c.env.BETTER_AUTH_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // fall through
    }
  }
  return c.url.origin;
}

export interface EngineConfig {
  env: Env;
  baseURL: string;
  secret: string;
  googleMock: string | null;
}

type EngineFactory = (config: EngineConfig) => AuthEngine;

/**
 * One engine per (D1 binding, base URL, secret, mock): in production that is one per isolate. The
 * D1 binding is part of the key because unit tests build a fresh database per test.
 */
const engines = new WeakMap<object, Map<string, Promise<AuthEngine>>>();
let factory: Promise<EngineFactory> | null = null;
/** The engine in use (see the header): one line to swap. */
const ENGINE = () => import('./handRolled');
/** Engines built in this isolate (G0 measurement and tests: proves the cache holds). */
export const engineStats = { builds: 0 };

/**
 * Lazy import of the engine (ENGINE), one instance per isolate. Throws 503 auth_unavailable without
 * BETTER_AUTH_SECRET off localhost.
 */
export function getEngine(c: Pick<Ctx, 'env' | 'url'>): Promise<AuthEngine> {
  const secret = authSecret(c.env, c.url);
  if (!secret) {
    return Promise.reject(new HttpError(503, 'Sign-in is not available right now. Try again later.', 'auth_unavailable'));
  }
  const config: EngineConfig = { env: c.env, baseURL: authBaseURL(c), secret, googleMock: googleMockBase(c) };
  const key = `${config.baseURL}\n${secret}\n${config.googleMock ?? ''}\n${googleConfigured(c.env) ? 'g' : ''}`;
  const owner = (c.env.DB ?? c.env) as object;
  let byKey = engines.get(owner);
  if (!byKey) {
    byKey = new Map();
    engines.set(owner, byKey);
  }
  let engine = byKey.get(key);
  if (!engine) {
    factory ??= ENGINE().then(m => m.createEngine);
    engine = factory.then(create => {
      engineStats.builds++;
      return create(config);
    });
    engine.catch(() => byKey.delete(key));
    byKey.set(key, engine);
  }
  return engine;
}

/** Appends Set-Cookie values to a Headers object. */
export function withCookies(headers: HeadersInit | undefined, ...cookies: (string[] | undefined)[]): Headers {
  const h = new Headers(headers);
  for (const list of cookies) for (const c of list ?? []) h.append('set-cookie', c);
  return h;
}
