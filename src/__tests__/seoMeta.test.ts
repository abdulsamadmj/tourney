/**
 * Page metadata resolver (src/lib/seo/meta.ts) and robots / sitemap (src/lib/seo/sitemap.ts):
 * docs/design/LINK_PREVIEWS.md, "Meta per route". The Worker side: worker/__tests__/pages.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SITE_THEME_COLOR,
  THEME_COLORS,
  clip,
  escapeHtml,
  factsLine,
  formatDate,
  jsonForScript,
  normalizePath,
  parseRoute,
  renderHeadTags,
  resolveMeta,
  seoTournamentFromBundle,
  type SeoTournament,
} from '@/lib/seo/meta';
import { robotsTxt, sitemapEntries, sitemapXml } from '@/lib/seo/sitemap';
import { TOURNAMENT_THEME_IDS } from '@/lib/tournament/theme';

const ORIGIN = 'https://tourney.example';

const cup = (over: Partial<SeoTournament> = {}): SeoTournament => ({
  slug: 'kochi-cup',
  name: 'Kochi Cup 2026',
  visible: true,
  indexable: true,
  description: 'Seven-a-side on the turf.',
  logoUrl: '/media/team-logos/t1/logo.png',
  venueName: 'Tinker Arena',
  venueAddress: '100 Stadium Road',
  date: '2026-12-12',
  startTime: '09:00:00',
  endTime: '20:00:00',
  status: 'auction',
  teamCount: 6,
  auctionStatus: 'pending',
  auctionPhase: 'auction',
  soldCount: 0,
  theme: 'deadline-day',
  og: { tournament: { hash: 'abc123' }, wrapped: { hash: 'w9', inputs: '0123abcd', type: 'jpeg', summary: 'Top signing: Rahul to Blue FC for 420' } },
  ...over,
});

/** Parses the rendered tags into { 'og:title': ..., 'description': ... }. */
function tagMap(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)" \/>/g)) out[m[1]] = m[2];
  const canonical = /<link rel="canonical" href="([^"]*)"/.exec(html);
  if (canonical) out.canonical = canonical[1];
  return out;
}

describe('parseRoute / normalizePath', () => {
  it('knows site pages, tournament routes and the rest', () => {
    expect(parseRoute('/')).toEqual({ kind: 'site', page: 'home' });
    expect(parseRoute('/login')).toEqual({ kind: 'site', page: 'login' });
    expect(parseRoute('/platform/users/42')).toEqual({ kind: 'site', page: 'platform' });
    expect(parseRoute('/t/kochi-cup')).toEqual({ kind: 'tournament', slug: 'kochi-cup', section: '', rest: [] });
    expect(parseRoute('/t/kochi-cup/teams/abc/')).toEqual({ kind: 'tournament', slug: 'kochi-cup', section: 'teams', rest: ['abc'] });
    expect(parseRoute('/login/extra')).toEqual({ kind: 'other' });
    expect(parseRoute('/t/Bad Slug')).toEqual({ kind: 'other' });
    expect(parseRoute('/t/%E0%A4%A')).toEqual({ kind: 'other' });
    expect(parseRoute('/nowhere')).toEqual({ kind: 'other' });
  });

  it('drops trailing slashes, repeated slashes, query and hash', () => {
    expect(normalizePath('/t/cup/')).toBe('/t/cup');
    expect(normalizePath('//t//cup')).toBe('/t/cup');
    expect(normalizePath('')).toBe('/');
    expect(normalizePath('/t/cup/wrapped?slide=3#x')).toBe('/t/cup/wrapped');
  });
});

