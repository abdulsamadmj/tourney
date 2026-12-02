/**
 * Google sign-in routes (docs/design/AUTH_PLATFORM_PLAN.md section 3.2). Handlers call the engine
 * (worker/auth/engine.ts), never better-auth.
 *
 * WP-B: implement. Contract:
 *   POST /api/auth/google/start  {intent:'continue'|'link', next?, invite_token?} -> {url} + state cookie.
 *        404 google_off unless googleConfigured(env) && setting google_signin === 'on'.
 *        continue: enforceRate(c, [oauthStartRateRule(ip)]); allowSignUp = effective sign-up mode is
 *        'open', or 'invite' with a usable invite_token (findActiveMemberInvite). link: organiser
 *        session required (requireOrganiser; captains 403). `next`: same-site path (fromPath rules),
 *        default /dashboard (/account for link). engine.googleStart(c, {intent, allowSignUp, next}).
 *   GET  /api/auth/callback/google -> engine.callback(c) (always a 302, error codes normalised).
 *        On success (location without ?error=) also clear tf_session and delete that `sessions` row.
 *   POST /api/auth/google/unlink -> engine.unlinkGoogle(c); audit 'user.google_unlinked'.
 */
import type { Ctx } from '../context';
import { notImplemented } from '../http';

type Params = Record<string, string>;

/** POST /api/auth/google/start */
export async function start(_c: Ctx, _p: Params): Promise<Response> {
  throw notImplemented('Google sign-in'); // WP-B:
}

/** GET /api/auth/callback/google */
export async function callback(_c: Ctx, _p: Params): Promise<Response> {
  throw notImplemented('Google sign-in'); // WP-B:
}

/** POST /api/auth/google/unlink */
export async function unlink(_c: Ctx, _p: Params): Promise<Response> {
  throw notImplemented('Disconnecting Google'); // WP-B:
}
