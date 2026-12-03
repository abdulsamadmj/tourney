/**
 * Sign-in flows for the e2e specs: "Continue with Google" through the fake Google (the only
 * organiser sign-in), session checks, and a large test image.
 */
import { deflateSync, crc32 } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import type { SessionPayload } from '../../src/types/tenancy.ts';
import { type Page, pageFetch } from './browser.ts';

/** A Google identity of the fake Google. */
export interface GoogleWho {
  sub: string;
  email: string;
  name?: string;
  email_verified?: boolean;
}

/** GET /api/auth/me in the page (its cookies). */
export async function me(page: Page): Promise<SessionPayload> {
  const r = await pageFetch<SessionPayload>(page, 'GET', '/api/auth/me');
  if (r.status !== 200) throw new Error(`/api/auth/me ${r.status}`);
  return r.body;
}

/**
 * Clicks a Google button (`testId`, on `from` when given) and follows the real redirects (app ->
 * fake /authorize -> /api/auth/callback/google -> app) as `claims`. The identity rides on this
 * page's own /authorize request (the fake's `__claims` parameter, added by a route), so several
 * pages can sign in at the same time. Returns the callback's redirect target (path + query) once
 * the browser is there.
 */
export async function googleContinue(
  page: Page,
  web: string,
  google: string,
  claims: Record<string, unknown>,
  opts: { from?: string; testId?: string } = {},
): Promise<string> {
  const pattern = `${google}/authorize**`;
  const handler = (route: { request(): { url(): string }; continue(o: { url: string }): Promise<void> }) => {
    const url = new URL(route.request().url());
    url.searchParams.set('__claims', Buffer.from(JSON.stringify(claims)).toString('base64url'));
    return route.continue({ url: url.toString() });
  };
  await page.route(pattern, handler);
  try {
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
  } finally {
    await page.unroute(pattern, handler);
  }
}

/** /login, then "Continue with Google" as `who` (an existing account). Resolves once the app has left /login. */
export async function signIn(page: Page, web: string, google: string, who: GoogleWho): Promise<string> {
  const dest = await googleContinue(page, web, google, { email_verified: true, name: who.email.split('@')[0], ...who }, { from: '/login' });
  if (dest.startsWith('/login')) throw new Error(`Google sign-in of ${who.email} refused: ${dest}`);
  return dest;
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
