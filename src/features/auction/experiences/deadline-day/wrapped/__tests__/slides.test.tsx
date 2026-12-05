import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WRAPPED_SLIDES, type WrappedStats } from '../../../../wrapped/contract';
import { SAMPLE_WRAPPED } from '../../../../wrapped/sample';
import { slidesFor } from '../../../../wrapped/slides';
import { deadlineWrapped } from '..';
import { dateLabel, duration, fitPx, percent, splitName, teamColours } from '../format';

const { Slide } = deadlineWrapped;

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
  longestLot: null,
  squads: Array.from({ length: 14 }, (_, i) => ({
    team: { id: `t${i}`, name: `Club Number ${i} With A Very Long Name`, logoUrl: null, primary: null, secondary: null },
    signings: i,
    spent: 1000 * i,
    topBuy: null,
  })),
};

const render = (stats: WrappedStats, kind: (typeof WRAPPED_SLIDES)[number], still: boolean) =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={2} count={9} still={still} shareUrl="https://example.test/t/x/wrapped" />);

describe('deadline-day wrapped skin', () => {
  for (const kind of WRAPPED_SLIDES) {
    it(`renders ${kind} (sample, animated and still)`, () => {
      const html = render(SAMPLE_WRAPPED, kind, false);
      expect(html).toContain('data-wrapped-slide');
      expect(html).toContain(`data-kind="${kind}"`);
      expect(html).not.toContain('data-still');
      expect(render(SAMPLE_WRAPPED, kind, true)).toContain('data-still');
    });
  }

  for (const kind of slidesFor(SPARSE)) {
    it(`renders ${kind} with sparse / null fields`, () => {
      expect(() => render(SPARSE, kind, true)).not.toThrow();
    });
  }

  it('falls back to the quickest sale when the longest lot is unknown', () => {
    const html = render({ ...SAMPLE_WRAPPED, longestLot: null }, 'longestLot', true);
    expect(html).toContain('Quickest deal');
    expect(html).toContain(SAMPLE_WRAPPED.quickestSale!.player.name.split(' ')[1]);
  });

  it('shows the hero numbers from the stats (no invented figures)', () => {
    expect(render(SAMPLE_WRAPPED, 'topSigning', true)).toContain('>480<');
    expect(render(SAMPLE_WRAPPED, 'mostCompetitive', true)).toContain('>27<');
    expect(render(SAMPLE_WRAPPED, 'intro', true)).toContain('>48<');
  });

  it('caps the window board and counts the rest', () => {
    const html = render(SPARSE, 'squads', true);
    expect(html.match(/ddw-row-plate/g)?.length).toBe(10);
    expect(html).toContain('4 more clubs');
  });

  it('uses the logo when a team has one, the shield otherwise', () => {
    expect(render(SAMPLE_WRAPPED, 'topSigning', true)).toContain('ddw-logo'); // Calicut has a badge
    expect(render(SAMPLE_WRAPPED, 'mostActive', true)).toContain('ddw-shield');
  });
});

describe('deadline-day wrapped format', () => {
  it('formats durations', () => {
    expect(duration(48)).toEqual(['48', 'SECS']);
    expect(duration(142)).toEqual(['2:22', 'MINS']);
    expect(duration(3720)).toEqual(['1:02', 'HRS']);
  });
  it('reads share as a fraction or a percentage', () => {
    expect(percent(0.143)).toBe(14);
    expect(percent(55)).toBe(55);
    expect(percent(null)).toBeNull();
  });
  it('labels dates and names', () => {
    expect(dateLabel('2026-12-05')).toBe('5 DEC 2026');
    expect(dateLabel('nope')).toBeNull();
    expect(splitName('Muhammed Shameer')).toEqual({ first: 'Muhammed', last: 'Shameer' });
    expect(splitName('Mononym')).toEqual({ first: '', last: 'Mononym' });
  });
  it('fits type to the box', () => {
    expect(fitPx('ARJUN', 190, 930)).toBe(190);
    expect(fitPx('A'.repeat(60), 190, 930)).toBeLessThan(60);
  });
  it('gives colourless teams a stable theme colour', () => {
    const t = { id: 't-x', name: 'X', logoUrl: null, primary: null, secondary: null };
    expect(teamColours(t).primary_color).toBe(teamColours(t).primary_color);
    expect(teamColours(t).primary_color).toMatch(/^#/);
  });
});
