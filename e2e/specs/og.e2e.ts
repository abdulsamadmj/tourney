/**
 * Link preview images end to end (docs/design/LINK_PREVIEWS.md, "Server rendering") on the Cloudflare
 * build. The images are drawn on the server: wrangler dev's local Browser Run (a local Chrome that
 * miniflare starts for the BROWSER binding) screenshots the card page, so this is a real render.
 *   - a crawler-like fetch of a public tournament's og:image gets it drawn and stored (1200x630,
 *     <= 300 KB, immutable for the page's `?v=`); nobody's browser uploads anything;
 *   - Settings > Link previews shows the served images and the manual refresh redraws on the server;
 *   - a theme change moves the page's `?v=` and the new image is drawn (pre-warm or on request).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Browser, type Context, ErrorLog, type Page, launch, pageFetch, waitFor } from '../lib/browser.ts';
import { signIn } from '../lib/auth.ts';
import { e2eContext } from '../lib/env.ts';

const ctx = e2eContext();
const WEB = ctx.web;
const SLUG = ctx.prod.slug;
const errors = new ErrorLog();

type Bundle = { tournament: { id: string; is_public: boolean }; settings: { extra_settings: { theme?: string } } };
type Status = { visible: boolean; kinds: { kind: string; hash: string; upToDate: boolean; type: string | null; path: string }[] };

let browser: Browser;
const contexts: Context[] = [];
async function newPage(tag: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  contexts.push(context);
  return errors.watch(await context.newPage(), tag);
}

/** The page's og:image `?v=` as a crawler sees it (no JavaScript). */
async function pageImage(path: string): Promise<{ url: string; v: string }> {
  const html = await (await fetch(`${WEB}${path}`)).text();
  const url = (/<meta property="og:image" content="([^"]*)"/.exec(html)?.[1] ?? '').replace(/&amp;/g, '&');
  return { url, v: new URL(url).searchParams.get('v') ?? '' };
}

/** A served preview: source, type, cache and the PNG IHDR / JPEG SOF size. */
async function served(url: string): Promise<{ status: number; type: string; source: string; bytes: Uint8Array; w: number; h: number; cache: string }> {
  const res = await fetch(url);
  const b = new Uint8Array(await res.arrayBuffer());
  let w = 0;
  let h = 0;
  if (b[0] === 0x89 && b[1] === 0x50) {
    const v = new DataView(b.buffer);
    w = v.getUint32(16);
    h = v.getUint32(20);
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      const m = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        h = (b[i + 5] << 8) | b[i + 6];
        w = (b[i + 7] << 8) | b[i + 8];
        break;
      }
      i += 2 + len;
    }
  }
  return { status: res.status, type: res.headers.get('content-type') ?? '', source: res.headers.get('x-og-source') ?? '', bytes: b, w, h, cache: res.headers.get('cache-control') ?? '' };
}

/** Fetches the image until the server has drawn it (the first local Chrome start can take a while). */
async function drawn(url: string, ms = 120_000) {
  let n = 0;
  return waitFor(
    `drawn: ${url}`,
    async () => {
      // a new query each time, so no edge copy of an earlier fallback answers
      const r = await served(`${url}&try=${n++}`);
      return r.source === 'rendered' || r.source === 'stored' ? r : null;
    },
    ms,
    2000,
  );
}

let admin: Page;
let tournamentId = '';

before(async () => {
  browser = await launch();
});
after(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  assert.deepEqual(errors.errors, [], 'no page errors');
});

