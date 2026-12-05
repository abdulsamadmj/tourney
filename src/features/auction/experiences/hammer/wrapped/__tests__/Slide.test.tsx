import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { summaryCells, summaryTotals } from '@/features/auction/wrapped/slides';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '@/features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { hammerWrapped } from '../index';
import hammer from '../../index';
import { FULL, MANY, SPARSE } from './fixture';

const { Slide } = hammerWrapped;
const render = (kind: WrappedSlideKind, stats: WrappedStats, still = true, shareUrl = 'https://tourney.example/t/kochi-sunday/wrapped') =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={2} count={9} still={still} shareUrl={shareUrl} />);

describe('hammer Wrapped skin', () => {
  it('is registered on the hammer experience', () => {
    expect(hammer.wrapped).toBe(hammerWrapped);
  });

  for (const [label, stats] of [['core sample', SAMPLE_WRAPPED], ['full', FULL], ['sparse', SPARSE], ['many clubs', MANY]] as const) {
    it.each(WRAPPED_SLIDES)(`renders %s at 1080x1920 (${label})`, kind => {
      const html = render(kind, stats);
      expect(html).toContain('width:1080px');
      expect(html).toContain('height:1920px');
      expect(html).toContain('Lot 03');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('NaN');
    });
  }

  it('still renders no entrance animation; live does', () => {
    expect(render('topSigning', FULL, true)).not.toContain('data-anim');
    expect(render('topSigning', FULL, false)).toContain('data-anim');
  });

  it('shows the hero stats, the photo and the badge fallback', () => {
    const html = render('topSigning', FULL);
    expect(html).toContain('1,250');
    expect(html).toContain('VANCE');
    expect(html).toContain(FULL.topSigning!.player.photoUrl!.replace(/&/g, "&amp;"));
    expect(html).toContain('<svg'); // Neon Strikers have no logo: the shield crest
  });

  it('falls back to the quickest sale when there is no longest lot', () => {
    const html = render('longestLot', { ...FULL, longestLot: null });
    expect(html).toContain('quickest sale');
    expect(render('longestLot', { ...FULL, longestLot: null, quickestSale: null })).not.toContain('hmw-card');
  });

  it('caps the results page at eight rows and uses an uploaded badge', () => {
    const html = render('squads', MANY);
    expect(html.match(/class="hmw-row hmw-in/g)?.length).toBe(7);
    expect(html).toContain('and 7 more buyers');
    expect(html).toContain('https://example.com/badge.png');
  });

  it('puts the share link on the outro (QR) and survives an empty one', () => {
    expect(render('outro', FULL)).toContain('tourney.example/t/kochi-sunday/wrapped');
    expect(render('outro', FULL, true, '')).toContain('Sale closed');
  });

  it('renders nothing but the room for a slide whose stat is null', () => {
    const empty: WrappedStats = { ...FULL, topSigning: null, rivalry: null };
    expect(render('topSigning', empty)).not.toContain('hmw-card');
    expect(render('rivalry', empty)).not.toContain('hmw-versus');
  });
  it('summary: all the stats at once (totals, the nine cells, the squads table)', () => {
    const html = render('summary', FULL);
    const esc = (t: string) => t.replace(/&/g, '&amp;');
    expect(summaryCells(FULL)).toHaveLength(9);
    expect(html.match(/class="hmw-note hmw-in/g)?.length).toBe(9);
    for (const c of summaryCells(FULL)) {
      expect(html).toContain(c.label);
      expect(html).toContain(esc(c.value));
    }
    for (const t of summaryTotals(FULL)) expect(html).toContain(t.value);
    expect(html.match(/class="hmw-ix"/g)?.length).toBe(FULL.squads.length);
    expect(html).not.toContain('hmw-ix-more');
  });

  it('summary: many clubs fold into a "+N more" line; sparse and minimal stats render cleanly', () => {
    const many = render('summary', MANY);
    // At most eight lines counting the "+N more" one (one fewer when a row of notes runs long).
    const shown = many.match(/class="hmw-ix"/g)?.length ?? 0;
    expect(shown).toBeGreaterThanOrEqual(6);
    expect(shown).toBeLessThanOrEqual(7);
    expect(many).toContain(`and ${MANY.squads.length - shown} more buyers`);
    const sparse = render('summary', SPARSE);
    expect(sparse).not.toContain('undefined');
    expect(sparse).not.toContain('NaN');
    expect(sparse).not.toContain('class="hmw-ix"'); // no club signed anyone: no table
    const few: WrappedStats = { ...FULL, mostCompetitive: null, mostActive: null, rivalry: null, bargain: null, biggestJump: null, longestLot: null, quickestSale: null, squads: FULL.squads.slice(0, 1) };
    const html = render('summary', few);
    expect(html).toContain('data-cols="2"');
    expect(html.match(/class="hmw-note hmw-in/g)?.length).toBe(2);
  });
});
