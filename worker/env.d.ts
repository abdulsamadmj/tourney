/**
 * Secrets are not in wrangler.jsonc, so `wrangler types` (npm run cf:types) does not generate
 * them. Declared here, optional: code must handle them being unset.
 */
interface Env {
  /** Turnstile server key (`wrangler secret put TURNSTILE_SECRET`). Unset: sign-up only on localhost. */
  TURNSTILE_SECRET?: string;
}
