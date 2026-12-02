/**
 * Cookie sessions stored in D1 (table `sessions`). The browser holds a random 256-bit
 * token in an HttpOnly, Secure, SameSite=Strict cookie; D1 stores only its SHA-256.
 */
import type { UserRole } from '../../src/types/database.types';

export const SESSION_COOKIE = 'tf_session';

export interface Actor {
  userId: string;
  email: string;
  role: UserRole;
  displayName: string;
}

export interface SessionInfo {
  sessionId: string;
  actor: Actor;
  mustChangePassword: boolean;
}

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function ttlDays(env: Env): number {
  const n = Number(env.SESSION_TTL_DAYS);
  return Number.isFinite(n) && n > 0 && n <= 90 ? n : 14;
}

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
}

export async function createSession(env: Env, userId: string, request: Request): Promise<{ token: string; maxAge: number }> {
  const token = newToken();
  const maxAge = Math.round(ttlDays(env) * 86400);
  const now = new Date();
  const expires = new Date(now.getTime() + maxAge * 1000);
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      await sha256Hex(token),
      userId,
      now.toISOString(),
      expires.toISOString(),
      now.toISOString(),
      clientIp(request),
      (request.headers.get('user-agent') ?? '').slice(0, 300),
    )
    .run();
  return { token, maxAge };
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

interface SessionRow {
  id: string;
  expires_at: string;
  last_seen_at: string;
  user_id: string;
  email: string;
  disabled: number;
  must_change_password: number;
  role: UserRole;
  display_name: string;
}

export async function loadSession(env: Env, request: Request, ctx?: ExecutionContext): Promise<SessionInfo | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const sessionId = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.id, s.expires_at, s.last_seen_at, u.id AS user_id, u.email, u.disabled, u.must_change_password,
            p.role, p.display_name
       FROM sessions s
       JOIN auth_users u ON u.id = s.user_id
       JOIN profiles p ON p.id = u.id
      WHERE s.id = ?`,
  )
    .bind(sessionId)
    .first<SessionRow>();
  if (!row) return null;
  const now = Date.now();
  if (Date.parse(row.expires_at) <= now || row.disabled === 1) {
    const del = env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
    if (ctx) ctx.waitUntil(del);
    else await del;
    return null;
  }
  if (now - Date.parse(row.last_seen_at) > TOUCH_INTERVAL_MS) {
    const touch = env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(new Date(now).toISOString(), sessionId).run();
    if (ctx) ctx.waitUntil(touch);
  }
  return {
    sessionId,
    mustChangePassword: row.must_change_password === 1,
    actor: { userId: row.user_id, email: row.email, role: row.role, displayName: row.display_name },
  };
}

export async function destroySession(env: Env, request: Request): Promise<void> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 100) return;
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(token)).run();
}

/** `Secure` everywhere except plain-http localhost (wrangler dev), where browsers may drop it. */
function secureAttr(request: Request): string {
  const url = new URL(request.url);
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  return local ? '' : '; Secure';
}

export function sessionCookie(request: Request, token: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureAttr(request)}`;
}

export function clearSessionCookie(request: Request): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureAttr(request)}`;
}
