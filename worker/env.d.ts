/**
 * Secrets are not in wrangler.jsonc vars, so `wrangler types` (npm run cf:types) does not generate
 * them, except those listed in `secrets.required` (BETTER_AUTH_SECRET, typed as string by
 * worker-configuration.d.ts; treat an empty value as unset). Declared here, optional: code must
 * handle them being unset.
 */
interface Env {
  /**
   * Google OAuth client (docs/cloudflare/GOOGLE_OAUTH.md). Google is the only organiser sign-in:
   * both unset means no organiser can sign in (captains still can, with invite links).
   */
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
   * Funding (worker/routes/funding.ts, docs/cloudflare/FUNDING.md). WhatsApp Cloud API: a System User
   * access token with whatsapp_business_messaging, the Meta app secret (checks X-Hub-Signature-256)
   * and the verify token typed into the webhook setup. Unset: /api/webhooks/whatsapp answers 503.
   */
  WA_ACCESS_TOKEN?: string;
  WA_APP_SECRET?: string;
  WA_VERIFY_TOKEN?: string;
  /**
   * Telegram bot that sends organisers the claims: the BotFather token, the secret_token given to
   * setWebhook (checked on every update) and the bot's username for the t.me link. Unset: no
   * notifications, /api/webhooks/telegram answers 503.
   */
  TG_BOT_TOKEN?: string;
  TG_WEBHOOK_SECRET?: string;
  TG_BOT_USERNAME?: string;
  /**
   * Shared secret of the read-only linked-device listener (tools/wa-listener) that posts WhatsApp
   * messages to /api/webhooks/bridge instead of the Cloud API. Unset: the bridge answers 503.
   */
  WA_BRIDGE_TOKEN?: string;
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
  /**
   * Tests only: origin that stands in for https://www.myinstants.com in the soundboard's search and
   * import fetches (worker/routes/soundboard.ts; a fake in worker/__tests__/http/fakeMyinstants.ts).
   * Honoured only when the request host is localhost. Never set in wrangler.jsonc.
   */
  MYINSTANTS_BASE?: string;
  /**
   * Tests only: base URL of a fake Browser Run (worker/__tests__/http/fakeRenderer.ts) that the link
   * preview renderer (worker/og/renderer.ts) POSTs the card HTML to instead of opening a browser.
   * Honoured only when it is an http://127.0.0.1 or http://localhost URL. Never set in wrangler.jsonc.
   */
  OG_RENDER_MOCK?: string;
}
