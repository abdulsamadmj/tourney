/**
 * Link preview images end to end (docs/design/LINK_PREVIEWS.md WP2) on the Cloudflare build: an
 * organiser opening the admin pages makes the tournament's images in the background (rendered in the
 * browser, uploaded with PUT /api/tournaments/:id/og/:kind), the Worker serves them at
 * /og/t/<slug>/<kind>.png (1200x630, <= 300 KB), Settings shows them, the manual refresh redraws,
 * a theme change redraws, and a signed-out visitor never uploads anything.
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

type Entry = { hash: string; inputs: string; at: string; type: 'png' | 'jpeg' };
type Bundle = { tournament: { id: string; is_public: boolean }; settings: { extra_settings: { og?: Record<string, Entry>; theme?: string } } };

let browser: Browser;
const contexts: Context[] = [];
async function newPage(tag: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  contexts.push(context);
  return errors.watch(await context.newPage(), tag);
}

const ogOf = async (page: Page) => (await pageFetch<Bundle>(page, 'GET', `/api/tournament?slug=${SLUG}`)).body.settings.extra_settings.og ?? {};

/** Image bytes, type and IHDR / SOF size of a served preview. */
async function served(page: Page, path: string): Promise<{ status: number; type: string; source: string; bytes: number; w: number; h: number; cache: string }> {
  return page.evaluate(async (p: string) => {
    const res = await fetch(p, { credentials: 'omit' });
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
    return {
      status: res.status,
      type: res.headers.get('content-type') ?? '',
      source: res.headers.get('x-og-source') ?? '',
      bytes: b.length,
      w,
      h,
      cache: res.headers.get('cache-control') ?? '',
    };
  }, path);
}

let admin: Page;

before(async () => {
  browser = await launch();
});
after(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  assert.deepEqual(errors.errors, [], 'no page errors');
});

describe('link preview images', () => {
  it('a signed-out visitor never uploads', async () => {
    const page = await newPage('anon');
    const puts: string[] = [];
    page.on('request', (r: { method(): string; url(): string }) => {
      if (r.method() === 'PUT' && r.url().includes('/og/')) puts.push(r.url());
    });
    await page.goto(`${WEB}/t/${SLUG}`);
    const stored = await ogOf(page);
    await page.waitForTimeout(6000);
    assert.deepEqual(puts, []);
    assert.deepEqual(await ogOf(page), stored, 'the visit stored nothing');
    // The fallback image while nothing is stored. Specs that run earlier may already have made the
    // images: auth-platform signs the seed tournament's admin in, and their dashboard draws them.
    const r = await served(page, `/og/t/${SLUG}/tournament.png?v=0`);
    assert.equal(r.status, 200);
    assert.match(r.source, stored.tournament ? /^stored$/ : /^(fallback|builtin)$/);
  });

  it("an organiser's admin visit makes the images in the background", async () => {
    admin = await newPage('admin');
    assert.equal(await signIn(admin, WEB, ctx.google, ctx.prod.admin.google), '/dashboard');
    const bundle = (await pageFetch<Bundle>(admin, 'GET', `/api/tournament?slug=${SLUG}`)).body;
    assert.equal(bundle.tournament.is_public, true, 'the seeded tournament is public');
    await admin.goto(`${WEB}/t/${SLUG}/admin/settings`);
    await admin.getByTestId('settings-og').waitFor();
    const og = await waitFor('tournament and auction images stored', async () => {
      const o = await ogOf(admin);
      return o.tournament && o.auction ? o : null;
    }, 90_000, 1000);
    for (const kind of ['tournament', 'auction'] as const) {
      const r = await served(admin, `/og/t/${SLUG}/${kind}.png?v=${og[kind].hash}`);
      assert.equal(r.status, 200);
      assert.equal(r.source, 'stored');
      assert.equal(r.type, og[kind].type === 'png' ? 'image/png' : 'image/jpeg');
      assert.equal(`${r.w}x${r.h}`, '1200x630');
      assert.ok(r.bytes <= 300 * 1024, `${kind} is ${r.bytes} bytes`);
      assert.equal(r.cache, 'public, max-age=31536000, immutable');
    }
    // Settings shows them as up to date
    await waitFor('thumbnails up to date', async () => (await admin.getByTestId('settings-og').innerText()).match(/Up to date/g)?.length === 2, 30_000, 500);
  });

  it('the manual refresh redraws; a theme change redraws on its own', async () => {
    const before = await ogOf(admin);
    await admin.getByTestId('og-refresh').click();
    await waitFor('refreshed', async () => {
      const o = await ogOf(admin);
      return o.tournament && o.tournament.at > before.tournament.at ? o : null;
    }, 90_000, 1000);
    const was = await ogOf(admin);
    const theme = (await pageFetch<Bundle>(admin, 'GET', `/api/tournament?slug=${SLUG}`)).body.settings.extra_settings.theme;
    const next = theme === 'solari' ? 'tinker' : 'solari';
    await admin.getByTestId('settings-theme').getByRole('option', { name: new RegExp(next === 'solari' ? 'Solari' : 'Tinker', 'i') }).first().click();
    const after = await waitFor('redrawn in the new theme', async () => {
      const o = await ogOf(admin);
      return o.tournament && o.tournament.inputs !== was.tournament.inputs && o.auction?.inputs !== was.auction.inputs ? o : null;
      // the manual refresh just drew them: the minute rule holds the redraw back until it is up
    }, 150_000, 1000);
    assert.notEqual(after.tournament.hash, was.tournament.hash);
    // put the theme back for the specs that follow
    const back = await pageFetch(admin, 'PATCH', `/api/tournaments/${(await pageFetch<Bundle>(admin, 'GET', `/api/tournament?slug=${SLUG}`)).body.tournament.id}/settings`, { theme: theme ?? null });
    assert.equal(back.status, 200);
  });
});
