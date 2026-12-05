import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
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
});
