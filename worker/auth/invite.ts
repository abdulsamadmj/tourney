/**
 * Captain invite links: `https://<host>/invite#<token>`.
 *
 * The token is 32 random bytes in base64url (43 chars, 256 bits), so it cannot be guessed;
 * D1 stores only its SHA-256. Validating a link costs one SHA-256 and one D1 read (no
 * PBKDF2), which keeps captain sign-in far below the Workers Free 10 ms CPU limit.
 * A link is reusable until it is revoked or expires (default 30 days), so a captain can
 * sign in on a phone and a laptop. Sessions opened with it are tied to it (sessions.invite_id)
 * and end when it is revoked or regenerated.
 *
 * No imports: also used by scripts/cf-invite.ts in Node (crypto.subtle and btoa are globals).
 */

/** 32 random bytes, base64url without padding (43 chars). Session and invite tokens. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const INVITE_TTL_DAYS = 30;
/** Lifetime of the session cookie set by an invite link. */
export const INVITE_SESSION_DAYS = 30;
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export type InviteState = 'active' | 'revoked' | 'expired';

export interface InviteRow {
  id: string;
  user_id: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  use_count: number;
}

export const newInviteToken = randomToken;
export const hashInviteToken = (token: string) => sha256Hex(token);

/** Whether a stored invite can still be used at `now` (ms since epoch). */
export function inviteState(row: Pick<InviteRow, 'revoked_at' | 'expires_at'>, now: number): InviteState {
  if (row.revoked_at) return 'revoked';
  const expires = Date.parse(row.expires_at);
  if (!Number.isFinite(expires) || expires <= now) return 'expired';
  return 'active';
}

/** Shape check before touching the database (rejects garbage and oversized input). */
export function isInviteToken(value: unknown): value is string {
  return typeof value === 'string' && INVITE_TOKEN_RE.test(value);
}

/**
 * auth_users.password_hash of every account (NOT NULL column): nobody signs in with a password
 * (organisers use Google, captains invite links). Migration 0008 set it on every existing row;
 * older rows may have carried '!invite-only' or '!better-auth', which meant the same.
 */
export const NO_PASSWORD = '!no-password';

/** auth_users.email is NOT NULL UNIQUE; captains without an email get an unroutable placeholder. */
export const placeholderEmail = (userId: string) => `${userId}@invite.invalid`;
export const isPlaceholderEmail = (email: string | null | undefined) => !!email && email.endsWith('@invite.invalid');

export function inviteUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/invite#${token}`;
}

export interface NewInvite {
  id: string;
  userId: string;
  token: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
}

/** A fresh invite for a user (not yet stored). */
export async function makeInvite(userId: string, now = new Date(), ttlDays = INVITE_TTL_DAYS): Promise<NewInvite> {
  const token = newInviteToken();
  return {
    id: crypto.randomUUID(),
    userId,
    token,
    tokenHash: await hashInviteToken(token),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlDays * 86_400_000).toISOString(),
  };
}

/** Columns of a NewInvite for an INSERT ... SELECT FROM json_each(?) bulk insert. */
export const inviteJson = (i: NewInvite) => ({ id: i.id, user_id: i.userId, token_hash: i.tokenHash, created_at: i.createdAt, expires_at: i.expiresAt });

export const INSERT_INVITES_SQL = `INSERT INTO invites (id, user_id, token_hash, created_at, expires_at)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.user_id'), json_extract(value, '$.token_hash'),
         json_extract(value, '$.created_at'), json_extract(value, '$.expires_at')
    FROM json_each(?)`;
