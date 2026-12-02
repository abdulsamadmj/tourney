/**
 * Organiser accounts: POST /api/auth/signup.
 *
 * Contract: docs/design/MULTI_TENANT.md section 3.1. Order (cheap checks first, so a refused
 * request never pays for PBKDF2):
 *   mode check -> field validation -> enforceRate (signupRateRules) -> Turnstile -> invite token
 *   (invite mode only) -> email exists -> engine.signUpEmail (auth_users, credential account with
 *   the PBKDF2 hash, profile, audit row, then the organiser session) -> SessionPayload.
 * Phase 2 (AUTH_PLATFORM_PLAN.md 3.2): the mode is the stricter of SIGNUP_MODE and the platform
 * setting; the global daily cap comes from the settings too.
 */
import { getEngine, withCookies } from '../auth/engine';
import { passwordProblem } from '../auth/password';
import { clearSessionCookie, clientIp, destroyOrganiserSession, destroySession } from '../auth/session';
import { effectiveSignupMode } from '../platform/settings';
import { MAX_TURNSTILE_TOKEN, turnstileMode, verifyTurnstile } from '../auth/turnstile';
import type { Ctx } from '../context';
import { HttpError, badRequest, json, readJson } from '../http';
import { effectiveLimits, enforceRate, signupRateRules } from '../limits';
import { EMAIL_RE, sessionPayload } from './auth';
import { findActiveMemberInvite } from './members';

type Params = Record<string, string>;

export const DISPLAY_NAME_MAX = 80;
const EMAIL_MAX = 254;

export interface ParsedSignup {
  email: string;
  password: string;
  display_name: string;
  turnstile_token: string | null;
  invite_token: string | null;
}

/** Validates a sign-up body (pure). Throws 400 `bad_request` with `details.field`. */
export function parseSignup(body: Record<string, unknown>): ParsedSignup {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > EMAIL_MAX || !EMAIL_RE.test(email)) throw badRequest('Enter a valid email address.', { field: 'email' });
  const problem = passwordProblem(body.password);
  if (problem) throw badRequest(problem, { field: 'password' });
  const display_name = typeof body.display_name === 'string' ? body.display_name.trim().replace(/\s+/g, ' ') : '';
  if (!display_name) throw badRequest('Enter your name.', { field: 'display_name' });
  if (display_name.length > DISPLAY_NAME_MAX) throw badRequest(`Your name can be at most ${DISPLAY_NAME_MAX} characters.`, { field: 'display_name' });
  const optional = (key: string, max: number): string | null => {
    const v = body[key];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || v.length > max) throw badRequest(`${key} is not valid`, { field: key });
    return v;
  };
  return {
    email,
    password: body.password as string,
    display_name,
    turnstile_token: optional('turnstile_token', MAX_TURNSTILE_TOKEN),
    invite_token: optional('invite_token', 100),
  };
}

/** POST /api/auth/signup {email, password, display_name, turnstile_token?, invite_token?} -> 201 SessionPayload */
export async function signup(c: Ctx, _p: Params): Promise<Response> {
  const mode = await effectiveSignupMode(c);
  if (mode === 'closed') throw new HttpError(403, 'Sign-up is closed right now.', 'signup_closed');
  const turnstile = turnstileMode(c);
  if (turnstile === 'unavailable') {
    // No Turnstile secret outside localhost: fail closed rather than accept unchecked sign-ups.
    throw new HttpError(503, 'Sign-up is not available yet. Try again later.', 'signup_unavailable');
  }

  const input = parseSignup(await readJson(c.request, 8192));
  const ip = clientIp(c.request);
  await enforceRate(c, signupRateRules(ip, (await effectiveLimits(c)).signups_global_day));

  if (turnstile === 'required' && !(await verifyTurnstile(c.env, input.turnstile_token, ip))) {
    throw new HttpError(400, 'The anti-bot check failed. Reload the page and try again.', 'turnstile_failed');
  }
  if (mode === 'invite') {
    // Invite-only: a usable co-admin link is required. It is not consumed here; the SPA accepts
    // it right after sign-up.
    if (!input.invite_token) throw new HttpError(403, 'Sign-up is by invitation only. Open the invite link you were sent.', 'signup_closed');
    await findActiveMemberInvite(c, input.invite_token);
  }

  const db = c.env.DB;
  const existing = await db.prepare('SELECT 1 AS hit FROM auth_users WHERE email = ?').bind(input.email).first();
  if (existing) throw emailTaken();

  // The hand-rolled engine writes user, credential, profile and audit in one batch; the dormant
  // better-auth engine writes them one by one (no D1 transactions) and loadSession heals a missing
  // profile.
  const created = await (await getEngine(c)).signUpEmail(c, { email: input.email, password: input.password, name: input.display_name });

  // Replace whatever session this browser had (a captain link, another account).
  if (c.session?.kind === 'legacy') await destroySession(c.env, c.request);
  else if (c.session?.kind === 'organiser') await destroyOrganiserSession(c.env, c.request);
  const payload = await sessionPayload({ ...c, session: null }, created.userId, input.email, false);
  return json(payload, 201, withCookies({ 'set-cookie': clearSessionCookie(c.request) }, created.setCookies));
}

const emailTaken = () => new HttpError(409, 'An account with this email already exists. Sign in instead.', 'email_taken', { field: 'email' });