describe('site pages', () => {
  const cases: [string, string, string, boolean][] = [
    ['/', 'Tourney · Football tournaments and live player auctions', 'home', true],
    ['/login', 'Sign in · Tourney', 'login', true],
    ['/signup', 'Create your tournament · Tourney', 'signup', true],
    ['/join', 'Join a tournament · Tourney', 'login', false],
    ['/invite', 'Captain invite · Tourney', 'login', false],
    ['/recover', 'Account recovery · Tourney', 'login', false],
    ['/dashboard', 'Dashboard · Tourney', 'dashboard', false],
    ['/new', 'New tournament · Tourney', 'dashboard', false],
    ['/account', 'Account · Tourney', 'dashboard', false],
    ['/platform', 'Platform · Tourney', 'platform', false],
    ['/platform/users/1', 'Platform · Tourney', 'platform', false],
    ['/privacy', 'Privacy policy · Tourney', 'legal', true],
    ['/terms', 'Terms of service · Tourney', 'legal', true],
    ['/somewhere-else', 'Page not found · Tourney', 'default', false],
  ];
  it.each(cases)('%s', (path, title, image, index) => {
    const m = resolveMeta(path);
    expect(m.title).toBe(title);
    expect(m.image.url).toBe(`/og/site/${image}.png`);
    expect(m.index).toBe(index);
    expect(m.description.length).toBeGreaterThan(10);
    expect(m.themeColor).toBe(SITE_THEME_COLOR);
    expect(m.icon).toBeNull();
    expect(m.jsonLd).toBeNull();
    expect(m.canonicalPath).toBe(path);
  });
});

