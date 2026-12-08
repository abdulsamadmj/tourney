/**
 * Sessions: two kinds, one Actor (docs/design/AUTH_PLATFORM_PLAN.md section 2.5).
 *
 *   organiser  created by the auth engine (Google sign-in, a recovery link, "view as"); row in
 *              `auth_sessions` (raw 32-char token); cookie `tf.session_token` (`__Secure-` on
 *              https) = token + '.' + base64(HMAC-SHA256(BETTER_AUTH_SECRET, token)), SameSite=Lax.
 *   legacy     captains (invite links) and organiser sessions opened before phase 2; row in
 *              `sessions` (SHA-256 of the token); cookie `tf_session`, SameSite=Strict.
 *
 * loadSession reads either with ONE SQL query of our own: the engine never runs on a normal API
 * request. The organiser cookie is checked first.
 */
import type { UserRole } from '../../src/types/database.types';
import type { TournamentRole } from '../../src/types/tenancy';
import { isPlaceholderEmail, randomToken, sha256Hex } from './invite';

export { sha256Hex };
export type { TournamentRole };

export const SESSION_COOKIE = 'tf_session';
/** Organiser session cookie (better-auth's naming, kept since phase 2); `__Secure-` prefixed when the origin is https. */
export const BA_COOKIE = 'tf.session_token';
export const BA_COOKIE_SECURE = `__Secure-${BA_COOKIE}`;

/**
 * Account kind: profiles.role, or 'player' for a player account (0019 player_accounts: an auth user
 * with no profile, linked to one players row). 'player' matches no `role === 'admin' | 'captain'`
 * check anywhere, so it grants nothing beyond worker/routes/players.ts.
 */
export type ActorRole = UserRole | 'player';

export interface Actor {
  userId: string;
  email: string;
  /** Account kind (profiles.role, or 'player'). NOT an authorisation decision outside scopedActor(). */
  role: ActorRole;
  displayName: string;
  /** auth_users.platform_role === 'admin': acts as owner of every tournament, opens /platform. */
  isPlatformAdmin: boolean;
  /** tournament id -> role, from tournament_members. Empty for captains. */
  memberships: Record<string, TournamentRole>;
  /** profiles.tournament_id; set for captain accounts only. */
  captainTournamentId: string | null;
  /**
   * Tournaments among the actor's memberships / captain tournament that the platform disabled
   * (tournaments.disabled_at). context.ts answers 403 tournament_disabled for them.
   */
  disabledTournaments?: string[];
  /**
   * The players row this account is, and its tournament: a player account's (0019 player_accounts),
   * or a captain account's linked player (0020 players.user_id: a captain is a player). Only
   * POST /api/player/photo reads it (their own photo); it grants nothing else.
   */
  player?: { playerId: string; tournamentId: string } | null;
}

export interface SessionInfo {
  /** auth_sessions.id (organiser) or sessions.id = SHA-256 of the token (legacy). */
  sessionId: string;
  actor: Actor;
  /** Which table the session lives in. */
  kind: 'organiser' | 'legacy';
  /** The platform admin's user id while they view the app as this user (read-only). */
  impersonatedBy: string | null;
  /** The platform admin's email (impersonation banner). */
  impersonatorEmail?: string | null;
  expiresAt: string;
  /** auth_sessions.updated_at (organiser): when the session was last extended. */
  updatedAt?: string;
}

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export function ttlDays(env: Env): number {
  const n = Number(env.SESSION_TTL_DAYS);
  return Number.isFinite(n) && n > 0 && n <= 90 ? n : 14;
}

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
}

