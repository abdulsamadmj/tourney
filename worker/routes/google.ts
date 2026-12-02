/**
 * Google sign-in routes (docs/design/AUTH_PLATFORM_PLAN.md section 3.2). Handlers call the engine
 * (worker/auth/engine.ts), never an auth library.
 *
 *   POST /api/auth/google/start  {intent:'continue'|'link', next?, invite_token?} -> {url} + state cookie.
 *        404 google_off unless googleConfigured(env) && setting google_signin === 'on'.
 *        continue: oauth_start rate rule (per IP per hour); a new account may be created when the
 *        effective sign-up mode is 'open', or 'invite' with a usable co-admin invite_token.
 *        link: an organiser session (captains 403; a pre-phase-2 tf_session organiser: 400 sign_in_again).
 *        `next`: a same-site path (the SPA's fromPath rules), default /dashboard (/account for link).
 *   GET  /api/auth/callback/google -> engine.callback (always a 302; errors go to /login?error= or
 *        /account?error= for link; new users land on /new). A sign-in also ends the browser's
 *        previous session of either kind (one identity per browser).
 *   POST /api/auth/google/unlink -> engine.unlinkGoogle (400 last_sign_in_method when Google is the
 *        only way in); audit user.google_unlinked.
 *
 * Account linking is never automatic into an unverified local email (the engine answers
 * account_not_linked); existing users connect Google from /account while signed in (intent link).
 */
import type { GoogleCallbackError, GoogleStartInput } from '../../src/types/tenancy';
import { getEngine, googleConfigured, withCookies } from '../auth/engine';
import { clearOrganiserCookies, clearSessionCookie, clientIp, destroyOrganiserSession, destroySession } from '../auth/session';
import { requireOrganiser, type Ctx } from '../context';
import { HttpError, badRequest, json, readJson } from '../http';
import { enforceRate, oauthStartRateRule } from '../limits';
import { auditStatement } from '../platform/audit';
import { effectiveSignupMode, getSettings } from '../platform/settings';
import type { PlatformSettings } from '../../src/types/platform';
import { findActiveMemberInvite } from './members';

type Params = Record<string, string>;

const NEXT_MAX = 512;

/** "Continue with Google" is offered: both secrets are set and the platform setting is on. */
export function googleEnabledWith(env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>, settings: Pick<PlatformSettings, 'google_signin'>): boolean {
  return googleConfigured(env) && settings.google_signin === 'on';
}

/** googleEnabledWith for this request (settings read once per request). */
export async function googleEnabled(c: Pick<Ctx, 'env'>): Promise<boolean> {
  return googleConfigured(c.env) && googleEnabledWith(c.env, await getSettings(c));
}

/**
 * `next` when it is a same-site path the SPA may land on (fromPath rules: starts with one '/', not
 * the sign-in or sign-up page), else the fallback. No scheme, host, backslash or control character.
 */
export function safeNext(next: unknown, fallback: string): string {
  if (typeof next !== 'string' || !next || next.length > NEXT_MAX) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  if (/^\/(login|signup)(\/|\?|#|$)/.test(next)) return fallback;
  return next;
}

const googleOff = () => new HttpError(404, 'Google sign-in is off.', 'google_off');

/**
 * Whether a Google sign-in started now may create a new account: sign-up mode `open`, or `invite`
 * with a usable co-admin invite token (checked, not consumed; the SPA accepts it after sign-in). An
 * unusable token only means no new account: an existing user can still sign in.
 */
async function signUpAllowed(c: Ctx, inviteToken: string | null): Promise<boolean> {
  const mode = await effectiveSignupMode(c);
  if (mode === 'open') return true;
  if (mode === 'closed' || !inviteToken) return false;
  try {
    await findActiveMemberInvite(c, inviteToken);
    return true;
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
}

/** POST /api/auth/google/start */
export async function start(c: Ctx, _p: Params): Promise<Response> {
  if (!(await googleEnabled(c))) throw googleOff();
  const body = await readJson(c.request, 4096);
  const intent = (body.intent ?? 'continue') as GoogleStartInput['intent'];
  if (intent !== 'continue' && intent !== 'link') throw badRequest('intent must be continue or link.', { field: 'intent' });
  const rawToken = body.invite_token;
  if (rawToken !== undefined && rawToken !== null && (typeof rawToken !== 'string' || rawToken.length > 100)) {
    throw badRequest('invite_token is not valid', { field: 'invite_token' });
  }

  let allowSignUp = false;
  if (intent === 'link') {
    requireOrganiser(c);
    // Linking needs a session the engine owns (auth_sessions); a pre-phase-2 tf_session does not qualify.
    if (c.session?.kind !== 'organiser') throw new HttpError(400, 'Sign out and sign in again to connect Google.', 'sign_in_again');
  } else {
    await enforceRate(c, [oauthStartRateRule(clientIp(c.request))]);
    allowSignUp = await signUpAllowed(c, typeof rawToken === 'string' && rawToken ? rawToken : null);
  }

  const next = safeNext(body.next, intent === 'link' ? '/account' : '/dashboard');
  const started = await (await getEngine(c)).googleStart(c, { intent, allowSignUp, next });
  return json({ url: started.url }, 200, withCookies(undefined, started.setCookies));
}

/** A redirect to /login?error=<code> that also expires the OAuth state cookie. */
function failRedirect(c: Ctx, code: GoogleCallbackError): Response {
  const h = new Headers({ location: `/login?error=${code}`, 'cache-control': 'no-store' });
  for (const x of clearOrganiserCookies(c.request)) if (/^(__Secure-)?tf\.state=/.test(x)) h.append('set-cookie', x);
  return new Response(null, { status: 302, headers: h });
}

/** The response opens a new organiser session (a sign-in, not a link). */
function opensSession(res: Response): boolean {
  return res.headers.getSetCookie().some(x => /^(__Secure-)?tf\.session_token=[^;]/.test(x));
}

/** GET /api/auth/callback/google */
export async function callback(c: Ctx, _p: Params): Promise<Response> {
  // Always a redirect: this is a browser navigation coming back from Google.
  let res: Response;
  try {
    if (!(await googleEnabled(c))) return failRedirect(c, 'google_failed');
    res = await (await getEngine(c)).callback(c);
  } catch (e) {
    console.error(JSON.stringify({ event: 'google_callback_error', error: String(e) }));
    return failRedirect(c, 'google_failed');
  }
  const location = res.headers.get('location') ?? '';
  if (res.status !== 302 || /[?&]error=/.test(location)) return res;

  // Success. One identity per browser: a captain / pre-phase-2 tf_session ends here, and a sign-in
  // replaces the organiser session this browser had (a link keeps it).
  const headers = new Headers(res.headers);
  const jobs: Promise<void>[] = [destroySession(c.env, c.request)];
  headers.append('set-cookie', clearSessionCookie(c.request));
  if (opensSession(res) && c.session?.kind === 'organiser') jobs.push(destroyOrganiserSession(c.env, c.request));
  await Promise.all(jobs);
  return new Response(null, { status: res.status, headers });
}

/** POST /api/auth/google/unlink */
export async function unlink(c: Ctx, _p: Params): Promise<Response> {
  const actor = requireOrganiser(c);
  await (await getEngine(c)).unlinkGoogle(c);
  await auditStatement(c, { action: 'user.google_unlinked', target_type: 'user', target_id: actor.userId, target_label: actor.email }).run();
  return json({ success: true });
}
