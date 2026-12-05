import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '../../../../wrapped/contract';
import { solariWrapped } from '../index';
import { LOCAL_SAMPLE, edgy, sparse } from './localSample';
import { SAMPLE_WRAPPED } from '../../../../wrapped/sample';
import { summaryCells } from '../../../../wrapped/slides';

const render = (kind: WrappedSlideKind, stats: WrappedStats, still: boolean) =>
  renderToStaticMarkup(<solariWrapped.Slide kind={kind} stats={stats} index={2} count={11} still={still} shareUrl="https://tourney.example/t/ssl-2026/wrapped" />);

describe('Solari Wrapped skin', () => {
  for (const kind of WRAPPED_SLIDES) {
    it(`renders ${kind} still and animated`, () => {
      const html = render(kind, LOCAL_SAMPLE, true);
      expect(html).toContain('class="sfw"');
      expect(html).not.toContain('data-anim'); // still: no entrance motion
      expect(html).not.toContain('sfw-fall');
      expect(render(kind, LOCAL_SAMPLE, false)).toContain('class="sfw"');
    });
    it(`renders ${kind} with null-safe fields`, () => {
      expect(() => render(kind, edgy(), true)).not.toThrow();
      expect(() => render(kind, sparse(), true)).not.toThrow();
      expect(() => render(kind, sparse(), false)).not.toThrow();
    });
    it(`renders ${kind} from the shared sample`, () => {
      expect(render(kind, SAMPLE_WRAPPED, true).length).toBeGreaterThan(200);
    });
  }

  it('lands every flap on its final character when still', () => {
    const html = render('topSigning', LOCAL_SAMPLE, true);
    expect(html).toContain('aria-label="RECORD FARE"');
    expect(html).toContain('aria-label="12,500"');
    expect(html).toContain('aria-label="Muhammed Anas Valiyaparambil"');
    // the price tiles read 1 2 , 5 0 0 in order
    const priceRow = html.slice(html.indexOf('aria-label="12,500"'));
    const glyphs = [...priceRow.matchAll(/class="sfw-h sfw-t"[^>]*><span class="sfw-g">(.)<\/span>/g)].slice(0, 6).map(m => m[1]);
    expect(glyphs.join('')).toBe('12,500');
  });

  it('shows the departures table capped at 12 rows with a remainder line', () => {
    const html = render('squads', edgy(), true);
    expect(html.match(/class="sfw-tr"/g)?.length).toBe(12);
    expect(html).toContain('4 more clubs');
  });

  it('marks a lot with no buyer as NO SALE', () => {
    expect(render('mostCompetitive', edgy(), true)).toContain('aria-label="No sale"');
  });

  it('summary: shows all nine records with their numbers on one board', () => {
    const html = render('summary', LOCAL_SAMPLE, true);
    const cells = summaryCells(LOCAL_SAMPLE);
    expect(cells).toHaveLength(9);
    for (const c of cells) {
      expect(html).toContain(`>${c.label}<`);
      expect(html).toContain(`aria-label="${c.value}"`);
    }
    expect(html).toContain('aria-label="FULL TIMETABLE"');
    expect(html).toContain('aria-label="52,000 tokens"'); // departures table
    for (const data of [LOCAL_SAMPLE, SAMPLE_WRAPPED, edgy(), sparse()]) expect(render('summary', data, true)).not.toMatch(/undefined|NaN/);
  });

  it('summary: caps the departures table with a "+N more clubs" line', () => {
    const html = render('summary', edgy(), true);
    const shown = html.match(/aria-label="[\d,]+ tokens"/g)?.length ?? 0;
    const more = Number(/\+ (\d+) more clubs/.exec(html)?.[1]);
    expect(shown).toBeGreaterThan(3);
    expect(shown + more).toBe(16);
  });

  it('summary: a sparse auction renders an empty board without crashing', () => {
    const html = render('summary', sparse(), true);
    expect(html).toContain('No departures today');
    expect(html).not.toContain('sfw-sum-rec');
    expect(() => render('summary', sparse(), false)).not.toThrow();
  });
});
