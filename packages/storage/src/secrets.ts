/**
 * `@tourney/storage/secrets`: envelope-free AES-256-GCM sealing of tenant credentials with WebCrypto.
 *
 * - KEK: 32 random bytes, base64, held as a Worker secret per version (`CRED_KEK_V1`, `CRED_KEK_V2`).
 * - Each seal: fresh random 12-byte IV, AAD = `tenantId|credentialId|field|keyVersion`, so a
 *   ciphertext copied to another tenant's row, or swapped between the key-ID and secret fields,
 *   fails to open instead of yielding a credential.
 * - Rotation: decrypt with the version recorded on the row, encrypt new writes with the current
 *   version, re-seal old rows lazily (`resealIfStale`), retire a KEK when no rows use it.
 * - Errors carry fixed messages only: never plaintext, ciphertext, keys or AAD values.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type SecretErrorCode = 'bad_kek' | 'unknown_key_version' | 'bad_format' | 'decrypt_failed' | 'bad_context';

const MESSAGES: Record<SecretErrorCode, string> = {
  bad_kek: 'credential key is not 32 bytes of base64',
  unknown_key_version: 'no credential key for this key version',
  bad_format: 'sealed credential is malformed',
  decrypt_failed: 'credential could not be decrypted (wrong key, tenant, field or tampered data)',
  bad_context: 'credential context fields must be non-empty and must not contain "|"',
};

export class SecretError extends Error {
  readonly code: SecretErrorCode;
  constructor(code: SecretErrorCode) {
    super(MESSAGES[code]);
    this.name = 'SecretError';
    this.code = code;
  }
}

export interface Keyring {
  /** Version used for new seals. */
  readonly current: number;
  readonly versions: readonly number[];
  key(version: number): CryptoKey;
}

function b64decode(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64encode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

// Imported CryptoKeys are cached per isolate: importKey is the expensive part, not AES-GCM.
const keyCache = new Map<string, Promise<CryptoKey>>();

async function importKek(b64: string): Promise<CryptoKey> {
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = b64decode(b64);
  } catch {
    throw new SecretError('bad_kek');
  }
  if (raw.byteLength !== 32) throw new SecretError('bad_kek');
  const cacheKey = b64encode(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)));
  let p = keyCache.get(cacheKey);
  if (!p) {
    p = crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    keyCache.set(cacheKey, p);
    p.catch(() => keyCache.delete(cacheKey));
  }
  return p;
}

/**
 * Builds a keyring from `{ 1: '<base64>', 2: '<base64>' }`. `current` defaults to the highest version.
 */
export async function createKeyring(keys: Record<number, string>, current?: number): Promise<Keyring> {
  const versions = Object.keys(keys)
    .map(Number)
    .filter((v) => Number.isInteger(v) && v > 0)
    .sort((a, b) => a - b);
  if (versions.length === 0) throw new SecretError('bad_kek');
  const map = new Map<number, CryptoKey>();
  for (const v of versions) map.set(v, await importKek(keys[v]!));
  const cur = current ?? versions[versions.length - 1]!;
  if (!map.has(cur)) throw new SecretError('unknown_key_version');
  return {
    current: cur,
    versions,
    key(version: number) {
      const k = map.get(version);
      if (!k) throw new SecretError('unknown_key_version');
      return k;
    },
  };
}

/** Reads `CRED_KEK_V1`, `CRED_KEK_V2`, … from a Worker env (any object of strings). */
export async function keyringFromEnv(env: Record<string, unknown>, prefix = 'CRED_KEK_V'): Promise<Keyring> {
  const keys: Record<number, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(prefix) || typeof value !== 'string') continue;
    const v = Number(name.slice(prefix.length));
    if (Number.isInteger(v) && v > 0) keys[v] = value;
  }
  return createKeyring(keys);
}

/** 32 random bytes, base64: run once per KEK version and store with `wrangler secret put`. */
export function generateKek(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return b64encode(b);
}

export interface CredentialContext {
  tenantId: string;
  credentialId: string;
  /** e.g. `secretAccessKey`, `accessKeyId`, `sasToken`. */
  field: string;
}

export interface SealedCredential {
  /** Format version of this envelope. */
  v: 1;
  keyVersion: number;
  /** Base64 12-byte IV. */
  iv: string;
  /** Base64 ciphertext with the 16-byte GCM tag appended. */
  ct: string;
}

