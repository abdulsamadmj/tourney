/**
 * Server-drawn link preview cards (docs/design/LINK_PREVIEWS.md, "Server rendering"):
 *   - the input hash the server computes (src/lib/og/inputs.ts): it changes when any field a card
 *     shows changes, and stays the same otherwise;
 *   - the card page (src/lib/og/cardHtml.ts): kinds, escaping, absolute media URLs, logo fallbacks,
 *     theme tokens and fonts;
 *   - the theme tokens (src/lib/og/themeTokens.ts) stay in step with the themes' CSS and fonts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OG_KINDS, type OgKind } from '../lib/og/contract';
import { OG_TEMPLATE_VERSION, ogCardDataOf, ogInputsHash, type OgSourceInput } from '../lib/og/inputs';
import { absoluteImageUrl, esc, ogCardHtml, ogCardTheme, ogDateLabel, ogMonogram } from '../lib/og/cardHtml';
import { OG_DEFAULT_THEME, OG_THEME_STYLES, OG_TOKEN_NAMES } from '../lib/og/themeTokens';
import { TOURNAMENT_THEME_IDS } from '../lib/tournament/theme';
import { monogram } from '../features/auction/live/teamIdentity';
import { SAMPLE_WRAPPED } from '../features/auction/wrapped/sample';

const ROOT = resolve(import.meta.dirname, '../..');
const CSS = readFileSync(resolve(ROOT, 'src/features/og/og.css'), 'utf8');

const source = (over: Partial<OgSourceInput> = {}): OgSourceInput => ({
  tournament: { name: 'Malabar Sevens Cup', slug: 'malabar', logo_url: '/media/logo.png', tournament_date: '2026-12-05', venue_name: 'Turf Arena' },
  theme: 'solari',
  teams: [
    { id: 't1', name: 'Kochi Tuskers', logo_url: null, primary_color: '#f59e0b', secondary_color: '#1e1b4b', status: 'active' },
    { id: 't2', name: 'Calicut Cobras', logo_url: '/media/c.png', primary_color: '#dc2626', secondary_color: '#111827', status: 'active' },
  ],
  auction: { status: 'completed', phase: 'done' },
  wrapped: { ...SAMPLE_WRAPPED, finished: true },
  ...over,
});

const hashes = (s: OgSourceInput) => Object.fromEntries(OG_KINDS.map(k => [k, ogInputsHash(k, ogCardDataOf(s))])) as Record<OgKind, string>;
const W = SAMPLE_WRAPPED;

describe('server input hash', () => {
  const base = hashes(source());

  it('is stable for the same data (16 hex characters) and covers the template version', () => {
    expect(hashes(source())).toEqual(base);
    for (const h of Object.values(base)) expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(OG_TEMPLATE_VERSION).toBeGreaterThanOrEqual(2);
  });

  /** [what changed, the changed source, kinds whose hash must change, kinds whose hash must not] */
  const cases: [string, OgSourceInput, OgKind[], OgKind[]][] = [
    ['name', source({ tournament: { ...source().tournament, name: 'Other Cup' } }), ['tournament', 'auction', 'wrapped', 'replay'], []],
    ['logo', source({ tournament: { ...source().tournament, logo_url: '/media/new.png' } }), ['tournament', 'auction', 'wrapped', 'replay'], []],
    ['date', source({ tournament: { ...source().tournament, tournament_date: '2026-12-06' } }), ['tournament', 'auction', 'wrapped', 'replay'], []],
    ['venue', source({ tournament: { ...source().tournament, venue_name: 'Elsewhere' } }), ['tournament', 'auction', 'wrapped', 'replay'], []],
    ['theme', source({ theme: 'tinker' }), ['tournament', 'auction', 'wrapped', 'replay'], []],
    [
      'a team badge',
      source({ teams: [source().teams[0], { ...source().teams[1], logo_url: '/media/c2.png' }] }),
      ['auction'],
      ['tournament', 'wrapped', 'replay'],
    ],
    ['a team name', source({ teams: [{ ...source().teams[0], name: 'Kochi Kings' }, source().teams[1]] }), ['auction'], ['tournament', 'wrapped', 'replay']],
    [
      'the team count',
      source({ teams: [...source().teams, { id: 't3', name: 'Thrissur', logo_url: null }] }),
      ['tournament', 'auction'],
      ['wrapped', 'replay'],
    ],
    ['auction status', source({ auction: { status: 'active' }, wrapped: { ...W, finished: false } }), ['auction', 'wrapped', 'replay'], ['tournament']],
    [
      'sold count (auction over)',
      source({ wrapped: { ...W, finished: true, totals: { ...W.totals, playersSold: W.totals.playersSold + 1 } } }),
      ['auction', 'wrapped', 'replay'],
      ['tournament'],
    ],
    [
      'top signing',
      source({ wrapped: { ...W, finished: true, topSigning: { ...W.topSigning!, player: { ...W.topSigning!.player, name: 'Someone Else' } } } }),
      ['wrapped'],
      ['tournament', 'auction', 'replay'],
    ],
    [
      'top signing photo',
      source({ wrapped: { ...W, finished: true, topSigning: { ...W.topSigning!, player: { ...W.topSigning!.player, photoUrl: '/media/p.webp' } } } }),
      ['wrapped'],
      ['tournament', 'auction', 'replay'],
    ],
    [
      'biggest spender',
      source({ wrapped: { ...W, finished: true, biggestSpender: { ...W.biggestSpender!, spent: W.biggestSpender!.spent + 10 } } }),
      ['wrapped'],
      ['tournament', 'auction', 'replay'],
    ],
    ['bids (replay totals)', source({ wrapped: { ...W, finished: true, totals: { ...W.totals, bids: W.totals.bids + 1 } } }), ['replay'], ['tournament', 'auction', 'wrapped']],
    // not shown on any card
    ['description', source({ tournament: { ...source().tournament, venue_address: 'A street' } }), [], ['tournament', 'auction', 'wrapped', 'replay']],
    ['an inactive team', source({ teams: [...source().teams, { id: 't9', name: 'Gone', logo_url: null, status: 'withdrawn' }] }), [], ['tournament', 'auction', 'wrapped', 'replay']],
  ];

  it.each(cases)('%s', (_what, changed, moves, stays) => {
    const h = hashes(changed);
    for (const k of moves) expect(h[k], `${k} should change`).not.toBe(base[k]);
    for (const k of stays) expect(h[k], `${k} should not change`).toBe(base[k]);
  });

  it('the live auction card does not move with every sale (the count is shown once it is over)', () => {
    const live = (sold: number) => hashes(source({ auction: { status: 'active' }, wrapped: { ...W, finished: false, totals: { ...W.totals, playersSold: sold } } }));
    expect(live(3).auction).toBe(live(4).auction);
  });
});

