import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { summaryCells, summaryTotals } from '@/features/auction/wrapped/slides';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '@/features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { kitLaunchWrapped } from '../index';
import kitLaunch from '../../index';
import { FULL, MANY, SPARSE } from '../../../hammer/wrapped/__tests__/fixture';

const { Slide } = kitLaunchWrapped;
const render = (kind: WrappedSlideKind, stats: WrappedStats, still = true, shareUrl = 'https://tourney.example/t/kochi-sunday/wrapped') =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={2} count={9} still={still} shareUrl={shareUrl} />);

describe('kit-launch Wrapped skin', () => {
  it('is registered on the kit-launch experience', () => {
    expect(kitLaunch.wrapped).toBe(kitLaunchWrapped);
  });

  for (const [label, stats] of [['core sample', SAMPLE_WRAPPED], ['full', FULL], ['sparse', SPARSE], ['many clubs', MANY]] as const) {
    it.each(WRAPPED_SLIDES)(`renders %s at 1080x1920 (${label})`, kind => {
      const html = render(kind, stats);
      expect(html).toContain('width:1080px');
      expect(html).toContain('height:1920px');
      expect(html).toContain('Look 03');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('NaN');
    });
  }

  it('still renders no entrance animation; live does', () => {
    expect(render('bargain', FULL, true)).not.toContain('data-anim');
    expect(render('bargain', FULL, false)).toContain('data-anim');
  });

  it('shows the hero stat, the model photo and the club shirt', () => {
    const html = render('topSigning', FULL);
    expect(html).toContain('1,250');
    expect(html).toContain('VANCE');
    expect(html).toContain(FULL.topSigning!.player.photoUrl!.replace(/&/g, "&amp;"));
    expect(render('biggestSpender', FULL)).toContain('#ef4444'); // the shirt dyed in Red Devils red
  });

  it('falls back to the quickest sale when there is no longest lot', () => {
    expect(render('longestLot', { ...FULL, longestLot: null })).toContain('Quickest sale');
    expect(render('longestLot', { ...FULL, longestLot: null, quickestSale: null })).not.toContain('klw-block');
  });

  it('caps the collection at eight cells and uses an uploaded badge-free fallback', () => {
    const html = render('squads', MANY);
    expect(html.match(/class="klw-cell klw-in/g)?.length).toBe(7);
    expect(html).toContain('+7');
    expect(render('squads', SPARSE)).toContain('No signings this time.');
  });

  it('puts the share link on the outro and survives an empty one', () => {
    expect(render('outro', FULL)).toContain('tourney.example/t/kochi-sunday/wrapped');
    expect(render('outro', FULL, true, '')).toContain('a wrap.');
  });
  it('summary: all the stats at once (totals, the nine cells, the squads table)', () => {
    const html = render('summary', FULL);
    const esc = (t: string) => t.replace(/&/g, '&amp;');
    expect(summaryCells(FULL)).toHaveLength(9);
    expect(html.match(/class="klw-sum-cell klw-in/g)?.length).toBe(9);
    for (const c of summaryCells(FULL)) {
      expect(html).toContain(c.label);
      expect(html).toContain(esc(c.value));
    }
    for (const t of summaryTotals(FULL)) expect(html).toContain(t.value);
    expect(html.match(/class="klw-sum-tr"/g)?.length).toBe(FULL.squads.length);
    expect(html).not.toContain('klw-sum-more');
  });

  it('summary: many clubs fold into a "+N more" line; sparse and minimal stats render cleanly', () => {
    const many = render('summary', MANY);
    // At most eight lines counting the "+N more" one (one fewer when a row of notes runs long).
    const shown = many.match(/class="klw-sum-tr"/g)?.length ?? 0;
    expect(shown).toBeGreaterThanOrEqual(6);
    expect(shown).toBeLessThanOrEqual(7);
    expect(many).toContain(`+${MANY.squads.length - shown} more clubs`);
    const sparse = render('summary', SPARSE);
    expect(sparse).not.toContain('undefined');
    expect(sparse).not.toContain('NaN');
    expect(sparse).not.toContain('class="klw-sum-tr"'); // no club signed anyone: no table
    const few: WrappedStats = { ...FULL, mostCompetitive: null, mostActive: null, rivalry: null, bargain: null, biggestJump: null, longestLot: null, quickestSale: null, squads: FULL.squads.slice(0, 1) };
    const html = render('summary', few);
    expect(html).toContain('data-cols="2"');
    expect(html.match(/class="klw-sum-cell klw-in/g)?.length).toBe(2);
  });
});