/** localhost / 127.0.0.1 / ::1 (wrangler dev, tests). Same rule as limits.ts isLocalRequest. */
export function isLocalUrl(url: URL): boolean {
  const host = url.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/**
 * Fixed secret for wrangler dev and the tests on localhost when BETTER_AUTH_SECRET is not set.
 * Never used off localhost (getEngine answers 503 auth_unavailable there instead).
 */
export const DEV_AUTH_SECRET = 'tourney-local-dev-only-secret-0123456789abcdef';

/** The organiser-cookie signing secret (BETTER_AUTH_SECRET) for this request, or null (off localhost without it). */
export function authSecret(env: Pick<Env, 'BETTER_AUTH_SECRET'>, url: URL): string | null {
  const s = (env.BETTER_AUTH_SECRET ?? '').trim();
  if (s) return s;
  return isLocalUrl(url) ? DEV_AUTH_SECRET : null;
}

export async function createSession(
  env: Env,
  userId: string,
  request: Request,
  opts: { days?: number; inviteId?: string } = {},
): Promise<{ token: string; maxAge: number }> {
  const token = randomToken();
  const maxAge = Math.round((opts.days ?? ttlDays(env)) * 86400);
  const now = new Date();
  const expires = new Date(now.getTime() + maxAge * 1000);
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent, invite_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      await sha256Hex(token),
      userId,
      now.toISOString(),
      expires.toISOString(),
      now.toISOString(),
      clientIp(request),
      (request.headers.get('user-agent') ?? '').slice(0, 300),
      opts.inviteId ?? null,
    )
    .run();
  return { token, maxAge };
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** Raw value of the organiser session cookie (`__Secure-` name first), or null. */
export function organiserCookie(request: Request): string | null {
  return readCookie(request, BA_COOKIE_SECURE) ?? readCookie(request, BA_COOKIE);
}

// ---------------------------------------------------------------- signed cookie (better-call format)

const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keys.set(secret, key);
  }
  return key;
}

/**
 * Splits a signed cookie value into token and signature: URL-decoded, split at the last '.',
 * signature = 44-char base64 of an HMAC-SHA256 (better-call's format). Null when malformed.
 */
export function parseSignedCookie(raw: string | null | undefined): { token: string; signature: string } | null {
  if (!raw || raw.length > 300) return null;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const dot = value.lastIndexOf('.');
  if (dot < 1) return null;
  const token = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (signature.length !== 44 || !signature.endsWith('=') || token.length > 200) return null;
  return { token, signature };
}

/** The session token of a signed organiser cookie when its HMAC matches `secret`, else null. */
export async function verifySignedCookie(raw: string | null | undefined, secret: string): Promise<string | null> {
  const parsed = parseSignedCookie(raw);
  if (!parsed) return null;
  let sig: Uint8Array<ArrayBuffer>;
  try {
    const bin = atob(parsed.signature);
    sig = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) sig[i] = bin.charCodeAt(i);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, new TextEncoder().encode(parsed.token));
  return ok ? parsed.token : null;
}

/** Signs a token in the organiser-cookie format (the engine, and the contract tests). */
export async function signCookieValue(token: string, secret: string): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(token)));
  let s = '';
  for (const b of sig) s += String.fromCharCode(b);
  return encodeURIComponent(`${token}.${btoa(s)}`);
}

// ---------------------------------------------------------------- account state

/**
 * auth_users.disabled with the admin plugin's expiry (disabled_until, better-auth's banExpires):
 * disabled when the flag is set and there is no expiry or it is still in the future.
 */
export function isDisabled(disabled: number | boolean | null | undefined, disabledUntil: string | null | undefined, now = Date.now()): boolean {
  if (!(disabled === 1 || disabled === true)) return false;
  if (!disabledUntil) return true;
  const until = Date.parse(disabledUntil);
  return Number.isNaN(until) || until > now;
}

/** Parse the memberships column; ignores anything that is not a known role. */
export function parseMemberships(raw: string | null | undefined): Record<string, TournamentRole> {
  const out: Record<string, TournamentRole> = {};
  if (!raw) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  for (const [id, role] of Object.entries(parsed as Record<string, unknown>)) {
    if (role === 'owner' || role === 'admin') out[id] = role;
  }
  return out;
}

