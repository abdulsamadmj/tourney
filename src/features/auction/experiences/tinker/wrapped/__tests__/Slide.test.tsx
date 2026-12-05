import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '@/features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { tinkerWrapped } from '../index';
import tinker from '../../index';
import { MANY, QUICK, SPARSE } from './fixture';

const { Slide } = tinkerWrapped;
const SHARE = 'https://tourney.example/t/malabar-sevens/wrapped';
const render = (kind: WrappedSlideKind, stats: WrappedStats, still = true, shareUrl = SHARE) =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={2} count={9} still={still} shareUrl={shareUrl} />);

describe('tinker Wrapped skin', () => {
  it('is registered on the tinker experience', () => {
    expect(tinker.wrapped).toBe(tinkerWrapped);
  });

  for (const [label, stats] of [
    ['sample', SAMPLE_WRAPPED],
    ['sparse', SPARSE],
    ['quickest sale only', QUICK],
    ['many clubs', MANY],
  ] as const) {
    it.each(WRAPPED_SLIDES)(`renders %s (${label})`, kind => {
      const html = render(kind, stats);
      expect(html).toContain(`<div class="tkw" data-still="1" data-kind="${kind}">`);
      expect(html).toContain('03 / 09');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('NaN');
      expect(html).not.toContain('null');
    });
  }

  it('marks still slides so no entrance animation runs', () => {
    expect(render('topSigning', SAMPLE_WRAPPED, true)).toContain('data-still="1"');
    expect(render('topSigning', SAMPLE_WRAPPED, false)).toContain('data-still="0"');
  });

  it('shows the hero stat, photo, name and team on a player sheet', () => {
    const html = render('topSigning', SAMPLE_WRAPPED);
    expect(html).toContain('>480<');
    expect(html).toContain('Arjun Menon');
    expect(html).toContain('Calicut Cobras');
    expect(html).toContain(SAMPLE_WRAPPED.topSigning!.player.photoUrl!.replace(/&/g, '&amp;'));
    expect(html).toContain(SAMPLE_WRAPPED.topSigning!.team.logoUrl!.replace(/&/g, '&amp;'));
  });

  it('falls back to monograms with no photo or badge', () => {
    const html = render('topSigning', SPARSE);
    expect(html).not.toContain('<img');
    expect(html).toContain('tkw-hang-none');
    expect(html).toContain('>KT<'); // Kochi Tuskers crest monogram
  });

  it('drops the bid count when the top signing had no bids', () => {
    const zero = { ...SAMPLE_WRAPPED, topSigning: { ...SAMPLE_WRAPPED.topSigning!, bids: 0 } };
    expect(render('topSigning', zero)).not.toMatch(/0 bids/i);
  });

  it('says unsold when a lot has no team', () => {
    expect(render('mostCompetitive', SPARSE)).toContain('went unsold');
  });

  it('uses the quickest sale when there is no longest lot', () => {
    const html = render('longestLot', QUICK);
    expect(html).toContain('Quickest sale');
    expect(html).toContain('>16s<');
  });

  it('formats durations and big numbers', () => {
    expect(render('longestLot', SAMPLE_WRAPPED)).toContain('>2:22<');
    expect(render('topSigning', MANY)).toContain('12,50,000');
    expect(render('biggestJump', SAMPLE_WRAPPED)).toContain('+130');
  });

  it('lists at most 12 clubs on the parts list, with a count of the rest', () => {
    const html = render('squads', MANY);
    expect(html.match(/class="tkw-bom-row/g)?.length).toBe(13);
    expect(html).toContain('+ 2 more clubs');
  });

  it('puts the share link on the outro', () => {
    expect(render('outro', SAMPLE_WRAPPED)).toContain('tourney.example/t/malabar-sevens/wrapped');
    expect(render('outro', SAMPLE_WRAPPED, true, '')).not.toContain('see yours');
  });

  it('uses no export-unsafe CSS in the slide sheet', async () => {
    const fs = await import('node:fs');
    const css = fs.readFileSync(new URL('../wrapped.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/\b(filter|backdrop-filter|mix-blend-mode|mask|perspective)\s*:/);
    expect(css).not.toMatch(/rotate[XY3]|translate3d|translateZ/);
  });
});
