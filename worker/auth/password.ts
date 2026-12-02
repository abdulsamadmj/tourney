/**
 * Password hashing with PBKDF2-HMAC-SHA256 via WebCrypto.
 *
 * Format: pbkdf2_sha256$<iterations>$<salt base64>$<hash base64>
 *
 * Cost: 20,000 iterations by default (PASSWORD_HASH_ITERATIONS). That is about 4 ms of CPU,
 * so an admin sign-in fits the Workers Free 10 ms CPU limit with room to spare (100k would
 * take ~20 ms). Only admins sign in with a password (captains use invite links, see
 * invite.ts), so no other request pays for PBKDF2. The iteration count is stored in every
 * hash, so it can be raised later (e.g. on Workers Paid): old hashes still verify and are
 * re-hashed at the new cost on the next successful sign-in (needsRehash).
 * 100,000 is the most the Workers runtime allows (higher counts throw NotSupportedError).
 *
 * No imports: also used from Node (scripts/cf-create-user.ts), where crypto.subtle,
 * btoa and atob are globals.
 */

/** Workers runtime ceiling for PBKDF2 iterations. */
export const PBKDF2_MAX_ITERATIONS = 100_000;
/** Default cost for new hashes: free-tier safe (~4 ms CPU). */
export const PBKDF2_DEFAULT_ITERATIONS = 20_000;
const PBKDF2_MIN_ITERATIONS = 10_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const PREFIX = 'pbkdf2_sha256';

/** Iterations for new hashes from the PASSWORD_HASH_ITERATIONS var (10k..100k, default 20k). */
export function iterationsFrom(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= PBKDF2_MIN_ITERATIONS && n <= PBKDF2_MAX_ITERATIONS ? n : PBKDF2_DEFAULT_ITERATIONS;
}

/** Iteration count stored in a hash, or null if it is not one of our PBKDF2 hashes. */
export function hashIterations(stored: string): number | null {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;
  const n = Number(parts[1]);
  return Number.isInteger(n) && n >= 1 && n <= PBKDF2_MAX_ITERATIONS ? n : null;
}

/** True when a verified hash should be replaced by one at the configured cost. */
export function needsRehash(stored: string, iterations: number): boolean {
  return hashIterations(stored) !== iterations;
}

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, HASH_BITS);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_DEFAULT_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, iterations);
  return `${PREFIX}$${iterations}$${toB64(salt)}$${toB64(hash)}`;
}

/** Constant-time comparison of two byte arrays. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const iterations = hashIterations(stored);
  if (iterations === null) return false;
  const parts = stored.split('$');
  let salt: Uint8Array<ArrayBuffer>;
  let expected: Uint8Array;
  try {
    salt = fromB64(parts[2]);
    expected = fromB64(parts[3]);
  } catch {
    return false;
  }
  const actual = await derive(password, salt, iterations);
  return timingSafeEqual(actual, expected);
}

/**
 * A hash nothing verifies against, at the given cost: checked when the email is unknown or
 * the account has no password (invite-only captains), so every failure takes as long.
 */
export function dummyHash(iterations: number): string {
  return `${PREFIX}$${iterations}$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=`;
}

/** password_hash of accounts that cannot sign in with a password (captains with invite links). */
export const NO_PASSWORD = '!invite-only';

/**
 * password_hash of an organiser account created without a password (Google sign-up). Engine-neutral;
 * accounts written before this name carry '!better-auth', which means the same. No code compares
 * either value: any password_hash that is not a PBKDF2 hash (isPasswordlessHash) never verifies.
 */
export const NO_PASSWORD_ACCOUNT = '!no-password';
/** Placeholder values that existing rows may still carry (all mean "no password"). */
export const LEGACY_NO_PASSWORD = ['!better-auth'] as const;

/** True for every placeholder password_hash ('!invite-only', '!no-password', '!better-auth', ...). */
export function isPasswordlessHash(stored: string | null | undefined): boolean {
  return !stored || stored.startsWith('!');
}

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return 'Password is too long.';
  return null;
}

/** Random temporary password: 16 url-safe chars plus a fixed suffix that satisfies common complexity rules. */
export function generateTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const limit = 256 - (256 % alphabet.length); // rejection sampling: no modulo bias
  let out = '';
  while (out.length < 16) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < limit && out.length < 16) out += alphabet[b % alphabet.length];
    }
  }
  return `${out}Aa1!`;
}
