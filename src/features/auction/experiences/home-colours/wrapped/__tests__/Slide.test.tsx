import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '@/features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { summaryCells, summarySquads, summaryTotals } from '@/features/auction/wrapped/slides';
import { homeColoursWrapped } from '../index';
import { bigNumSize, clock, digitsEm, fillOf, stripeOf } from '../bits';
import homeColours from '../../index';
import { MANY, QUICK, SPARSE } from '../../../tinker/wrapped/__tests__/fixture';

const { Slide } = homeColoursWrapped;
const SHARE = 'https://tourney.example/t/malabar-sevens/wrapped';
const render = (kind: WrappedSlideKind, stats: WrappedStats, still = true, shareUrl = SHARE) =>
  renderToStaticMarkup(<Slide kind={kind} stats={stats} index={2} count={9} still={still} shareUrl={shareUrl} />);
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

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
    for (const still of [true, false]) {
      it.each(WRAPPED_SLIDES)(`renders %s (${label}, ${still ? 'still' : 'animated'})`, kind => {
        const html = render(kind, stats, still);
        expect(html).toContain(`<div class="hcw" data-still="${still ? 1 : 0}" data-kind="${kind}">`);
        // the stage head: wordmark, kicker, slide mark
        expect(html).toContain('<span class="hcw-word">T</span>');
        expect(html).toContain('03/09');
        expect(html).not.toContain('undefined');
        expect(html).not.toContain('NaN');
        expect(html).not.toContain('null');
      });
    }
  }

  it('dropped the terrace card display, scarves, bunting and chants', () => {
    for (const kind of WRAPPED_SLIDES) {
      const html = render(kind, SAMPLE_WRAPPED);
      expect(html).not.toMatch(/hcw-(stand|card-row|scarf|bunting|tifo|chant|fringe)/);
    }
    expect(render('topSigning', SAMPLE_WRAPPED)).not.toContain('Menon! Menon!');
  });

  it('top signing is the sold ceremony: club field, "Sold to", white price band with the bids', () => {
    const html = render('topSigning', SAMPLE_WRAPPED);
    expect(html).toContain('hcw-field');
    expect(html).toContain('hcw-stripe');
    expect(html).toContain('Sold to');
    expect(html).toContain('Calicut Cobras');
    expect(html).toContain('hcw-price');
    expect(html).toContain('aria-label="480"');
    expect(html).toMatch(/>Bids<\/span><span class="hcw-price-side-num">19</);
    expect(html).toContain(SAMPLE_WRAPPED.topSigning!.player.photoUrl!.replace(/&/g, '&amp;'));
    // the field is the club colour
    expect(html).toContain(`background:${fillOf(SAMPLE_WRAPPED.topSigning!.team)}`);
  });

  it('drops the bid count when the top signing had no bids', () => {
    const zero = { ...SAMPLE_WRAPPED, topSigning: { ...SAMPLE_WRAPPED.topSigning!, bids: 0 } };
    expect(render('topSigning', zero)).not.toContain('hcw-price-side');
  });

  it('player stats sit on the hero band with the leader row and bid rows', () => {
    const html = render('mostCompetitive', SAMPLE_WRAPPED);
    expect(html).toContain('hcw-band');
    expect(html).toContain('aria-label="27"');
    expect(html).toContain('>Bids<');
    expect(html).toContain('6 clubs');
    expect(html).toContain('Kochi Tuskers');
    expect(count(html, /class="hcw-row /g)).toBe(2);
    expect(html).toContain('Opening bid');
    expect(html).toContain('>410<');
  });

  it('shows the unsold band when the most fought-over lot has no club', () => {
    const html = render('mostCompetitive', SPARSE);
    expect(html).toContain('Went unsold');
    expect(html).toContain('hcw-photo-dim');
    expect(html).toContain('background:#484642');
  });

  it('club stats: the club roundel, the band in its colour, purse cells', () => {
    const html = render('biggestSpender', SAMPLE_WRAPPED);
    expect(html).toContain('aria-label="990"');
    expect(html).toContain('hcw-purses');
    expect(html).toContain('>14%<');
    expect(html).toContain('>1,000<');
    expect(html).toContain('hcw-timebar');
    expect(render('biggestSpender', SPARSE)).not.toContain('hcw-timebar');
  });

  it('times use the stage timer face; the quickest sale uses its last-seconds box', () => {
    expect(render('longestLot', SAMPLE_WRAPPED)).toContain('<span class="hcw-timer-box">02:22</span>');
    const q = render('longestLot', QUICK);
    expect(q).toContain('Quickest sale');
    expect(q).toMatch(/hcw-timer[^"]*" data-warn=""/);
    expect(q).toContain('>00:16<');
    expect(clock(3725)).toBe('1:02:05');
    expect(clock(7)).toBe('00:07');
  });

  it('rivalry: two club bands with the red outbid tag between them', () => {
    const html = render('rivalry', SAMPLE_WRAPPED);
    expect(count(html, /class="hcw-band"/g)).toBe(2);
    expect(html).toContain('Outbid');
    expect(html).toContain('aria-label="17"');
    expect(html).toContain('>88<');
  });

  it('squads: the bid rows as a table, the top club lit, capped at 12', () => {
    const html = render('squads', SAMPLE_WRAPPED);
    expect(count(html, /class="hcw-trow hcw-a/g)).toBe(SAMPLE_WRAPPED.squads.length);
    expect(count(html, /data-lead=""/g)).toBe(1);
    expect(count(render('squads', MANY), /class="hcw-trow hcw-a/g)).toBe(12);
  });

  it('a logo is shown bare: no roundel, ring or plate around it', () => {
    const html = render('topSigning', SAMPLE_WRAPPED);
    const logo = SAMPLE_WRAPPED.topSigning!.team.logoUrl!.replace(/&/g, '&amp;');
    expect(html).toContain('data-logo=""');
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // the crest box holds only the <img>: no svg, circle, plate or ring
    expect(html).toMatch(new RegExp(`<span class="hcw-crest hcw-logo[^"]*" style="width:150px;height:150px[^"]*" data-logo=""><img src="${esc(logo)}" alt="" draggable="false" style="max-width:150px;max-height:150px"/></span>`));
    expect(render('squads', SAMPLE_WRAPPED)).toMatch(new RegExp(`data-logo=""><img src="${esc(logo)}"`));
  });

  it('falls back to monogram roundels and initials with no photo or badge', () => {
    const html = render('topSigning', SPARSE);
    expect(html).not.toContain('<img');
    expect(html).toContain('hcw-photo-none');
    expect(html).toContain('>KT</text>');
  });

  it('puts the share link on the outro', () => {
    expect(render('outro', SAMPLE_WRAPPED)).toContain('tourney.example/t/malabar-sevens/wrapped');
    expect(render('outro', SAMPLE_WRAPPED, true, '')).not.toContain('See yours');
  });

  it('summary: totals as purse cells, every headline stat as a row, the squads grid', () => {
    const html = render('summary', SAMPLE_WRAPPED);
    expect(html).toContain('Full-time stats');
    for (const t of summaryTotals(SAMPLE_WRAPPED)) expect(html).toContain(`>${t.value}<`);
    const cells = summaryCells(SAMPLE_WRAPPED);
    expect(cells).toHaveLength(9);
    expect(count(html, /class="hcw-sum-stat /g)).toBe(9);
    for (const c of cells) {
      expect(html).toContain(`>${c.label}<`);
      expect(html).toContain(`>${c.value}<`);
    }
    expect(count(html, /class="hcw-purse hcw-sum-sq"/g)).toBe(SAMPLE_WRAPPED.squads.length);
  });

  it('summary: many clubs fit with a "+N more" cell', () => {
    const html = render('summary', MANY);
    const { rows, more } = summarySquads(MANY, 8);
    expect(count(html, /class="hcw-purse hcw-sum-sq"/g)).toBe(rows.length);
    expect(html).toContain(`+ ${more} more clubs`);
  });

  it('summary: sparse stats render roomy rows and no squads grid', () => {
    const html = render('summary', SPARSE);
    expect(html).toContain('data-roomy="1"');
    expect(html).not.toContain('hcw-sum-grid');
  });

  it('hero numbers shrink to their width budget', () => {
    expect(digitsEm('1,250')).toBeCloseTo(4 * 0.6 + 0.28);
    expect(bigNumSize('480', 270, 700)).toBe(270);
    expect(bigNumSize('12,50,000', 270, 700)).toBeLessThan(170);
    expect(bigNumSize('+130', 270, 700)).toBeLessThanOrEqual(270);
  });

  it('stripe uses the second colour, white when it matches the fill', () => {
    expect(stripeOf(SAMPLE_WRAPPED.squads[1].team)).toBe('#111827');
    expect(stripeOf({ id: 'x', name: 'X', logoUrl: null, primary: '#123456', secondary: '#123456' })).toBe('#FFFFFF');
  });

  it('uses no export-unsafe CSS in the slide sheet, and entrances only run when not still', async () => {
    const fs = await import('node:fs');
    const css = fs.readFileSync(new URL('../wrapped.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/\b(filter|backdrop-filter|mix-blend-mode|mask|mask-image|perspective)\s*:/);
    expect(css).not.toMatch(/rotate[XY3]|translate3d|translateZ|matrix3d/);
    for (const m of css.matchAll(/^([^\n{]*)\{[^}]*animation:/gm)) expect(m[1]).toContain(".hcw[data-still='0']");
  });
});