/** Display name for an organiser profile created from an auth_users row (self-heal, Google sign-up). */
export function organiserDisplayName(name: string | null | undefined, email: string): string {
  const n = (name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  return n || email.split('@')[0].slice(0, 80) || 'Organiser';
}

// ---------------------------------------------------------------- loadSession

interface ActorRow {
  user_id: string;
  email: string;
  disabled: number;
  disabled_until: string | null;
  name: string;
  platform_role: string;
  /** Null when the profile row is missing (a partial write; loadSession self-heals it). */
  role: UserRole | null;
  display_name: string | null;
  captain_tournament_id: string | null;
  /** JSON object tournament id -> role (json_group_object). */
  memberships: string | null;
  /** JSON array of disabled tournament ids. */
  disabled_tournaments: string | null;
}

/** Parse the disabled_tournaments column (JSON array of ids). */
export function parseIdList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

interface OrganiserRow extends ActorRow {
  id: string;
  expires_at: string;
  updated_at: string;
  impersonated_by: string | null;
  impersonator_email: string | null;
}

interface LegacyRow extends ActorRow {
  id: string;
  expires_at: string;
  last_seen_at: string;
  /** Captain accounts: the player linked to the account (0020 players.user_id), or null. */
  linked_player_id: string | null;
  linked_player_tournament_id: string | null;
}

const ACTOR_COLUMNS = `u.id AS user_id, u.email, u.disabled, u.disabled_until, u.name, u.platform_role,
            p.role, p.display_name, p.tournament_id AS captain_tournament_id,
            (SELECT json_group_object(m.tournament_id, m.role) FROM tournament_members m WHERE m.user_id = u.id) AS memberships,
            (SELECT json_group_array(t.id) FROM tournaments t
              WHERE t.disabled_at IS NOT NULL
                AND (t.id = p.tournament_id OR t.id IN (SELECT m2.tournament_id FROM tournament_members m2 WHERE m2.user_id = u.id))) AS disabled_tournaments`;

function toActor(row: ActorRow, role: ActorRole, displayName: string): Actor {
  return {
    userId: row.user_id,
    email: row.email,
    role,
    displayName,
    isPlatformAdmin: row.platform_role === 'admin',
    memberships: role === 'admin' ? parseMemberships(row.memberships) : {},
    captainTournamentId: role === 'captain' ? (row.captain_tournament_id ?? null) : null,
    disabledTournaments: parseIdList(row.disabled_tournaments),
  };
}

function later(ctx: ExecutionContext | undefined, p: Promise<unknown>): Promise<unknown> | undefined {
  if (ctx) {
    ctx.waitUntil(p.catch(e => console.error(JSON.stringify({ event: 'session_cleanup_failed', message: String(e) }))));
    return undefined;
  }
  return p;
}

export async function loadSession(env: Env, request: Request, ctx?: ExecutionContext): Promise<SessionInfo | null> {
  const raw = organiserCookie(request);
  if (raw) {
    const info = await loadOrganiserSession(env, request, raw, ctx);
    if (info) return info;
  }
  return loadLegacySession(env, request, ctx);
}

/** Branch 1: organiser cookie -> auth_sessions. Null (signed out) on a bad signature, expiry or a disabled account. */
async function loadOrganiserSession(env: Env, request: Request, raw: string, ctx?: ExecutionContext): Promise<SessionInfo | null> {
  const secret = authSecret(env, new URL(request.url));
  if (!secret) return null;
  const token = await verifySignedCookie(raw, secret);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT s.id, s.expires_at, s.updated_at, s.impersonated_by,
            (SELECT a.email FROM auth_users a WHERE a.id = s.impersonated_by) AS impersonator_email,
            ${ACTOR_COLUMNS}
       FROM auth_sessions s
       JOIN auth_users u ON u.id = s.user_id
       LEFT JOIN profiles p ON p.id = u.id
      WHERE s.token = ?`,
  )
    .bind(token)
    .first<OrganiserRow>();
  if (!row) return null;
  const now = Date.now();
  // Captains never hold an organiser session (the engine refuses them); drop any.
  const captainOrOrphan = row.role === 'captain' || (row.role === null && isPlaceholderEmail(row.email));
  if (Date.parse(row.expires_at) <= now || isDisabled(row.disabled, row.disabled_until, now) || captainOrOrphan) {
    await later(ctx, env.DB.prepare('DELETE FROM auth_sessions WHERE id = ?').bind(row.id).run());
    return null;
  }
  let displayName = row.display_name ?? '';
  if (row.role === null) {
    // An auth_users row without a profile (a script, or a partial write): self-heal with an
    // organiser profile from auth_users.
    displayName = organiserDisplayName(row.name, row.email);
    const at = new Date(now).toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)`,
    )
      .bind(row.user_id, displayName, row.email, at, at)
      .run();
  }
  return {
    sessionId: row.id,
    kind: 'organiser',
    impersonatedBy: row.impersonated_by ?? null,
    impersonatorEmail: row.impersonator_email ?? null,
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
    actor: toActor(row, 'admin', displayName),
  };
}