describe('tournament pages', () => {
  it('/t/:slug: name, facts line, tournament image with the stored hash, theme colour, logo, JSON-LD', () => {
    const m = resolveMeta('/t/kochi-cup', cup());
    expect(m.title).toBe('Kochi Cup 2026 · Tourney');
    expect(m.description).toBe('Tinker Arena · 12 Dec 2026 · 6 teams · Player auction. Seven-a-side on the turf.');
    expect(m.image.url).toBe('/og/t/kochi-cup/tournament.png?v=abc123');
    expect(m.image).toMatchObject({ width: 1200, height: 630, type: 'image/png' });
    expect(m.index).toBe(true);
    expect(m.themeColor).toBe('#0A0E1F');
    expect(m.icon).toBe('/media/team-logos/t1/logo.png');
    expect(m.jsonLd).toMatchObject({
      '@type': 'SportsEvent',
      name: 'Kochi Cup 2026',
      startDate: '2026-12-12T09:00',
      endDate: '2026-12-12T20:00',
      location: { '@type': 'Place', name: 'Tinker Arena', address: '100 Stadium Road' },
      organizer: { '@type': 'Organization', name: 'Tourney' },
      url: '/t/kochi-cup',
      image: ['/og/t/kochi-cup/tournament.png?v=abc123'],
    });
  });

  const sections: [string, string, string, boolean][] = [
    ['/t/kochi-cup/fixtures', 'Fixtures · Kochi Cup 2026', 'tournament.png?v=abc123', true],
    ['/t/kochi-cup/standings', 'Standings · Kochi Cup 2026', 'tournament.png?v=abc123', true],
    ['/t/kochi-cup/teams', 'Teams · Kochi Cup 2026', 'tournament.png?v=abc123', true],
    ['/t/kochi-cup/teams/t1', 'Team · Kochi Cup 2026', 'tournament.png?v=abc123', true],
    ['/t/kochi-cup/matches/m1', 'Match · Kochi Cup 2026', 'tournament.png?v=abc123', true],
    ['/t/kochi-cup/live', 'Live dashboard · Kochi Cup 2026', 'auction.png?v=0', true],
    ['/t/kochi-cup/auction', 'Live dashboard · Kochi Cup 2026', 'auction.png?v=0', true],
    ['/t/kochi-cup/wrapped', 'Auction Wrapped · Kochi Cup 2026', 'wrapped.png?v=w9', true],
    ['/t/kochi-cup/replay', 'Auction replay · Kochi Cup 2026', 'replay.png?v=0', true],
    ['/t/kochi-cup/admin', 'Admin · Kochi Cup 2026', 'tournament.png?v=abc123', false],
    ['/t/kochi-cup/admin/teams', 'Manage teams · Admin · Kochi Cup 2026', 'tournament.png?v=abc123', false],
    ['/t/kochi-cup/admin/soundboard', 'Soundboard · Admin · Kochi Cup 2026', 'tournament.png?v=abc123', false],
    ['/t/kochi-cup/captain', 'Captain · Kochi Cup 2026', 'tournament.png?v=abc123', false],
    ['/t/kochi-cup/captain/auction', 'Bidding · Kochi Cup 2026', 'tournament.png?v=abc123', false],
    ['/t/kochi-cup/nope', 'Page not found · Kochi Cup 2026', 'tournament.png?v=abc123', false],
  ];
  it.each(sections)('%s', (path, title, image, index) => {
    const m = resolveMeta(path, cup());
    expect(m.title).toBe(title);
    expect(m.image.url).toBe(`/og/t/kochi-cup/${image}`);
    expect(m.index).toBe(index);
    expect(m.jsonLd === null).toBe(!index);
    expect(m.description.length).toBeGreaterThan(20);
  });

  it('live dashboard: stage-neutral title, "live now" while the auction runs, the old /auction URL shares the canonical', () => {
    expect(resolveMeta('/t/kochi-cup/live', cup({ auctionStatus: 'completed', soldCount: 24 }))).toMatchObject({
      title: 'Live dashboard · Kochi Cup 2026',
      canonicalPath: '/t/kochi-cup/live',
    });
    expect(resolveMeta('/t/kochi-cup/live', cup({ auctionStatus: 'completed', soldCount: 24 })).description).toContain('24 players signed');
    expect(resolveMeta('/t/kochi-cup/live', cup({ auctionPhase: 'done' })).description).toContain('the draws');
    expect(resolveMeta('/t/kochi-cup/live', cup({ auctionStatus: 'active' })).description).toContain('live now');
    expect(resolveMeta('/t/kochi-cup/auction', cup({ auctionStatus: 'active' }))).toMatchObject({ title: 'Live dashboard · Kochi Cup 2026', canonicalPath: '/t/kochi-cup/live' });
    expect(resolveMeta('/t/kochi-cup', cup({ auctionStatus: 'paused' })).description).toContain('Auction live now');
  });

  it('wrapped: the stored summary, else a generic line', () => {
    expect(resolveMeta('/t/kochi-cup/wrapped', cup()).description).toBe('Top signing: Rahul to Blue FC for 420');
    const generic = resolveMeta('/t/kochi-cup/wrapped', cup({ og: null }));
    expect(generic.description).toContain('top signings');
    expect(generic.image.url).toBe('/og/t/kochi-cup/wrapped.png?v=0');
  });

  it('ignores a malformed stored hash', () => {
    const m = resolveMeta('/t/kochi-cup', cup({ og: { tournament: { hash: '"><script>' } } }));
    expect(m.image.url).toBe('/og/t/kochi-cup/tournament.png?v=0');
  });

  it('a private tournament viewed by a member (client): its name, but noindex and no JSON-LD', () => {
    const m = resolveMeta('/t/kochi-cup', cup({ indexable: false }));
    expect(m.title).toBe('Kochi Cup 2026 · Tourney');
    expect(m.index).toBe(false);
    expect(m.jsonLd).toBeNull();
  });

  it('unknown theme -> site colour; no logo -> no favicon change', () => {
    const m = resolveMeta('/t/kochi-cup', cup({ theme: 'nope', logoUrl: null }));
    expect(m.themeColor).toBe(SITE_THEME_COLOR);
    expect(m.icon).toBeNull();
  });
});

describe('unknown or private tournaments leak nothing', () => {
  const secret = cup({ visible: false, name: 'Secret Cup', venueName: 'Hidden Ground', logoUrl: '/media/secret.png' });
  it.each(['/t/kochi-cup', '/t/kochi-cup/auction', '/t/kochi-cup/wrapped', '/t/kochi-cup/admin'])('%s', path => {
    for (const t of [null, secret, cup({ slug: 'other-cup' })]) {
      const m = resolveMeta(path, t);
      expect(m).toMatchObject({ title: 'Tourney', index: false, icon: null, jsonLd: null, themeColor: SITE_THEME_COLOR });
      expect(m.image.url).toBe('/og/site/default.png');
      const html = renderHeadTags(m, ORIGIN);
      expect(html).not.toMatch(/Secret|Hidden|secret\.png|Kochi/);
      expect(html).toContain('content="noindex, nofollow"');
    }
  });
});

