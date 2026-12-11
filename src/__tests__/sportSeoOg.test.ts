/**
 * Link previews and page meta per sport (src/lib/sport/sport.ts): a badminton tournament's cards
 * (src/lib/og/inputs.ts, src/lib/og/cardHtml.ts) and page meta (src/lib/seo/meta.ts) read as
 * badminton; football output is unchanged (its hashes included, so no football card is redrawn).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OG_KINDS, type OgKind } from '../lib/og/contract';
import {
  ogCardDataOf,
  ogEffectiveKind,
  ogFeaturesChip,
  ogInputsHash,
  ogKindApplies,
  ogSportKicker,
  ogTeamsChip,
  type OgSourceInput,
} from '../lib/og/inputs';
import { ogCardHtml } from '../lib/og/cardHtml';
import { factsLine, resolveMeta, seoTournamentFromBundle, statusLabel, type SeoTournament } from '../lib/seo/meta';

const ROOT = resolve(import.meta.dirname, '../..');
const CSS = readFileSync(resolve(ROOT, 'src/features/og/og.css'), 'utf8');

const source = (sport?: string | null, over: Partial<OgSourceInput> = {}): OgSourceInput => ({
  tournament: { name: 'Calicut Smash Open', slug: 'smash', logo_url: null, tournament_date: '2026-12-13', venue_name: 'Indoor Stadium', sport },
  theme: 'pit-wall',
  teams: [
    { id: 'e1', name: 'Anu / Biju', logo_url: null },
    { id: 'e2', name: 'Chinnu / Deepa', logo_url: null },
    { id: 'e3', name: 'Faris', logo_url: null },
  ],
  auction: null,
  wrapped: null,
  ...over,
});

const hashes = (s: OgSourceInput) => Object.fromEntries(OG_KINDS.map(k => [k, ogInputsHash(k, ogCardDataOf(s))])) as Record<OgKind, string>;

describe('OG cards per sport', () => {
  it('carries the sport (absent or unknown: football)', () => {
    expect(ogCardDataOf(source('badminton')).sport).toBe('badminton');
    expect(ogCardDataOf(source()).sport).toBe('football');
    expect(ogCardDataOf(source(null)).sport).toBe('football');
    expect(ogCardDataOf(source('cricket')).sport).toBe('football');
  });

  it('kicker and chips from the sport words and features', () => {
    const b = ogCardDataOf(source('badminton'));
    const f = ogCardDataOf(source('football'));
    expect(ogSportKicker(b)).toBe('Badminton tournament');
    expect(ogSportKicker(f)).toBe('Football tournament');
    expect(ogFeaturesChip(b)).toBe('Fixtures · Draws · Live courts');
    expect(ogFeaturesChip(f)).toBe('Fixtures · Standings · Live auction');
    expect(ogTeamsChip(b)).toBe('3 entries');
    expect(ogTeamsChip(f)).toBe('3 teams');
    expect(ogTeamsChip({ ...b, teams: b.teams.slice(0, 1) })).toBe('1 entry');
    expect(ogTeamsChip({ ...b, teams: [] })).toBeNull();
  });

  it('the badminton tournament card page says badminton, never football or the auction', () => {
    const html = ogCardHtml({ kind: 'tournament', data: ogCardDataOf(source('badminton')), origin: 'https://tourney.example', css: CSS });
    expect(html).toContain('Badminton tournament');
    expect(html).toContain('3 entries');
    expect(html).toContain('Fixtures · Draws · Live courts');
    const body = html.slice(html.indexOf('<body>'), html.indexOf('<script>'));
    expect(body).not.toMatch(/Football|auction|teams?/i);
  });

  it('the football tournament card is unchanged', () => {
    const html = ogCardHtml({ kind: 'tournament', data: ogCardDataOf(source()), origin: 'https://tourney.example', css: CSS });
    expect(html).toContain('<span>Football tournament</span>');
    expect(html).toContain('<span class="og-chip og-chip-strong">3 teams</span><span class="og-chip">Fixtures · Standings · Live auction</span>');
  });

  it('football hashes do not move with the sport field; badminton hashes differ (cards drawn as football are redrawn)', () => {
    const absent = hashes(source());
    expect(hashes(source('football'))).toEqual(absent);
    expect(hashes(source(null))).toEqual(absent);
    const b = hashes(source('badminton'));
    for (const k of OG_KINDS) expect(b[k], k).not.toBe(absent[k]);
  });

  it('without the player auction, the auction kinds serve the tournament card', () => {
    const b = ogCardDataOf(source('badminton', { auction: { status: 'active' } }));
    for (const k of ['auction', 'wrapped', 'replay'] as const) {
      expect(ogKindApplies(k, b)).toBe(false);
      expect(ogEffectiveKind(k, b)).toBe('tournament');
    }
    expect(ogEffectiveKind('tournament', b)).toBe('tournament');
    // football keeps its auction card
    expect(ogEffectiveKind('auction', ogCardDataOf(source('football', { auction: { status: 'active' } })))).toBe('auction');
  });
});

const open = (over: Partial<SeoTournament> = {}): SeoTournament => ({
  slug: 'smash',
  name: 'Calicut Smash Open',
  visible: true,
  indexable: true,
  description: null,
  logoUrl: null,
  venueName: 'Indoor Stadium',
  date: '2026-12-13',
  status: 'in_progress',
  sport: 'badminton',
  teamCount: 24,
  auctionStatus: null,
  auctionPhase: null,
  soldCount: 0,
  theme: 'pit-wall',
  og: { tournament: { hash: 'b1' }, auction: { hash: 'b1' } },
  ...over,
});

describe('page meta of a badminton tournament', () => {
  it('home: entries in the facts line, JSON-LD sport', () => {
    const m = resolveMeta('/t/smash', open());
    expect(m.description).toBe('Indoor Stadium · 13 Dec 2026 · 24 entries · Matches in progress');
    expect(m.jsonLd).toMatchObject({ '@type': 'SportsEvent', sport: 'Badminton' });
    expect(resolveMeta('/t/kochi', open({ slug: 'kochi', sport: undefined })).jsonLd).toMatchObject({ sport: 'Football' });
  });

  it('status words: no squads or player auction', () => {
    expect(statusLabel(open({ status: 'ready' }))).toBe('Entries confirmed');
    expect(statusLabel(open({ status: 'auction' }))).toBe('Coming soon');
    expect(statusLabel(open({ status: 'in_progress', auctionStatus: 'active' }))).toBe('Matches in progress');
    expect(factsLine(open({ teamCount: 1, status: null }))).toBe('Indoor Stadium · 13 Dec 2026 · 1 entry');
    // football as before
    expect(statusLabel(open({ sport: 'football', status: 'ready' }))).toBe('Squads set');
    expect(statusLabel(open({ sport: 'football', status: 'auction' }))).toBe('Player auction');
  });

  it('/live: the tournament card and a courts / draws description, never the auction', () => {
    for (const path of ['/t/smash/live', '/t/smash/auction']) {
      const m = resolveMeta(path, open());
      expect(m.title).toBe('Live dashboard · Calicut Smash Open');
      expect(m.canonicalPath).toBe('/t/smash/live');
      expect(m.image.url).toBe('/og/t/smash/tournament.png?v=b1');
      expect(m.image.alt).toBe('Calicut Smash Open tournament dashboard');
      expect(m.description).toContain('court');
      expect(m.description).toContain('the draws of every category');
      expect(m.description).not.toMatch(/auction|group tables/i);
      expect(m.index).toBe(true);
    }
  });

  /** [path, title, index, description must contain, must not contain] */
  const sections: [string, string, boolean, string, RegExp][] = [
    ['/t/smash/draws', 'Draws · Calicut Smash Open', true, 'every category', /auction/i],
    ['/t/smash/teams', 'Entries · Calicut Smash Open', true, 'The 24 entries at Calicut Smash Open, category by category.', /squad/i],
    ['/t/smash/teams/e1', 'Entry · Calicut Smash Open', true, 'an entry', /squad/i],
    ['/t/smash/standings', 'Standings · Calicut Smash Open', true, 'Live standings', /league table/i],
    ['/t/smash/matches/m1', 'Match · Calicut Smash Open', true, 'rally by rally', /events/i],
    ['/t/smash/stats', 'Stats · Calicut Smash Open', true, 'games and points', /scorers|cards/i],
    ['/t/smash/players/p1', 'Player · Calicut Smash Open', true, "A player's matches", /auction/i],
    ['/t/smash/me', 'Your player page · Calicut Smash Open', false, 'Your matches', /auction/i],
    ['/t/smash/referee', 'Referee · Calicut Smash Open', false, 'Referee', /auction/i],
  ];
  it.each(sections)('%s', (path, title, index, contains, not) => {
    const m = resolveMeta(path, open());
    expect(m.title).toBe(title);
    expect(m.index).toBe(index);
    expect(m.jsonLd === null).toBe(!index);
    expect(m.description).toContain(contains);
    expect(m.description).not.toMatch(not);
    expect(m.image.url).toBe('/og/t/smash/tournament.png?v=b1');
  });
});