describe('link preview images (drawn on the server)', () => {
  it('a public page: its og:image is drawn on request, stored and served immutable; no browser uploads', async () => {
    const page = await newPage('anon');
    const puts: string[] = [];
    page.on('request', (r: { method(): string; url(): string }) => {
      if (r.method() === 'PUT' && r.url().includes('/og/')) puts.push(r.url());
    });
    await page.goto(`${WEB}/t/${SLUG}`);
    const { url, v } = await pageImage(`/t/${SLUG}`);
    assert.match(v, /^[0-9a-f]{16}$/);
    assert.equal(url, `${WEB}/og/t/${SLUG}/tournament.png?v=${v}`);
    const r = await drawn(url);
    assert.equal(r.status, 200);
    assert.equal(`${r.w}x${r.h}`, '1200x630');
    assert.ok(r.bytes.length <= 300 * 1024, `${r.bytes.length} bytes`);
    assert.match(r.type, /^image\/(png|jpeg)$/);
    assert.equal(r.cache, 'public, max-age=31536000, immutable');
    // stored: served again without drawing (another cache key: a 12-character prefix of the hash)
    const again = await served(`${WEB}/og/t/${SLUG}/tournament.png?v=${v.slice(0, 12)}`);
    assert.equal(again.source, 'stored');
    assert.equal(again.cache, 'public, max-age=31536000, immutable');
    assert.deepEqual(Buffer.from(again.bytes), Buffer.from(r.bytes));
    await page.waitForTimeout(1500);
    assert.deepEqual(puts, []);
  });

  it('Settings shows the served images; the manual refresh redraws on the server', async () => {
    admin = await newPage('admin');
    assert.equal(await signIn(admin, WEB, ctx.google, ctx.prod.admin.google), '/dashboard');
    const bundle = (await pageFetch<Bundle>(admin, 'GET', `/api/tournament?slug=${SLUG}`)).body;
    assert.equal(bundle.tournament.is_public, true, 'the seeded tournament is public');
    tournamentId = bundle.tournament.id;
    const puts: string[] = [];
    admin.on('request', (r: { method(): string; url(): string }) => {
      if (r.method() === 'PUT' && r.url().includes('/og/')) puts.push(r.url());
    });
    await admin.goto(`${WEB}/t/${SLUG}/admin/settings`);
    const panel = admin.getByTestId('settings-og');
    await panel.waitFor();
    await waitFor('thumbnails of the served images', async () => (await panel.locator('img[src*="/og/t/"]').count()) === 4, 30_000, 500);
    await waitFor('tournament image up to date', async () => /Up to date/.test(await panel.innerText()), 60_000, 1000);

    const refresh = admin.waitForResponse((r: { url(): string; request(): { method(): string } }) => r.url().includes('/og/refresh') && r.request().method() === 'POST', { timeout: 90_000 });
    await admin.getByTestId('og-refresh').click();
    const res = await refresh;
    assert.equal(res.status(), 200);
    const body = (await res.json()) as Status & { results: { kind: string; ok: boolean }[] | null };
    assert.ok(body.kinds.find(k => k.kind === 'tournament')?.upToDate, 'tournament image up to date after the refresh');
    await waitFor('refresh message', async () => /Link previews updated|Still drawing/.test(await panel.innerText()), 30_000, 500);
    assert.deepEqual(puts, []);
  });

  it('a theme change moves the page `?v=` and the new image is drawn', async () => {
    const before = await pageImage(`/t/${SLUG}`);
    const beforeImg = await drawn(before.url);
    const theme = (await pageFetch<Bundle>(admin, 'GET', `/api/tournament?slug=${SLUG}`)).body.settings.extra_settings.theme;
    const next = theme === 'solari' ? 'tinker' : 'solari';
    const patched = await pageFetch(admin, 'PATCH', `/api/tournaments/${tournamentId}/settings`, { theme: next });
    assert.equal(patched.status, 200);
    const moved = await waitFor('a new ?v=', async () => {
      const p = await pageImage(`/t/${SLUG}`);
      return p.v !== before.v ? p : null;
    }, 90_000, 1000);
    const img = await drawn(moved.url);
    assert.equal(`${img.w}x${img.h}`, '1200x630');
    assert.notDeepEqual(Buffer.from(img.bytes), Buffer.from(beforeImg.bytes));
    const st = (await pageFetch<Status>(admin, 'GET', `/api/tournaments/${tournamentId}/og`)).body;
    assert.ok(st.kinds.find(k => k.kind === 'tournament' && k.hash === moved.v && k.upToDate));
    // put the theme back for the specs that follow
    const back = await pageFetch(admin, 'PATCH', `/api/tournaments/${tournamentId}/settings`, { theme: theme ?? null });
    assert.equal(back.status, 200);
  });
});
