/**
 * TESTS ONLY: lets `npm run test:api` point a "tenant bucket" at a fake S3 server on 127.0.0.1.
 *
 * Endpoints are validated like real ones (https, a public-looking host), then, only when
 *   - the request itself targets localhost / 127.0.0.1 (never true in production: Cloudflare routes
 *     by the real hostname), and
 *   - STORAGE_TEST_LOOPBACK is 'on' (passed only by worker/__tests__/http/globalSetup.ts and
 *     e2e/run.ts with `--var`; never in wrangler.jsonc or wrangler.demo.jsonc, which
 *     worker/__tests__/storage.test.ts asserts),
 * a host of the form `<label>.loop<port>.storage-fake.dev` is rewritten to
 * `http://127.0.0.1:<port>` (label `s3`) or `http://127.0.0.1:<port>/__<label>` (any other label,
 * e.g. `pub` for the public-read path of the fake). Every other host is left alone.
 */
import { isLocalRequest } from '../limits';

const HOST = /^([a-z0-9-]{1,20})\.loop(\d{4,5})\.storage-fake\.dev$/;

export function loopbackEnabled(c: { env: Env; url: URL }): boolean {
  if (!isLocalRequest(c)) return false;
  return (c.env.STORAGE_TEST_LOOPBACK ?? '').trim().toLowerCase() === 'on';
}

/** A `<label>.loop<port>.storage-fake.dev` host (only meaningful while loopbackEnabled). */
export function isLoopbackHost(host: string): boolean {
  return HOST.test(host.toLowerCase());
}

/** The loopback URL for `url`, or `url` unchanged when its host is not a loopback test host. */
export function rewriteLoopback(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const m = HOST.exec(u.hostname);
  if (!m || u.protocol !== 'https:') return url;
  const port = Number(m[2]);
  if (port < 1024 || port > 65535) return url;
  const base = `http://127.0.0.1:${port}${m[1] === 's3' ? '' : `/__${m[1]}`}`;
  const rest = u.pathname === '/' ? '' : u.pathname;
  return `${base}${rest}${u.search}`;
}
