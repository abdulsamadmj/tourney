/**
 * Key-encryption keys for tenant storage credentials: CRED_KEK_V1, CRED_KEK_V2, ... (Worker secrets,
 * 32 random bytes in base64; the highest version seals new rows, older ones still open theirs).
 *
 * Without any CRED_KEK_V<n>, bring-your-own storage is unavailable (503 `storage_unavailable` on
 * save), except on localhost (wrangler dev, tests), where a fixed, public development key is used.
 */
import { HttpError } from '../http';
import { isLocalRequest } from '../limits';
import { keyringFromEnv, type Keyring } from './pkg';

/** 32 ASCII bytes. Public on purpose: only ever used for localhost requests. */
const DEV_KEK = btoa('tourney-local-dev-kek-not-secret');

export function kekConfigured(env: Env): boolean {
  return Object.keys(env).some(k => /^CRED_KEK_V\d+$/.test(k) && typeof (env as unknown as Record<string, unknown>)[k] === 'string' && !!(env as unknown as Record<string, string>)[k]);
}

/** Whether connecting a bucket is possible on this request (a KEK, or localhost). */
export function storageAvailable(c: { env: Env; url: URL }): boolean {
  return kekConfigured(c.env) || isLocalRequest(c);
}

const unavailable = () =>
  new HttpError(503, 'Bring-your-own storage is not set up on this server yet.', 'storage_unavailable');

/** The keyring for this request, or 503 when none is configured (never the dev key off localhost). */
export async function storageKeyring(c: { env: Env; url: URL }): Promise<Keyring> {
  if (kekConfigured(c.env)) {
    try {
      return await keyringFromEnv(c.env as unknown as Record<string, unknown>);
    } catch {
      console.error(JSON.stringify({ event: 'storage_kek_invalid' }));
      throw unavailable();
    }
  }
  if (isLocalRequest(c)) return keyringFromEnv({ CRED_KEK_V1: DEV_KEK });
  throw unavailable();
}
