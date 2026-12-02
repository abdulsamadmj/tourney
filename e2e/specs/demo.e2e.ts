/**
 * Public demo build (npm run build:demo, served by `vite preview`), section 8.3 part 3: `/` lands on
 * the demo tournament, the autopilot runs on /t/<seed>/auction, /dashboard lists it, a second
 * tournament can be created offline without disturbing the autopilot, the co-admin role button
 * works, and reset restores the seed.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Browser, type Context, ErrorLog, type Page, launch, pathOf, waitFor } from '../lib/browser.ts';
import { e2eContext } from '../lib/env.ts';
import { createWithWizard } from '../lib/flows.ts';

const ctx = e2eContext();
const DEMO = ctx.demo;
const SEED = 'super-7s-champions-cup-2026';
const errors = new ErrorLog();

let browser: Browser;
let context: Context;
let stage: Page;
let page: Page;

/** Bids of the seeded tournament in the demo store (localStorage, shared by the context's tabs). */
async function seedBids(p: Page): Promise<number> {
  return p.evaluate((seedSlug: string) => {
    const raw = localStorage.getItem('tinker_tournament_store');
    if (!raw) return 0;
    let n = 0;
    const walk = (v: unknown, inSeed: boolean): void => {
      if (Array.isArray(v)) return v.forEach(x => walk(x, inSeed));
      if (!v || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      const seed = inSeed || (o.tournament as { slug?: string } | undefined)?.slug === seedSlug;
      for (const [k, x] of Object.entries(o)) {
        if (k === 'bids' && Array.isArray(x) && seed) n += x.length;
        else walk(x, seed);
      }
    };
    walk(JSON.parse(raw), false);
    return n;
  }, SEED);
}

before(async () => {
  browser = await launch();
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // The narrator's neural voice would download a large model: browser voice only here.
  await context.addInitScript(() => {
    if (!localStorage.getItem('tinker_announcer')) localStorage.setItem('tinker_announcer', JSON.stringify({ neural: false }));
  });
});
after(async () => {
  await context?.close();
  await browser?.close();
});

describe('public demo build', () => {
  it('/ lands on the demo tournament', async () => {
    page = errors.watch(await context.newPage(), 'demo');
    await page.goto(`${DEMO}/`);
    await waitFor('redirect to the seed tournament', () => pathOf(page) === `/t/${SEED}`);
  });

  it('the autopilot runs on /t/<seed>/auction', async () => {
    stage = errors.watch(await context.newPage(), 'stage');
    await stage.goto(`${DEMO}/t/${SEED}/auction`);
    await stage.locator('[data-screen="live-auction"]').waitFor();
    await stage.locator('[data-demo-badge]').waitFor();
    const start = await seedBids(stage);
    await waitFor('autopilot places bids', async () => (await seedBids(stage)) >= start + 2, 90_000, 500);
  });

  it('/dashboard lists the demo tournament; a second one is created offline without stopping the autopilot', async () => {
    // The demo signs in as its admin by default, and /login then moves on: show the role panel as a spectator.
    await page.goto(`${DEMO}/login?as=spectator`);
    await page.getByTestId('demo-role-admin').click();
    await waitFor('left the login page', () => pathOf(page) !== '/login');
    await page.goto(`${DEMO}/dashboard`);
    await page.getByTestId('dashboard-page').waitFor();
    assert.deepEqual(await page.getByTestId('tournament-card').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-slug'))), [SEED]);

    const slug = `offline-cup-${crypto.randomUUID().slice(0, 6)}`;
    await createWithWizard(page, DEMO, { name: 'Offline Cup', slug });
    await page.goto(`${DEMO}/dashboard`);
    await page.getByTestId('dashboard-page').waitFor();
    const slugs: string[] = await page.getByTestId('tournament-card').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-slug')!));
    assert.deepEqual([...slugs].sort(), [SEED, slug].sort());

    const before = await seedBids(stage);
    await waitFor('autopilot still bidding on the seed', async () => (await seedBids(stage)) > before, 90_000, 500);
    // The stage of the seed still shows the seed, not the new tournament.
    assert.ok(!(await stage.locator('[data-screen="live-auction"]').innerText()).includes('Offline Cup'));
    await stage.screenshot({ path: `${ctx.out}/demo-stage.png` });

    // Reset from the created tournament's overview: the seed comes back, the created one goes.
    await page.goto(`${DEMO}/t/${slug}/admin`);
    page.once('dialog', (d: { message(): string; accept(): Promise<void> }) => {
      assert.match(d.message(), /removed/);
      void d.accept();
    });
    await page.getByRole('button', { name: /Reset Demo/i }).click();
    await waitFor('back on the seed admin', () => pathOf(page) === `/t/${SEED}/admin`);
    await page.goto(`${DEMO}/dashboard`);
    await page.getByTestId('dashboard-page').waitFor();
    assert.deepEqual(await page.getByTestId('tournament-card').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-slug'))), [SEED]);
  });

  it('the co-admin demo role signs in as a co-admin', async () => {
    await page.goto(`${DEMO}/login?as=spectator`);
    await page.getByTestId('demo-role-coadmin').click();
    await waitFor('left the login page', () => pathOf(page) !== '/login');
    assert.equal(await page.evaluate(() => localStorage.getItem('tinker_demo_role')), 'coadmin');
    await page.goto(`${DEMO}/dashboard`);
    await page.getByTestId('dashboard-page').waitFor();
    assert.match(await page.getByTestId('tournament-card').first().innerText(), /co-admin/i);
  });

  it('no unexpected page errors', () => {
    assert.deepEqual(errors.errors, []);
  });
});
