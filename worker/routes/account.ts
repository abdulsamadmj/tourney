/**
 * Organiser accounts: POST /api/auth/signup.
 *
 * Contract: docs/design/MULTI_TENANT.md section 3.1. Order (cheap checks first, so a refused
 * request never pays for PBKDF2):
 *   mode check -> field validation -> enforceRate (signupRateRules) -> Turnstile -> invite token
 *   (invite mode only) -> email exists -> hashPassword (the only PBKDF2) -> batch insert
 *   auth_users + profiles (role admin) -> createSession -> SessionPayload.
 */
import { hashPassword, iterationsFrom, passwordProblem } from '../auth/password';
import { clientIp, createSession, destroySession, sessionCookie } from '../auth/session';
import { MAX_TURNSTILE_TOKEN, turnstileMode, verifyTurnstile } from '../auth/turnstile';
import type { Ctx } from '../context';
import { HttpError, badRequest, json, readJson } from '../http';
import { enforceRate, signupRateRules } from '../limits';
import { EMAIL_RE, sessionPayload, signupMode } from './auth';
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
  const mode = signupMode(c.env);
  if (mode === 'closed') throw new HttpError(403, 'Sign-up is closed right now.', 'signup_closed');
  const turnstile = turnstileMode(c);
  if (turnstile === 'unavailable') {
    // No Turnstile secret outside localhost: fail closed rather than accept unchecked sign-ups.
    throw new HttpError(503, 'Sign-up is not available yet. Try again later.', 'signup_unavailable');
  }

  const input = parseSignup(await readJson(c.request, 8192));
  const ip = clientIp(c.request);
  await enforceRate(c, signupRateRules(ip));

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

  const hash = await hashPassword(input.password, iterationsFrom(c.env.PASSWORD_HASH_ITERATIONS));
  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await db.batch([
      db
        .prepare('INSERT INTO auth_users (id, email, password_hash, created_at, updated_at, last_sign_in_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(userId, input.email, hash, now, now, now),
      db
        .prepare(`INSERT INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)`)
        .bind(userId, input.display_name, input.email, now, now),
    ]);
  } catch (e) {
    // Two sign-ups for one address at the same moment.
    if (/UNIQUE constraint failed:\s*auth_users\.email/i.test(String(e))) throw emailTaken();
    throw e;
  }

  // Replace whatever session this browser had (a captain link, another account).
  if (c.session) await destroySession(c.env, c.request);
  const { token, maxAge } = await createSession(c.env, userId, c.request);
  const payload = await sessionPayload(c, userId, input.email, false);
  return json(payload, 201, { 'set-cookie': sessionCookie(c.request, token, maxAge) });
}

const emailTaken = () => new HttpError(409, 'An account with this email already exists. Sign in instead.', 'email_taken', { field: 'email' });
