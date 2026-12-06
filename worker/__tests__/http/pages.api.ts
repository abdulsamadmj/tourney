/**
 * Server-rendered page metadata (worker/pages.ts, docs/design/LINK_PREVIEWS.md WP1): the page
 * routes in run_worker_first reach the Worker, which serves index.html (the stand-in shell from
 * globalSetup when there is no build) with the page's title, description, og / twitter tags,
 * canonical, robots and JSON-LD; plus robots.txt and sitemap.xml.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, createTournament, signUp } from './harness';
import { lit, sql } from './localD1';

const EVIL = `Evil "Cup" <script>alert('x')</script> & co`;
let pub: { id: string; slug: string };
let priv: { id: string; slug: string };

async function page(path: string, init: RequestInit = {}) {
  const res = await fetch(BASE + path, { redirect: 'manual', ...init });
  return { res, html: await res.text() };
}

/** <meta name|property="k" content="v"> -> { k: v } (content still HTML-escaped). */
function tags(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

const title = (html: string) => /<title>(.*?)<\/title>/s.exec(html)?.[1];
const canonical = (html: string) => /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1];
const jsonLd = (html: string) => {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
  return m ? (JSON.parse(m[1]) as Record<string, unknown>) : null;
};

beforeAll(async () => {
  const owner = await signUp('seo');
  const tag = crypto.randomUUID().slice(0, 6);
  const a = await createTournament(owner, { name: EVIL, slug: `seo-pub-${tag}`, venue_name: 'Tinker Arena', tournament_date: '2026-12-12', is_public: true });
  const b = await createTournament(owner, { name: 'Hidden Secret Cup', slug: `seo-priv-${tag}`, venue_name: 'Secret Ground', is_public: false });
  pub = { id: a.tournament.id, slug: a.tournament.slug };
  priv = { id: b.tournament.id, slug: b.tournament.slug };
  // A theme, and old in-browser image entries (written before the first page read: the meta row is
  // edge-cached for 60 s). The `?v=` no longer comes from them: the server hashes what the card shows.
  const extra = JSON.stringify({
    theme: 'solari',
    og: { tournament: { hash: 'h1a2b3' }, wrapped: { hash: 'w9', inputs: '0123abcd', type: 'jpeg', summary: 'Top signing: Rahul to Blue FC for 420' } },
  });
  sql(`UPDATE tournament_settings SET extra_settings = ${lit(extra)} WHERE tournament_id IN (${lit(pub.id)}, ${lit(priv.id)});`);
});