describe('page meta: sections every sport has', () => {
  const football = open({ sport: 'football', teamCount: 6 });
  it.each([
    ['/t/smash/stats', 'Stats · Calicut Smash Open', true],
    ['/t/smash/players/p1', 'Player · Calicut Smash Open', true],
    ['/t/smash/me', 'Your player page · Calicut Smash Open', false],
    ['/t/smash/draws', 'Draws · Calicut Smash Open', true],
    ['/t/smash/referee/m1', 'Referee · Calicut Smash Open', false],
    ['/t/smash/players', 'Page not found · Calicut Smash Open', false],
  ] as const)('football %s', (path, title, index) => {
    const m = resolveMeta(path, football);
    expect(m.title).toBe(title);
    expect(m.index).toBe(index);
  });

  it('football copy unchanged', () => {
    expect(resolveMeta('/t/smash/teams', football).description).toBe('The 6 teams and their squads at Calicut Smash Open.');
    expect(resolveMeta('/t/smash/teams', open({ sport: 'football', teamCount: null })).description).toBe('The teams and their squads at Calicut Smash Open.');
    expect(resolveMeta('/t/smash/teams/t1', football).title).toBe('Team · Calicut Smash Open');
    expect(resolveMeta('/t/smash/standings', football).description).toBe('Live standings and league table for Calicut Smash Open.');
    expect(resolveMeta('/t/smash/matches/m1', football).description).toBe('Live score and events of a match at Calicut Smash Open.');
    expect(resolveMeta('/t/smash/live', football).image.url).toBe('/og/t/smash/auction.png?v=b1');
    expect(resolveMeta('/t/smash/stats', football).description).toContain('Top scorers');
  });

  it('the SPA bundle carries the sport', () => {
    const t = seoTournamentFromBundle({ slug: 'smash', name: 'Calicut Smash Open', is_public: true, sport: 'badminton' }, null);
    expect(t.sport).toBe('badminton');
    expect(resolveMeta('/t/smash/live', t).image.url).toBe('/og/t/smash/tournament.png?v=0');
  });
});