/**
 * The player a profile-less account is (player_accounts, 0019), with its tournament and whether the
 * platform disabled that tournament. Null when there is no link, or before 0019 is applied (the
 * table is missing: captains and organisers never get here, so they are unaffected either way).
 */
export async function findPlayerLink(
  db: D1Database,
  userId: string,
): Promise<{ player_id: string; tournament_id: string; full_name: string; tournament_disabled: number } | null> {
  try {
    return await db
      .prepare(
        `SELECT a.player_id, a.tournament_id, pl.full_name, (t.disabled_at IS NOT NULL) AS tournament_disabled
           FROM player_accounts a
           JOIN players pl ON pl.id = a.player_id
           JOIN tournaments t ON t.id = a.tournament_id
          WHERE a.user_id = ?`,
      )
      .bind(userId)
      .first();
  } catch {
    return null;
  }
}

/** Branch 2: tf_session -> sessions (captains, player accounts, organiser sessions from before phase 2). */
async function loadLegacySession(env: Env, request: Request, ctx?: ExecutionContext): Promise<SessionInfo | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const sessionId = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.id, s.expires_at, s.last_seen_at, ${ACTOR_COLUMNS},
            lp.id AS linked_player_id, lp.tournament_id AS linked_player_tournament_id
       FROM sessions s
       JOIN auth_users u ON u.id = s.user_id
       LEFT JOIN profiles p ON p.id = u.id
       LEFT JOIN players lp ON lp.user_id = u.id AND p.role = 'captain'
      WHERE s.id = ?`,
  )
    .bind(sessionId)
    .first<LegacyRow>();
  if (!row) return null;
  // No profile: only a player account (an invite-link account linked in player_accounts) may sign in.
  const player = row.role ? null : isPlaceholderEmail(row.email) ? await findPlayerLink(env.DB, row.user_id) : null;
  if (!row.role && !player) return null;
  const now = Date.now();
  if (Date.parse(row.expires_at) <= now || isDisabled(row.disabled, row.disabled_until, now)) {
    await later(ctx, env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run());
    return null;
  }
  if (now - Date.parse(row.last_seen_at) > TOUCH_INTERVAL_MS) {
    const touch = env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(new Date(now).toISOString(), sessionId).run();
    if (ctx) ctx.waitUntil(touch);
  }
  if (player) {
    const actor = toActor(row, 'player', player.full_name);
    actor.player = { playerId: player.player_id, tournamentId: player.tournament_id };
    actor.disabledTournaments = player.tournament_disabled ? [player.tournament_id] : [];
    return { sessionId, kind: 'legacy', impersonatedBy: null, expiresAt: row.expires_at, actor };
  }
  const actor = toActor(row, row.role!, row.display_name ?? '');
  // A captain is a player (0020): the captain account's player, for their own player page and photo.
  if (row.role === 'captain' && row.linked_player_id && row.linked_player_tournament_id) {
    actor.player = { playerId: row.linked_player_id, tournamentId: row.linked_player_tournament_id };
  }
  return { sessionId, kind: 'legacy', impersonatedBy: null, expiresAt: row.expires_at, actor };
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

/**
 * Expires every organiser cookie this app uses (session token, admin session stash of
 * impersonation, OAuth state), under both the plain and the `__Secure-` names.
 */
export function clearOrganiserCookies(request: Request): string[] {
  const names = ['session_token', 'session_data', 'dont_remember', 'admin_session', 'state', 'oauth_state'];
  const out: string[] = [];
  const secure = secureAttr(request);
  for (const n of names) {
    out.push(`tf.${n}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
    if (secure) out.push(`__Secure-tf.${n}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`);
  }
  return out;
}

/** Ends this browser's organiser session row (no engine needed; used by invite sign-in, recovery and logout). */
export async function destroyOrganiserSession(env: Env, request: Request): Promise<void> {
  const raw = organiserCookie(request);
  const secret = raw ? authSecret(env, new URL(request.url)) : null;
  const token = raw && secret ? await verifySignedCookie(raw, secret) : null;
  if (token) await env.DB.prepare('DELETE FROM auth_sessions WHERE token = ?').bind(token).run();
}