describe('page metadata', () => {
  it('GET / : home tags, absolute image, canonical', async () => {
    const { res, html } = await page('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(title(html)).toBe('Tourney · Football tournaments and live player auctions');
    const t = tags(html);
    expect(t['og:image']).toBe(`${BASE}/og/site/home.png`);
    expect(t).toMatchObject({
      'og:site_name': 'Tourney',
      'og:type': 'website',
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:type': 'image/png',
      'twitter:card': 'summary_large_image',
      robots: 'index, follow, max-image-preview:large',
      'theme-color': '#0e1a14',
    });
    expect(t['og:url']).toBe(`${BASE}/`);
    expect(canonical(html)).toBe(`${BASE}/`);
    // The static description / theme-color of index.html were replaced, not duplicated.
    expect(html.match(/<meta name="description"/g)).toHaveLength(1);
    expect(html.match(/<meta name="theme-color"/g)).toHaveLength(1);
    expect(html).toContain('<div id="root"></div>');
    expect(jsonLd(html)).toBeNull();
  });

  it('GET /t/<public>: tournament tags, escaped name, the image input hash, theme colour, JSON-LD', async () => {
    const { res, html } = await page(`/t/${pub.slug}?ref=share`);
    expect(res.status).toBe(200);
    const escaped = 'Evil &quot;Cup&quot; &lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt; &amp; co';
    expect(html).not.toContain('<script>alert');
    const t = tags(html);
    expect(t['og:title']).toBe(`${escaped} · Tourney`);
    expect(t['og:description']).toContain('Tinker Arena · 12 Dec 2026');
    expect(t['og:image']).toMatch(new RegExp(`^${BASE}/og/t/${pub.slug}/tournament\\.png\\?v=[0-9a-f]{16}$`));
    // the hash of what the server card shows
    const card = await fetch(`${BASE}/og/card/${pub.slug}/tournament`);
    expect(t['og:image'].endsWith(`?v=${card.headers.get('x-og-hash')}`)).toBe(true);
    await card.body?.cancel();
    expect(t['og:image:type']).toBe('image/png');
    expect(t['twitter:image']).toBe(t['og:image']);
    expect(t['theme-color']).toBe('#0C0B09');
    expect(t.robots).toContain('index');
    expect(canonical(html)).toBe(`${BASE}/t/${pub.slug}`);
    // HTMLRewriter escapes the <title> text itself.
    expect(title(html)).toBe(`Evil "Cup" &lt;script&gt;alert('x')&lt;/script&gt; &amp; co · Tourney`);
    const ld = jsonLd(html);
    expect(ld).toMatchObject({ '@type': 'SportsEvent', name: EVIL, url: `${BASE}/t/${pub.slug}`, organizer: { name: 'Tourney' } });
    expect(ld?.location).toMatchObject({ name: 'Tinker Arena' });
  });

  it('GET /t/<public>/wrapped?slide=3: Wrapped title, wrapped image, canonical without the query', async () => {
    const { html } = await page(`/t/${pub.slug}/wrapped?slide=3`);
    const t = tags(html);
    expect(t['og:title']).toMatch(/^Auction Wrapped · Evil/);
    // No auction yet: the generic line (a stored summary is not trusted), and the tournament card's hash.
    expect(t['og:description']).toMatch(/^The story of the Evil/);
    const v = new URL(t['og:image'].replace(/&amp;/g, '&')).searchParams.get('v');
    expect(t['og:image']).toBe(`${BASE}/og/t/${pub.slug}/wrapped.png?v=${v}`);
    expect(tags((await page(`/t/${pub.slug}`)).html)['og:image']).toBe(`${BASE}/og/t/${pub.slug}/tournament.png?v=${v}`);
    expect(t['og:image:type']).toBe('image/png');
    expect(canonical(html)).toBe(`${BASE}/t/${pub.slug}/wrapped`);
  });

  it('GET /t/<public>/live (and the old /auction) and /admin: auction image; admin noindex without JSON-LD', async () => {
    const live = await page(`/t/${pub.slug}/live`);
    const auction = tags(live.html);
    expect(auction['og:title']).toMatch(/^Live dashboard · /);
    expect(auction['og:image']).toMatch(new RegExp(`^${BASE}/og/t/${pub.slug}/auction\\.png\\?v=[0-9a-f]{16}$`));
    expect(canonical(live.html)).toBe(`${BASE}/t/${pub.slug}/live`);
    const old = await page(`/t/${pub.slug}/auction`);
    expect(tags(old.html)['og:title']).toMatch(/^Live dashboard · /);
    expect(canonical(old.html)).toBe(`${BASE}/t/${pub.slug}/live`);
    const { res, html } = await page(`/t/${pub.slug}/admin/teams`);
    expect(tags(html).robots).toBe('noindex, nofollow');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(jsonLd(html)).toBeNull();
  });

  it('GET /t/<private> and an unknown slug: generic tags, noindex, nothing leaks', async () => {
    for (const path of [`/t/${priv.slug}`, `/t/${priv.slug}/wrapped`, '/t/no-such-cup-here']) {
      const { res, html } = await page(path);
      expect(res.status).toBe(200);
      expect(title(html)).toBe('Tourney');
      const t = tags(html);
      expect(t.robots).toBe('noindex, nofollow');
      expect(t['og:image']).toBe(`${BASE}/og/site/default.png`);
      expect(html).not.toMatch(/Hidden|Secret|solari|h1a2b3/);
      expect(jsonLd(html)).toBeNull();
    }
  });

  it('site pages: /login indexable, /dashboard and /invite noindex', async () => {
    expect(title((await page('/login')).html)).toBe('Sign in · Tourney');
    const dash = tags((await page('/dashboard')).html);
    expect(dash.robots).toBe('noindex, nofollow');
    expect(dash['og:image']).toBe(`${BASE}/og/site/dashboard.png`);
    expect(tags((await page('/invite')).html).robots).toBe('noindex, nofollow');
  });

  it('HEAD of a page: 200 html, no body', async () => {
    const res = await fetch(`${BASE}/t/${pub.slug}`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe('');
  });

  it('a conditional request still gets the rewritten page (no bodiless 304 from the assets)', async () => {
    const { res, html } = await page('/', { headers: { 'if-none-match': '*', 'if-modified-since': new Date().toUTCString() } });
    expect(res.status).toBe(200);
    expect(tags(html)['og:image']).toBe(`${BASE}/og/site/home.png`);
  });

  it('robots.txt', async () => {
    const { res, html } = await page('/robots.txt');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    for (const p of ['/dashboard', '/platform', '/t/*/admin', '/t/*/captain', '/invite', '/api/']) expect(html).toContain(`Disallow: ${p}\n`);
    expect(html).toContain(`Sitemap: ${BASE}/sitemap.xml`);
  });

  it('sitemap.xml: home and public tournaments (not private ones)', async () => {
    const { res, html } = await page('/sitemap.xml');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/xml');
    expect(html).toContain(`<loc>${BASE}/</loc>`);
    expect(html).toContain(`<loc>${BASE}/t/${pub.slug}</loc>`);
    expect(html).toContain(`<loc>${BASE}/t/${pub.slug}/live</loc>`);
    expect(html).not.toContain(`${pub.slug}/wrapped`); // no sales yet
    expect(html).not.toContain(priv.slug);
  });

  it('the API and unknown paths are unaffected', async () => {
    const me = await fetch(`${BASE}/api/auth/me`);
    expect(me.status).toBe(200);
    expect(me.headers.get('content-type')).toContain('application/json');
  });

  it('latency: a cached tournament page renders in a few ms locally (CPU is below this wall time)', async () => {
    await page(`/t/${pub.slug}`); // warm (edge cache filled)
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      await page(`/t/${pub.slug}/wrapped`);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[10];
    console.log(`[pages] GET /t/<slug>/wrapped through wrangler dev: median ${median.toFixed(1)} ms, min ${times[0].toFixed(1)} ms (wall time incl. local HTTP)`);
    expect(median).toBeLessThan(100);
  });
});
