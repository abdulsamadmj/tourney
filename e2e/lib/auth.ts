/**
 * Phase 2 flows for the e2e specs (docs/design/AUTH_PLATFORM_PLAN.md 8.4): password sign-in,
 * "Continue with Google" through the fake Google, session checks, and a large test image.
 */
import { deflateSync, crc32 } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import type { SessionPayload } from '../../src/types/tenancy.ts';
import { type Page, pageFetch } from './browser.ts';
import { setGoogleIdentity } from './fakes.ts';

/** /login with email and password; resolves once the app has navigated away from /login. */
export async function signIn(page: Page, web: string, email: string, password: string): Promise<void> {
  await page.goto(`${web}/login`);
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await page.waitForURL((u: URL) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
}

/** GET /api/auth/me in the page (its cookies). */
export async function me(page: Page): Promise<SessionPayload> {
  const r = await pageFetch<SessionPayload>(page, 'GET', '/api/auth/me');
  if (r.status !== 200) throw new Error(`/api/auth/me ${r.status}`);
  return r.body;
}

/**
 * Sets the fake Google's next identity, clicks a Google button (`testId`, on `from` when given) and
 * follows the real redirects (app -> fake /authorize -> /api/auth/callback/google -> app). Returns
 * the callback's redirect target (path + query) once the browser is there.
 */
export async function googleContinue(
  page: Page,
  web: string,
  google: string,
  claims: Record<string, unknown>,
  opts: { from?: string; testId?: string } = {},
): Promise<string> {
  await setGoogleIdentity(google, claims);
  if (opts.from) await page.goto(`${web}${opts.from}`);
  const button = page.getByTestId(opts.testId ?? 'google-button');
  await button.waitFor({ timeout: 15_000 });
  const [callback] = await Promise.all([
    page.waitForResponse((r: { url(): string }) => r.url().includes('/api/auth/callback/google'), { timeout: 20_000 }),
    button.click(),
  ]);
  const location = String(callback.headers().location ?? '');
  if (!location) throw new Error(`callback answered ${callback.status()} without a redirect`);
  const target = new URL(location, web);
  await page.waitForURL((u: URL) => u.origin === target.origin && u.pathname === target.pathname, { timeout: 20_000 });
  return target.pathname + target.search;
}

/**
 * A PNG of random pixels: incompressible, so `side` 820 gives about 2 MB. Decodable by the browser
 * (the players page re-encodes uploads on a canvas before sending them).
 */
export function noisePng(side = 820): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rows: Buffer[] = [];
  for (let y = 0; y < side; y++) rows.push(Buffer.concat([Buffer.from([0]), randomBytes(side * 3)]));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
