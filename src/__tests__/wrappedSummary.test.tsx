/**
 * The Auction Wrapped stat sheet ('summary' slide): its place in the contract, the shared data
 * helpers (summaryTotals / summaryCells / summarySquads) and a render of it in every skin (the
 * shared one and all eight theme skins), with full, sparse and many-club stats.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { ThemeProvider } from '../theme/ThemeProvider';
import { loadExperiences } from '../features/auction/experiences/registry';
import { WRAPPED_SLIDES, type WrappedSkin, type WrappedStats } from '../features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '../features/auction/wrapped/sample';
import { slidesFor, summaryCells, summarySquads, summaryTotals } from '../features/auction/wrapped/slides';
import { sharedWrappedSkin } from '../features/auction/wrapped/SharedSkin';
import { FULL, MANY, SPARSE } from '../features/auction/experiences/hammer/wrapped/__tests__/fixture';
import { deadlineWrapped } from '../features/auction/experiences/deadline-day/wrapped';
import { pressWrapped } from '../features/auction/experiences/matchday-press/wrapped';
import { hammerWrapped } from '../features/auction/experiences/hammer/wrapped';
import { kitLaunchWrapped } from '../features/auction/experiences/kit-launch/wrapped';
import { solariWrapped } from '../features/auction/experiences/solari/wrapped';
import { pitWallWrapped } from '../features/auction/experiences/pit-wall/wrapped';
import { tinkerWrapped } from '../features/auction/experiences/tinker/wrapped';
import { homeColoursWrapped } from '../features/auction/experiences/home-colours/wrapped';
import { TOURNAMENT_THEME_IDS } from '../lib/tournament/theme';

const SKINS: Record<string, WrappedSkin> = {
  shared: sharedWrappedSkin,
  'deadline-day': deadlineWrapped,
  'matchday-press': pressWrapped,
  hammer: hammerWrapped,
  'kit-launch': kitLaunchWrapped,
  solari: solariWrapped,
  'pit-wall': pitWallWrapped,
  tinker: tinkerWrapped,
  'home-colours': homeColoursWrapped,
};

/** Every stat null, one club with one signing. */
const BARE: WrappedStats = {
  ...SAMPLE_WRAPPED,
  totals: { playersSold: 1, randomised: 0, unsold: 0, bids: 0, spent: 50, durationMin: null, averagePrice: null },
  topSigning: null,
  mostCompetitive: null,
  biggestSpender: null,
  mostActive: null,
  rivalry: null,
  bargain: null,
  biggestJump: null,
  longestLot: null,
  quickestSale: null,
  squads: [{ ...SAMPLE_WRAPPED.squads[0], signings: 1, spent: 50, topBuy: null }],
};

const render = (skin: WrappedSkin, stats: WrappedStats, still = true) =>
  renderToStaticMarkup(
    <ThemeProvider>
      <skin.Slide kind="summary" stats={stats} index={11} count={12} still={still} shareUrl="https://tourney.example/t/x/wrapped" />
    </ThemeProvider>,
  );

beforeAll(() => loadExperiences());

describe('contract: the summary slide', () => {
  it('is the last slide, always shown (even with every stat null)', () => {
    expect(WRAPPED_SLIDES[WRAPPED_SLIDES.length - 1]).toBe('summary');
    expect(WRAPPED_SLIDES.indexOf('outro')).toBe(WRAPPED_SLIDES.length - 2);
    expect(slidesFor(SAMPLE_WRAPPED).at(-1)).toBe('summary');
    expect(slidesFor(BARE)).toEqual(['intro', 'squads', 'outro', 'summary']);
  });

  it('every theme has a skin covered here', () => {
    for (const id of TOURNAMENT_THEME_IDS) expect(SKINS[id], id).toBeDefined();
  });
});

describe('summary data helpers', () => {
  it('totals: the known ones only', () => {
    expect(summaryTotals(SAMPLE_WRAPPED).map(t => [t.key, t.value])).toEqual([
      ['playersSold', '48'],
      ['bids', '386'],
      ['spent', '6,920'],
      ['averagePrice', '144'],
      ['duration', '1h 34m'],
    ]);
    expect(summaryTotals(BARE).map(t => t.key)).toEqual(['playersSold', 'bids', 'spent']);
  });

  it('cells: the nine headline stats in story order, null ones left out', () => {
    const cells = summaryCells(SAMPLE_WRAPPED);
    expect(cells.map(c => c.key)).toEqual(['topSigning', 'mostCompetitive', 'biggestSpender', 'mostActive', 'rivalry', 'bargain', 'biggestJump', 'longestLot', 'quickestSale']);
    expect(cells[0]).toMatchObject({ label: 'Top signing', value: '480 TKN', detail: 'Arjun Menon to Calicut Cobras' });
    expect(cells.find(c => c.key === 'biggestJump')!.value).toBe('+130');
    expect(cells.find(c => c.key === 'longestLot')!.value).toBe('2:22');
    expect(summaryCells(BARE)).toEqual([]);
    expect(summaryCells({ ...SAMPLE_WRAPPED, longestLot: { ...SAMPLE_WRAPPED.longestLot!, team: null } }).find(c => c.key === 'longestLot')!.detail).toContain('unsold');
  });

  it('squads: clubs with signings, capped in lines counting the "+N more" line', () => {
    expect(summarySquads(SAMPLE_WRAPPED, 8)).toEqual({ rows: SAMPLE_WRAPPED.squads, more: 0 });
    const capped = summarySquads(SAMPLE_WRAPPED, 5);
    expect(capped.rows).toHaveLength(4);
    expect(capped.more).toBe(4);
    const none = summarySquads({ ...SAMPLE_WRAPPED, squads: SAMPLE_WRAPPED.squads.map(s => ({ ...s, signings: 0 })) });
    expect(none).toEqual({ rows: [], more: 0 });
  });
});

describe.each(Object.entries(SKINS))('%s skin: summary slide', (_id, skin) => {
  it.each([
    ['sample', SAMPLE_WRAPPED],
    ['full', FULL],
    ['sparse', SPARSE],
    ['many clubs', MANY],
    ['bare', BARE],
  ] as const)('renders, null-safe (%s)', (_label, stats) => {
    for (const still of [true, false]) {
      const html = render(skin, stats, still);
      expect(html.length).toBeGreaterThan(500);
      // every total is on the sheet
      for (const t of summaryTotals(stats)) expect(html, t.key).toContain(t.value);
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('NaN');
      expect(html).not.toContain('null');
    }
  });

  it('shows every headline value and every club of the sample', () => {
    const html = render(skin, SAMPLE_WRAPPED);
    for (const c of summaryCells(SAMPLE_WRAPPED)) expect(html, c.key).toContain(c.value.split(' ')[0].replace('+', ''));
    for (const s of SAMPLE_WRAPPED.squads) expect(html.toLowerCase(), s.team.name).toContain(s.team.name.split(' ')[0].toLowerCase());
  });
});
