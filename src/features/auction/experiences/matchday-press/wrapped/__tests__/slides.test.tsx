import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WRAPPED_SLIDES, type WrappedStats } from '../../../../wrapped/contract';
import { SAMPLE_WRAPPED } from '../../../../wrapped/sample';
import { slidesFor, summaryCells } from '../../../../wrapped/slides';
import { pressWrapped } from '..';
import { dateline, durationHero, durationWords, fitPx, percent, printColours, shortName, twoLines } from '../format';

const { Slide } = pressWrapped;

/** Every image and colour gone, unsold lots, long names: the null-safe edge of the data. */
const SPARSE: WrappedStats = {
  ...SAMPLE_WRAPPED,
  tournament: { ...SAMPLE_WRAPPED.tournament, logoUrl: null, date: null, name: 'The Extraordinarily Long Annual Invitational Sevens' },
  totals: { ...SAMPLE_WRAPPED.totals, durationMin: null, averagePrice: null },
  topSigning: {
    ...SAMPLE_WRAPPED.topSigning!,
    player: { id: 'p1', name: 'Mononym', photoUrl: null, position: null },
    team: { id: 't1', name: 'X', logoUrl: null, primary: null, secondary: null },
  },
  mostCompetitive: { ...SAMPLE_WRAPPED.mostCompetitive!, team: null, price: null, startPrice: null },
  biggestSpender: { ...SAMPLE_WRAPPED.biggestSpender!, purse: null, share: null },
  longestLot: { ...SAMPLE_WRAPPED.longestLot!, team: null },
  quickestSale: null,
  squads: Array.from({ length: 13 }, (_, i) => ({
    team: { id: `t${i}`, name: `Club Number ${i} With A Very Long Name`, logoUrl: null, primary: null, secondary: null },
    signings: i,
    spent: 1000 * i,
    topBuy: null,
  })),
};

const render = (stats: WrappedStats, kind: (typeof WRAPPED_SLIDES)[number], still: boolean, index = 2, count = 9) =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={index} count={count} still={still} shareUrl="https://example.test/t/x/wrapped" />);