describe('renderHeadTags', () => {
  it('emits every tag, absolute URLs, canonical without query', () => {
    const m = resolveMeta('/t/kochi-cup/wrapped/?slide=4&t=12', cup());
    const tags = tagMap(renderHeadTags(m, ORIGIN));
    expect(tags).toMatchObject({
      description: 'Top signing: Rahul to Blue FC for 420',
      'theme-color': '#0A0E1F',
      robots: 'index, follow, max-image-preview:large',
      canonical: 'https://tourney.example/t/kochi-cup/wrapped',
      'og:site_name': 'Tourney',
      'og:type': 'website',
      'og:title': 'Auction Wrapped · Kochi Cup 2026',
      'og:url': 'https://tourney.example/t/kochi-cup/wrapped',
      'og:image': 'https://tourney.example/og/t/kochi-cup/wrapped.png?v=w9',
      'og:image:secure_url': 'https://tourney.example/og/t/kochi-cup/wrapped.png?v=w9',
      'og:image:type': 'image/jpeg',
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:alt': 'Kochi Cup 2026 Auction Wrapped',
      'twitter:card': 'summary_large_image',
      'twitter:title': 'Auction Wrapped · Kochi Cup 2026',
      'twitter:image': 'https://tourney.example/og/t/kochi-cup/wrapped.png?v=w9',
      'twitter:image:alt': 'Kochi Cup 2026 Auction Wrapped',
    });
    const html = renderHeadTags(m, ORIGIN);
    expect(html).toContain('<link rel="icon" href="https://tourney.example/media/team-logos/t1/logo.png" />');
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]);
    expect(ld.url).toBe('https://tourney.example/t/kochi-cup/wrapped');
    expect(ld.organizer.url).toBe('https://tourney.example/');
    expect(ld.image).toEqual(['https://tourney.example/og/t/kochi-cup/wrapped.png?v=w9']);
  });

  it('no og:image:secure_url on plain http (local dev)', () => {
    expect(renderHeadTags(resolveMeta('/'), 'http://127.0.0.1:8787')).not.toContain('secure_url');
  });

  it('escapes user input everywhere (tags and JSON-LD)', () => {
    const evil = cup({
      name: `Evil "Cup" <script>alert('x')</script> & co`,
      description: '</script><script>alert(1)</script>',
      venueName: `Turf " onload="x`,
      logoUrl: `/media/x.png" onerror="alert(1)`,
      og: { wrapped: { summary: '<img src=x onerror=alert(1)>' } },
    });
    for (const path of ['/t/kochi-cup', '/t/kochi-cup/wrapped', '/t/kochi-cup/auction']) {
      const html = renderHeadTags(resolveMeta(path, evil), ORIGIN);
      for (const bad of ['<script>', '<img', '</script><script>']) expect(html, bad).not.toContain(bad);
      // Outside the JSON-LD (where quotes are JSON-escaped), no attribute can be broken out of.
      const tags = html.replace(/<script type="application\/ld\+json">.*?<\/script>/s, '');
      for (const bad of ['" onload=', '" onerror=']) expect(tags, bad).not.toContain(bad);
      expect(html).toContain('Evil &quot;Cup&quot; &lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt; &amp; co');
      // Exactly one closing script tag: the JSON-LD's own.
      expect(html.split('</script>').length - 1).toBe(path === '/t/kochi-cup/admin' ? 0 : 1);
      const ld = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1];
      expect(JSON.parse(ld).name).toBe(`Evil "Cup" <script>alert('x')</script> & co`);
    }
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
    expect(jsonForScript({ a: '</script><!--\u2028' })).toBe('{"a":"\\u003c/script\\u003e\\u003c!--\\u2028"}');
  });
});

