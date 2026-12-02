/**
 * Secrets are not in wrangler.jsonc vars, so `wrangler types` (npm run cf:types) does not generate
 * them, except those listed in `secrets.required` (BETTER_AUTH_SECRET, typed as string by
 * worker-configuration.d.ts; treat an empty value as unset). Declared here, optional: code must
 * handle them being unset.
 */
interface Env {
  /** Turnstile server key (`wrangler secret put TURNSTILE_SECRET`). Unset: sign-up only on localhost. */
  TURNSTILE_SECRET?: string;
  /** Google OAuth client (docs/design/AUTH_PLATFORM_PLAN.md section 5). Both unset: Google sign-in is off. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /**
   * Tests only: base URL of the fake Google server (worker/__tests__/http/fakeGoogle.ts). Honoured
   * only when the request host is localhost. Never set in wrangler.jsonc.
   */
  GOOGLE_OAUTH_MOCK?: string;
  /**
   * Key-encryption keys for tenant storage credentials (bring-your-own storage, worker/storage):
   * 32 random bytes, base64 (`wrangler secret put CRED_KEK_V1`). Add CRED_KEK_V2 to rotate: new
   * seals use the highest version, old rows still open. Unset: connecting a bucket answers 503
   * (localhost uses a fixed development key).
   */
  CRED_KEK_V1?: string;
  CRED_KEK_V2?: string;
  /**
   * Tests only: 'on' maps `<label>.loop<port>.storage-fake.dev` storage endpoints to a fake S3
   * server on 127.0.0.1 (worker/storage/loopback.ts). Honoured only when the request host is
   * localhost. Never set in wrangler.jsonc.
   */
  STORAGE_TEST_LOOPBACK?: string;
  /**
   * Tests only: a fake DNS-over-HTTPS resolver for the storage endpoint check (worker/storage/dns.ts).
   * Honoured only while STORAGE_TEST_LOOPBACK is in force. Never set in wrangler.jsonc.
   */
  STORAGE_TEST_DOH_URL?: string;
}