describe('matchday-press wrapped skin', () => {
  for (const kind of WRAPPED_SLIDES) {
    it(`renders ${kind} (sample, animated and still)`, () => {
      const html = render(SAMPLE_WRAPPED, kind, false);
      expect(html).toContain('data-wrapped-slide');
      expect(html).toContain(`data-kind="${kind}"`);
      expect(html).toContain('Matchday Press');
      expect(html).not.toContain('data-still');
      expect(render(SAMPLE_WRAPPED, kind, true)).toContain('data-still');
    });
  }

  for (const kind of slidesFor(SPARSE)) {
    it(`renders ${kind} with sparse / null fields`, () => {
      expect(() => render(SPARSE, kind, true)).not.toThrow();
    });
  }

  it('prints the quickest sale when the longest lot is unknown', () => {
    const html = render({ ...SAMPLE_WRAPPED, longestLot: null }, 'longestLot', true);
    expect(html).toContain('the quickest deal');
    expect(html).toContain(SAMPLE_WRAPPED.quickestSale!.player.name);
  });

  it('puts the stat itself in the figure box (no invented figures)', () => {
    expect(render(SAMPLE_WRAPPED, 'topSigning', true)).toMatch(/mpw-fig-box"><b[^>]*>480</);
    expect(render(SAMPLE_WRAPPED, 'mostCompetitive', true)).toMatch(/mpw-fig-box"><b[^>]*>27</);
    expect(render(SAMPLE_WRAPPED, 'biggestJump', true)).toMatch(/mpw-fig-box"><b[^>]*>\+130</);
  });

  it('marks an unsold bidding war as no deal', () => {
    const html = render(SPARSE, 'mostCompetitive', true);
    expect(html).toContain('No deal');
    expect(html).toContain('Nobody landed him');
  });

  it('caps the back-page table and counts the rest', () => {
    const html = render(SPARSE, 'squads', true);
    expect(html.match(/mpw-td-pos/g)?.length).toBe(10);
    expect(html).toContain('3 more clubs');
  });

  it('says "continued overleaf" until the last page', () => {
    expect(render(SAMPLE_WRAPPED, 'intro', true, 0, 9)).toContain('Continued overleaf');
    expect(render(SAMPLE_WRAPPED, 'outro', true, 8, 9)).toContain('Late final');
  });

  it('uses the logo as it is when a team has one (no sticker), the monogram sticker otherwise', () => {
    const logo = render(SAMPLE_WRAPPED, 'topSigning', true); // Calicut has a badge
    expect(logo).toMatch(/class="wr-logo mpw-logo[^"]*"[^>]*><img src="https:\/\/images\.unsplash\.com\/photo-1511886929837/);
    expect(logo).not.toContain('mpw-crest--logo');
    expect(render(SAMPLE_WRAPPED, 'mostActive', true)).toContain('mpw-crest-mono');
  });

  describe('summary (stat sheet)', () => {
    const many: WrappedStats = {
      ...SAMPLE_WRAPPED,
      squads: Array.from({ length: 16 }, (_, i) => ({
        team: { id: `m${i}`, name: `Club ${i}`, logoUrl: null, primary: null, secondary: null },
        signings: 1 + (i % 3),
        spent: 2000 - i * 10,
        topBuy: null,
      })),
    };
    const bare: WrappedStats = {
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
      squads: SAMPLE_WRAPPED.squads.slice(0, 1),
    };

    it('shows all nine headline labels and values for the full sample', () => {
      const html = render(SAMPLE_WRAPPED, 'summary', true);
      const cells = summaryCells(SAMPLE_WRAPPED);
      expect(cells).toHaveLength(9);
      for (const c of cells) {
        expect(html.toLowerCase()).toContain(c.label.toLowerCase());
        // value is split into number + unit; the number must appear as given
        expect(html).toContain(c.value.split(' ')[0]);
      }
      expect(html).toContain('6,920');
    });

    it('caps the squads table with a "+N more" line when there are many clubs', () => {
      const html = render(many, 'summary', true);
      const shown = html.split('mpw-res-tr"').length - 1;
      expect(shown).toBeGreaterThan(2);
      expect(shown).toBeLessThan(16);
      expect(html).toContain(`${16 - shown} more clubs`);
    });

    it('renders sparse stats without undefined / NaN', () => {
      for (const stats of [bare, SPARSE]) {
        const html = render(stats, 'summary', true);
        expect(html).not.toMatch(/undefined|NaN/);
      }
    });
  });
});

describe('matchday-press wrapped format', () => {
  it('writes durations', () => {
    expect(durationWords(48)).toBe('48 sec');
    expect(durationWords(142)).toBe('2 min 22 sec');
    expect(durationWords(120)).toBe('2 min');
    expect(durationHero(142)).toEqual(['2:22', 'MIN']);
  });
  it('reads share as a fraction or a percentage', () => {
    expect(percent(0.143)).toBe(14);
    expect(percent(40)).toBe(40);
    expect(percent(null)).toBeNull();
  });
  it('sets datelines, names and headline breaks', () => {
    expect(dateline('2026-12-05')).toBe('Saturday, 5 December 2026');
    expect(dateline(null)).toBeNull();
    expect(shortName('Arjun Menon')).toBe('A.\u00A0Menon');
    expect(twoLines('MALABAR SEVENS CUP')).toEqual(['MALABAR', 'SEVENS CUP']);
    expect(twoLines('APEX')).toEqual(['APEX']);
  });
  it('fits type and prints colourless teams in a stable spot ink', () => {
    expect(fitPx('ROBBERY', 150, 930)).toBe(150);
    const t = { id: 't-k', name: 'Kannur Kings', logoUrl: null, primary: null, secondary: null };
    expect(printColours(t)).toEqual(printColours(t));
    expect(printColours(null).fill).toMatch(/^#/);
  });
});