function aad(ctx: CredentialContext, keyVersion: number): Uint8Array<ArrayBuffer> {
  const parts = [ctx.tenantId, ctx.credentialId, ctx.field];
  if (parts.some((p) => typeof p !== 'string' || p.length === 0 || p.includes('|'))) {
    throw new SecretError('bad_context');
  }
  return encoder.encode(`${parts.join('|')}|${keyVersion}`) as Uint8Array<ArrayBuffer>;
}

export async function sealCredential(keyring: Keyring, plaintext: string, ctx: CredentialContext): Promise<SealedCredential> {
  const keyVersion = keyring.current;
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(ctx, keyVersion), tagLength: 128 },
    keyring.key(keyVersion),
    encoder.encode(plaintext) as Uint8Array<ArrayBuffer>,
  );
  return { v: 1, keyVersion, iv: b64encode(iv), ct: b64encode(new Uint8Array(ct)) };
}

export async function openCredential(keyring: Keyring, sealed: SealedCredential, ctx: CredentialContext): Promise<string> {
  if (!sealed || sealed.v !== 1 || !Number.isInteger(sealed.keyVersion)) throw new SecretError('bad_format');
  const key = keyring.key(sealed.keyVersion);
  let iv: Uint8Array<ArrayBuffer>;
  let ct: Uint8Array<ArrayBuffer>;
  try {
    iv = b64decode(sealed.iv);
    ct = b64decode(sealed.ct);
  } catch {
    throw new SecretError('bad_format');
  }
  if (iv.byteLength !== 12 || ct.byteLength < 16) throw new SecretError('bad_format');
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad(ctx, sealed.keyVersion), tagLength: 128 },
      key,
      ct,
    );
    return decoder.decode(pt);
  } catch (e) {
    if (e instanceof SecretError) throw e;
    throw new SecretError('decrypt_failed');
  }
}

/** Compact one-column form: `v1.<keyVersion>.<iv>.<ct>`. */
export function serializeSealed(s: SealedCredential): string {
  return `v1.${s.keyVersion}.${s.iv}.${s.ct}`;
}

export function parseSealed(text: string): SealedCredential {
  const m = /^v1\.(\d+)\.([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+)$/.exec(text ?? '');
  if (!m) throw new SecretError('bad_format');
  return { v: 1, keyVersion: Number(m[1]), iv: m[2]!, ct: m[3]! };
}

export function needsReseal(keyring: Keyring, sealed: SealedCredential): boolean {
  return sealed.keyVersion !== keyring.current;
}

/** Re-seals under the current KEK when the row uses an older one; returns null when already current. */
export async function resealIfStale(
  keyring: Keyring,
  sealed: SealedCredential,
  ctx: CredentialContext,
): Promise<SealedCredential | null> {
  if (!needsReseal(keyring, sealed)) return null;
  return sealCredential(keyring, await openCredential(keyring, sealed, ctx), ctx);
}

// ------------------------------------------------------------------------------ display / logs

/** `AKIAIOSFODNN7EXAMPLE` -> `••••••••MPLE`. Short values are fully masked. */
export function maskSecret(value: string | null | undefined, visible = 4): string {
  if (!value) return '';
  const v = String(value);
  if (v.length < 12) return '••••••••';
  return `••••••••${v.slice(-visible)}`;
}

const SENSITIVE_PARAMS = /^(x-amz-signature|x-amz-credential|x-amz-security-token|sig|signature|awsaccesskeyid|token|access_token|x-goog-signature|x-goog-credential)$/i;

/** Strips signature and credential query params from a URL before it is logged. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) {
      if (SENSITIVE_PARAMS.test(k)) u.searchParams.set(k, 'REDACTED');
    }
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return '[unparseable url]';
  }
}

/**
 * Removes credential material from free text (error messages, log lines): Authorization headers,
 * signature/credential query params, AWS-style key ids, SharedKey signatures, and any explicit
 * secrets passed in.
 */
export function scrubText(text: string, secrets: (string | undefined | null)[] = []): string {
  let out = String(text);
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[REDACTED]');
  }
  return out
    .replace(/(authorization\s*[:=]\s*)("?)[^"\n\r]+/gi, '$1$2[REDACTED]')
    .replace(/(AWS4-HMAC-SHA256\s+Credential=)[^\s,]+/g, '$1[REDACTED]')
    .replace(/(Signature=)[0-9a-f]{16,}/gi, '$1[REDACTED]')
    .replace(/(SharedKey\s+[^:\s]+:)[A-Za-z0-9+/=]+/g, '$1[REDACTED]')
    .replace(/([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|sig)=)[^&\s"']+/gi, '$1REDACTED')
    .replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '[REDACTED_KEY_ID]');
}
