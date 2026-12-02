/**
 * Cloudflare Turnstile (bot check on sign-up). Free and unlimited; verifying a token is one
 * `fetch` to siteverify and costs no CPU to speak of.
 *
 * Policy (docs/design/MULTI_TENANT.md section 3.3):
 *   TURNSTILE_SECRET set          -> every sign-up needs a valid token;
 *   unset, request to localhost   -> skipped (wrangler dev, API tests);
 *   unset anywhere else           -> sign-up is unavailable (fails closed with 503).
 */
import type { Ctx } from '../context';
import { isLocalRequest } from '../limits';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Turnstile tokens are at most 2048 characters. */
export const MAX_TURNSTILE_TOKEN = 2048;
const VERIFY_TIMEOUT_MS = 5000;

export type TurnstileMode = 'required' | 'skip' | 'unavailable';

/** What sign-up must do about Turnstile for this request. */
export function turnstileMode(c: Pick<Ctx, 'env' | 'url'>): TurnstileMode {
  if (c.env.TURNSTILE_SECRET?.trim()) return 'required';
  return isLocalRequest(c) ? 'skip' : 'unavailable';
}

/**
 * Checks a widget token with siteverify. False for a missing, oversized or rejected token, when
 * no secret is configured, and on any network or parse error (fails closed).
 * `fetcher` is injectable for tests.
 */
export async function verifyTurnstile(
  env: Pick<Env, 'TURNSTILE_SECRET'>,
  token: string | null | undefined,
  ip: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET?.trim();
  if (!secret || typeof token !== 'string' || !token || token.length > MAX_TURNSTILE_TOKEN) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip && ip !== 'local') form.append('remoteip', ip);
  try {
    const res = await fetcher(TURNSTILE_VERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS) });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch (e) {
    console.error(JSON.stringify({ event: 'turnstile_error', message: String(e) }));
    return false;
  }
}
