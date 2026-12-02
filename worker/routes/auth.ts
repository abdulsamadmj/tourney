/** /api/auth/*: email + password sign-in with cookie sessions (replaces Supabase Auth). */
import { DUMMY_HASH, hashPassword, iterationsFrom, passwordProblem, verifyPassword } from '../auth/password';
import { clearSessionCookie, clientIp, createSession, destroySession, sessionCookie } from '../auth/session';
import { requireUser, type Ctx } from '../context';
import { findCaptainTeam, getProfile } from '../db/queries';
import { HttpError, badRequest, json, readJson, str } from '../http';

const WINDOW_MINUTES = 15;
const MAX_FAILS_PER_EMAIL = 8;
const MAX_FAILS_PER_IP = 30;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function sessionPayload(c: Ctx, userId: string, email: string, mustChangePassword: boolean) {
  const [profile, captainTeam] = await Promise.all([getProfile(c.env.DB, userId), findCaptainTeam(c.env.DB, userId)]);
  return {
    user: { id: userId, email, must_change_password: mustChangePassword },
    profile,
    captainTeam: profile?.role === 'captain' ? captainTeam : null,
  };
}

/** GET /api/auth/me: current session (200 with nulls when signed out, so no console noise). */
export async function me(c: Ctx): Promise<Response> {
  if (!c.session) return json({ user: null, profile: null, captainTeam: null });
  const { actor, mustChangePassword } = c.session;
  return json(await sessionPayload(c, actor.userId, actor.email, mustChangePassword));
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

  const user = await db
    .prepare('SELECT id, email, password_hash, disabled, must_change_password FROM auth_users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string; password_hash: string; disabled: number; must_change_password: number }>();
  // Always run one PBKDF2 so unknown emails take as long as wrong passwords.
  const valid = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  const profile = user && valid ? await getProfile(db, user.id) : null;
  if (!user || !valid || user.disabled === 1 || !profile) {
    await db.prepare('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)').bind(email, ip, new Date().toISOString()).run();
    // Opportunistic cleanup of old attempts.
    c.exec.waitUntil(db.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(since).run());
    throw new HttpError(401, 'Invalid email or password.', 'invalid_credentials');
  }

  const now = new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(now, user.id),
    db.prepare('DELETE FROM login_attempts WHERE email = ?').bind(email),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(user.id, now),
  ]);
  const { token, maxAge } = await createSession(c.env, user.id, c.request);
  const payload = await sessionPayload(c, user.id, user.email, user.must_change_password === 1);
  return json(payload, 200, { 'set-cookie': sessionCookie(c.request, token, maxAge) });
}

/** POST /api/auth/logout */
export async function logout(c: Ctx): Promise<Response> {
  await destroySession(c.env, c.request);
  return json({ success: true }, 200, { 'set-cookie': clearSessionCookie(c.request) });
}

/** POST /api/auth/password {current_password, new_password}: also signs out other sessions. */
export async function changePassword(c: Ctx): Promise<Response> {
  const actor = requireUser(c);
  const body = await readJson(c.request, 4096);
  const current = str(body, 'current_password', { required: true, max: 256 }) ?? '';
  const next = body.new_password;
  const problem = passwordProblem(next);
  if (problem) throw badRequest(problem);
  const db = c.env.DB;
  const row = await db.prepare('SELECT password_hash FROM auth_users WHERE id = ?').bind(actor.userId).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    throw new HttpError(401, 'Current password is incorrect.', 'invalid_credentials');
  }
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare('UPDATE auth_users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?')
      .bind(await hashPassword(next as string, iterationsFrom(c.env.PASSWORD_HASH_ITERATIONS)), now, actor.userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(actor.userId, c.session!.sessionId),
  ]);
  return json({ success: true });
}
