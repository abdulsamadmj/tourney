import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '@/features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { homeColoursWrapped } from '../index';
import { standBitmap } from '../bits';
import homeColours from '../../index';
import { MANY, QUICK, SPARSE } from '../../../tinker/wrapped/__tests__/fixture';

const { Slide } = homeColoursWrapped;
const SHARE = 'https://tourney.example/t/malabar-sevens/wrapped';
const render = (kind: WrappedSlideKind, stats: WrappedStats, still = true, shareUrl = SHARE) =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={2} count={9} still={still} shareUrl={shareUrl} />);

describe('home-colours Wrapped skin', () => {
  it('is registered on the home-colours experience', () => {
    expect(homeColours.wrapped).toBe(homeColoursWrapped);
  });

  for (const [label, stats] of [
    ['sample', SAMPLE_WRAPPED],
    ['sparse', SPARSE],
    ['quickest sale only', QUICK],
    ['many clubs', MANY],
  ] as const) {
    it.each(WRAPPED_SLIDES)(`renders %s (${label})`, kind => {
      const html = render(kind, stats);
      expect(html).toContain(`<div class="hcw" data-still="1" data-kind="${kind}">`);
      expect(html).toContain('03/09');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('NaN');
      expect(html).not.toContain('null');
    });
  }

  it('marks still slides so no entrance animation runs', () => {
    expect(render('bargain', SAMPLE_WRAPPED, true)).toContain('data-still="1"');
    expect(render('bargain', SAMPLE_WRAPPED, false)).toContain('data-still="0"');
  });

  it('spells the hero stat on the stand, labelled for screen readers', () => {
    const html = render('topSigning', SAMPLE_WRAPPED);
    expect(html).toContain('aria-label="480"');
    expect(html).toContain('Menon! Menon!');
    expect(html).toContain('Calicut Cobras');
    expect(html).toContain(SAMPLE_WRAPPED.topSigning!.player.photoUrl!.replace(/&/g, '&amp;'));
  });

  it('stand bitmap: 7 rows, one gap column between glyphs, unknown characters skipped', () => {
    const { rows, glyphOf } = standBitmap('1,2?');
    expect(rows).toHaveLength(7);
    expect(rows[0]).toHaveLength(5 + 1 + 1 + 1 + 5);
    expect(glyphOf).toEqual([0, 0, 0, 0, 0, -1, 1, -1, 2, 2, 2, 2, 2]);
    expect(standBitmap('2:22').rows[0].length).toBe(5 + 1 + 1 + 1 + 5 + 1 + 5);
    expect(standBitmap('45s').rows.every(r => r.length === 17)).toBe(true);
  });

  it('drops the bid count when the top signing had no bids', () => {
    const zero = { ...SAMPLE_WRAPPED, topSigning: { ...SAMPLE_WRAPPED.topSigning!, bids: 0 } };
    expect(render('topSigning', zero)).not.toMatch(/0 bids/i);
  });

  it('falls back to roundels and initials with no photo or badge', () => {
    const html = render('topSigning', SPARSE);
    expect(html).not.toContain('<img');
    expect(html).toContain('hcw-photo-none');
    expect(html).toContain('>KT</text>');
  });

  it('shows "Went unsold" in place of the scarf when a lot has no team', () => {
    expect(render('mostCompetitive', SPARSE)).toContain('Went unsold');
    expect(render('mostCompetitive', SPARSE)).toContain('Nobody got him');
  });

  it('uses the quickest sale when there is no longest lot', () => {
    const html = render('longestLot', QUICK);
    expect(html).toContain('Quickest sale');
    expect(html).toContain('aria-label="16s"');
  });

  it('caps the table at 12 scarves', () => {
    expect(render('squads', MANY).match(/class="hcw-row /g)?.length).toBe(12);
  });

  it('puts the share link on the outro', () => {
    expect(render('outro', SAMPLE_WRAPPED)).toContain('tourney.example/t/malabar-sevens/wrapped');
    expect(render('outro', SAMPLE_WRAPPED, true, '')).not.toContain('See yours');
  });

  it('uses no export-unsafe CSS in the slide sheet', async () => {
    const fs = await import('node:fs');
    const css = fs.readFileSync(new URL('../wrapped.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/\b(filter|backdrop-filter|mix-blend-mode|mask|perspective)\s*:/);
    expect(css).not.toMatch(/rotate[XY3]|translate3d|translateZ/);
  });
});
