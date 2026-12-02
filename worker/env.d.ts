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
}
