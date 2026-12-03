/**
 * The auth engine: organiser sessions and Google sign-in (docs/design/AUTH_PLATFORM.md section 2).
 *
 * Routes never touch cookies or the Google flow directly: they call this interface. One
 * implementation, worker/auth/handRolled.ts (no auth library; better-auth was removed with
 * passwords, which were its only reason to exist). It is built once per isolate and used only by
 * the requests that need it (Google start and callback, recovery sign-in, sign-out, impersonation,
 * and /me when the session is due for extension). A normal API request never touches it:
 * loadSession (session.ts) reads the session with one query of its own.
 *
 * Cookie and table formats are unchanged from phase 2 (better-auth's shapes), so sessions opened
 * before Google-only stay valid.
 */
import type { Ctx } from '../context';
import { HttpError } from '../http';
import { createEngine } from './handRolled';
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
  signOut(c: Ctx): Promise<AuthCookies>;
  /** Extends the session when it is older than a day; returns the refreshed cookie, or none. */
  refresh(c: Ctx): Promise<AuthCookies>;
  googleStart(c: Ctx, o: GoogleStartOptions): Promise<AuthCookies & { url: string }>;
  /**
   * GET /api/auth/callback/google. Always a redirect (302); `?error=` codes are normalised
   * (GoogleCallbackError). `link` replaces the Google account the signed-in organiser had.
   */
  callback(c: Ctx): Promise<Response>;
  /**
   * Opens an organiser session for an account the caller has already checked (the break-glass
   * recovery link, routes/recovery.ts). `extra` statements join the same D1 batch (the audit row).
   */
  signInUser(c: Ctx, userId: string, extra?: D1PreparedStatement[]): Promise<AuthCookies>;
  /** Needs the caller's own organiser session (400 sign_in_again for a legacy session). */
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

/** Public origin for cookies and the Google redirect URI: the request origin on localhost, else BETTER_AUTH_URL (request origin if unset). */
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

/**
 * One engine per (D1 binding, base URL, secret, mock): in production that is one per isolate. The
 * D1 binding is part of the key because unit tests build a fresh database per test.
 */
const engines = new WeakMap<object, Map<string, AuthEngine>>();
/** Engines built in this isolate (tests: proves the cache holds). */
export const engineStats = { builds: 0 };

/** The engine for this request, built once per isolate. Throws 503 auth_unavailable without BETTER_AUTH_SECRET off localhost. */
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
    engine = createEngine(config);
    engineStats.builds++;
    byKey.set(key, engine);
  }
  return Promise.resolve(engine);
}

/** Appends Set-Cookie values to a Headers object. */
export function withCookies(headers: HeadersInit | undefined, ...cookies: (string[] | undefined)[]): Headers {
  const h = new Headers(headers);
  for (const list of cookies) for (const c of list ?? []) h.append('set-cookie', c);
  return h;
}