describe('helpers', () => {
  it('formatDate, clip, factsLine', () => {
    expect(formatDate('2026-01-05')).toBe('5 Jan 2026');
    expect(formatDate('garbage')).toBeNull();
    expect(formatDate('2026-13-01')).toBeNull();
    expect(clip('a  b\n c', 10)).toBe('a b c');
    expect(clip('one two three four five', 16)).toBe('one two three…');
    expect(factsLine(cup({ venueName: null, teamCount: 1, status: 'completed' }))).toBe('12 Dec 2026 · 1 team · Completed');
  });

  it('long names are clipped in titles', () => {
    const m = resolveMeta('/t/kochi-cup/auction', cup({ name: 'A'.repeat(200) }));
    expect(m.title.length).toBeLessThanOrEqual(90);
  });

  it('seoTournamentFromBundle maps the SPA bundle', () => {
    const t = seoTournamentFromBundle(
      { slug: 'c', name: 'C', is_public: false, logo_url: null, tournament_date: '2026-02-02', status: 'draft' },
      { extra_settings: { theme: 'tinker', og: { tournament: { hash: 'h' } } } },
    );
    expect(t).toMatchObject({ slug: 'c', visible: true, indexable: false, theme: 'tinker', og: { tournament: { hash: 'h' } } });
    expect(seoTournamentFromBundle({ slug: 'c', name: 'C', is_public: true, disabled_at: 'x' }, null)).toMatchObject({ indexable: false, og: null });
  });

  it('THEME_COLORS has every theme and matches its theme.css --bg', () => {
    expect(Object.keys(THEME_COLORS).sort()).toEqual([...TOURNAMENT_THEME_IDS].sort());
    for (const id of TOURNAMENT_THEME_IDS) {
      const css = readFileSync(join(import.meta.dirname, '../features/auction/experiences', id, 'theme.css'), 'utf8');
      const bg = /--bg:\s*(#[0-9A-Fa-f]{3,8})/.exec(css)?.[1];
      expect(bg?.toLowerCase(), id).toBe(THEME_COLORS[id].toLowerCase());
    }
  });
});

describe('robots.txt and sitemap.xml', () => {
  it('robots allows public pages, disallows organiser / captain / platform / token pages and the API, points at the sitemap', () => {
    const txt = robotsTxt(ORIGIN);
    expect(txt).toContain('User-agent: *\nAllow: /\n');
    for (const p of ['/dashboard', '/platform', '/t/*/admin', '/t/*/captain', '/invite', '/api/']) expect(txt).toContain(`Disallow: ${p}\n`);
    expect(txt).toContain('Sitemap: https://tourney.example/sitemap.xml');
  });

  it('sitemap: home, legal, each public tournament with its live dashboard, wrapped when sold, replay when finished', () => {
    const entries = sitemapEntries([
      { slug: 'a', updatedAt: '2026-11-01T10:00:00Z', auctionStatus: 'pending', hasSales: false },
      { slug: 'b', updatedAt: '2026-11-02T10:00:00Z', auctionStatus: 'active', hasSales: true },
      { slug: 'c', auctionStatus: 'completed', hasSales: true },
    ]);
    expect(entries.map(e => e.path)).toEqual([
      '/', '/privacy', '/terms',
      '/t/a', '/t/a/live',
      '/t/b', '/t/b/live', '/t/b/wrapped',
      '/t/c', '/t/c/live', '/t/c/wrapped', '/t/c/replay',
    ]);
    const xml = sitemapXml(ORIGIN, entries);
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
    expect(xml).toContain('<url><loc>https://tourney.example/t/a</loc><lastmod>2026-11-01</lastmod></url>');
    expect(xml).toContain('<url><loc>https://tourney.example/</loc></url>');
  });
});

describe('CPU budget', () => {
  it('resolve + render takes microseconds (Workers Free allows 10 ms per request)', () => {
    const t = cup();
    const runs = 2000;
    for (let i = 0; i < 200; i++) renderHeadTags(resolveMeta('/t/kochi-cup/wrapped', t), ORIGIN); // warm up
    const start = performance.now();
    for (let i = 0; i < runs; i++) renderHeadTags(resolveMeta(i % 2 ? '/t/kochi-cup/wrapped' : '/t/kochi-cup', t), ORIGIN);
    const perCallMs = (performance.now() - start) / runs;
    console.log(`[seo] resolveMeta + renderHeadTags: ${(perCallMs * 1000).toFixed(1)} µs per page`);
    expect(perCallMs).toBeLessThan(0.5);
  });
});