describe('card page', () => {
  const data = ogCardDataOf(source());
  const html = (kind: OgKind, d = data, origin = 'https://tourney.example') => ogCardHtml({ kind, data: d, origin, css: CSS });

  it('a complete document per kind: the theme on the card, its tokens and fonts, the ready script', () => {
    for (const kind of OG_KINDS) {
      const h = html(kind);
      expect(h.startsWith('<!doctype html>')).toBe(true);
      expect(h).toContain(`class="og-card og-k-${kind}" data-theme="solari"`);
      expect(h).toContain('width:1200px;height:630px');
      expect(h).toContain('--bg:#0C0B09');
      expect(h).toContain(OG_THEME_STYLES.solari.fonts[0].replace(/&/g, '&amp;'));
      expect(h).toContain('window.__ogReady=true');
      expect(h).toContain('.og-brand-dot');
      expect(h).toContain('<meta name="robots" content="noindex, nofollow">');
    }
  });

  it('what each kind shows', () => {
    expect(html('tournament')).toContain('Football tournament');
    expect(html('tournament')).toContain('2 teams');
    expect(html('tournament')).toContain('Sat, 5 Dec 2026  ·  Turf Arena');
    expect(html('auction')).toContain('Auction results');
    expect(html('auction')).toContain(`${W.totals.playersSold} players sold`);
    expect(html('auction', ogCardDataOf(source({ auction: { status: 'active' }, wrapped: null })))).toContain('og-live-dot');
    expect(html('wrapped')).toContain('Top signing');
    expect(html('wrapped')).toContain(esc(W.topSigning!.player.name));
    expect(html('wrapped')).toContain('Biggest spender');
    expect(html('wrapped', ogCardDataOf(source({ auction: { status: 'active' }, wrapped: { ...W, finished: false } })))).toContain('Auction Wrapped · so far');
    expect(html('replay')).toContain('Watch the auction again');
    expect(html('replay')).toContain(`${W.totals.bids.toLocaleString('en-IN')}</b> bids`);
  });

  it('escapes every value; media paths become absolute, other schemes are dropped', () => {
    const evil = ogCardDataOf(
      source({
        tournament: { ...source().tournament, name: `<script>alert("x")</script> & 'co'`, logo_url: 'javascript:alert(1)', venue_name: '"><img src=x onerror=alert(1)>' },
      }),
    );
    const h = html('tournament', evil);
    expect(h).not.toContain('<script>alert');
    expect(h).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;co&#39;');
    expect(h).not.toContain('javascript:');
    expect(h).not.toContain('<img src=x');
    expect(html('tournament')).toContain('src="https://tourney.example/media/logo.png"');
    expect(absoluteImageUrl('/media/a.png', 'https://x.example/')).toBe('https://x.example/media/a.png');
    expect(absoluteImageUrl('https://cdn.example/a.png', 'https://x.example')).toBe('https://cdn.example/a.png');
    expect(absoluteImageUrl('//evil.example/a.png', 'https://x.example')).toBeNull();
    expect(absoluteImageUrl('data:image/png;base64,AAAA', 'https://x.example')).toBeNull();
    expect(absoluteImageUrl('', 'https://x.example')).toBeNull();
  });

  it('logos are bare images with a hidden monogram for a load error; a monogram without a logo', () => {
    const h = html('tournament');
    expect(h).toMatch(/<img class="og-logo-img [^"]*" src="https:\/\/tourney\.example\/media\/logo\.png"[^>]*onerror="[^"]*"[^>]*><span class="og-mono [^"]*" hidden/);
    const noLogo = html('tournament', ogCardDataOf(source({ tournament: { ...source().tournament, logo_url: null } })));
    expect(noLogo).toMatch(/<span class="og-mono "(?! hidden)[^>]*>MS<\/span>/);
    expect(noLogo).not.toContain('<img class="og-logo-img');
    // team monograms take the team colours
    expect(html('auction')).toContain('background:#f59e0b;color:#1e1b4b;');
  });

  it('long names are fitted in the page (FitText), not cut in the template', () => {
    const long = ogCardDataOf(source({ tournament: { ...source().tournament, name: 'Malabar Sevens Champions Cup Invitational 2026 Floodlit Edition' } }));
    expect(html('tournament', long)).toContain('data-fit="112,48,2,0.95"');
    expect(html('tournament', long)).toContain('Malabar Sevens Champions Cup Invitational 2026 Floodlit Edition');
  });

  it('helpers: date label, monogram (same rule as the app), theme fallback', () => {
    expect(ogDateLabel('2026-12-05')).toBe('Sat, 5 Dec 2026');
    expect(ogDateLabel('2026-12-05T10:00:00Z')).toBe('Sat, 5 Dec 2026');
    expect(ogDateLabel('nope')).toBeNull();
    expect(ogDateLabel(null)).toBeNull();
    for (const n of ['Neon Strikers FC', 'Apex', 'FC United', '', 'Kerala-Blasters  SC', 'ÉCLAIR club']) expect(ogMonogram(n)).toBe(monogram(n));
    expect(ogCardTheme('nope')).toBe(OG_DEFAULT_THEME);
    expect(ogCardTheme(null)).toBe(OG_DEFAULT_THEME);
    expect(ogCardTheme('tinker')).toBe('tinker');
  });
});

describe('theme tokens', () => {
  it('cover every theme', () => {
    expect(Object.keys(OG_THEME_STYLES).sort()).toEqual([...TOURNAMENT_THEME_IDS].sort());
  });

  it.each([...TOURNAMENT_THEME_IDS])('%s: same values as its theme.css and fonts as its meta', id => {
    const css = readFileSync(resolve(ROOT, `src/features/auction/experiences/${id}/theme.css`), 'utf8');
    const block = new RegExp(`\\[data-theme=["']${id}["']\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    for (const name of OG_TOKEN_NAMES) {
      const m = new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+);`).exec(block);
      expect(m?.[1].trim(), `${id} ${name}`).toBe(OG_THEME_STYLES[id].tokens[name]);
    }
    const meta = readFileSync(resolve(ROOT, `src/features/auction/experiences/${id}/index.tsx`), 'utf8');
    const fonts = [...(/fonts:\s*\[([\s\S]*?)\]/.exec(meta)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(x => x[1]);
    expect(OG_THEME_STYLES[id].fonts).toEqual(fonts);
  });

  it('og.css uses only these tokens', () => {
    const used = new Set([...CSS.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]));
    for (const v of used) expect(OG_TOKEN_NAMES as readonly string[]).toContain(v);
  });
});
