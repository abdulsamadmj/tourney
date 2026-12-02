/**
 * Organiser accounts: POST /api/auth/signup.
 *
 * WP2 owns this file. Contract: docs/design/MULTI_TENANT.md section 3.1 (request, 201 SessionPayload
 * + session cookie, error codes) and the order: mode check -> field validation -> enforceRate
 * (signupRateRules) -> Turnstile (worker/auth/turnstile.ts) -> email exists -> hashPassword ->
 * batch insert auth_users + profiles (role admin) -> createSession -> sessionPayload().
 */
import type { Ctx } from '../context';
import { notImplemented } from '../http';

type Params = Record<string, string>;

/** POST /api/auth/signup {email, password, display_name, turnstile_token?, invite_token?} -> 201 SessionPayload */
export async function signup(_c: Ctx, _p: Params): Promise<Response> {
  // WP2: implement sign-up (section 3.1). Use signupMode()/appConfig()/sessionPayload() from ./auth.
  throw notImplemented('Sign-up');
}
