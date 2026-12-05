import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from '../../../../wrapped/contract';
import { pitWallWrapped } from '../index';
import { LOCAL_SAMPLE, edgy, sparse } from '../../../solari/wrapped/__tests__/localSample';
import { SAMPLE_WRAPPED } from '../../../../wrapped/sample';
import { summaryCells } from '../../../../wrapped/slides';
import { splitValue } from '../summary';

const render = (kind: WrappedSlideKind, stats: WrappedStats, still: boolean) =>
  renderToStaticMarkup(<pitWallWrapped.Slide kind={kind} stats={stats} index={0} count={9} still={still} shareUrl="https://tourney.example/t/ssl-2026/wrapped" />);

describe('Pit Wall Wrapped skin', () => {
  for (const kind of WRAPPED_SLIDES) {
    it(`renders ${kind} still and animated`, () => {
      const still = render(kind, LOCAL_SAMPLE, true);
      expect(still).toContain('class="pww"');
      expect(still).not.toContain('data-anim'); // still: no entrance motion
      expect(render(kind, LOCAL_SAMPLE, false)).toContain('class="pww"');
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

  it('puts the top signing on pole with its price', () => {
    const html = render('topSigning', LOCAL_SAMPLE, true);
    expect(html).toContain('Pole position');
    expect(html).toContain('P1');
    expect(html).toContain('aria-label="12,500"');
    expect(html).toContain('VALIYAPARAMBIL');
  });

  it('shows the quickest sale as the fastest lap on the longest-stint slide', () => {
    const html = render('longestLot', LOCAL_SAMPLE, true);
    expect(html).toContain('aria-label="4:12"');
    expect(html).toContain('Fastest lap');
    expect(html).toContain('0:07');
    expect(render('longestLot', edgy(), true)).not.toContain('Fastest lap');
  });

  it('classifies squads with gaps to the leader, capped at 12', () => {
    const html = render('squads', LOCAL_SAMPLE, true);
    expect(html).toContain('Leader');
    expect(html).toContain('+4,750');
    const many = render('squads', edgy(), true);
    expect(many.match(/pww-trow/g)?.length).toBe(12);
    expect(many).toContain('+4 more teams');
  });

  it('lights all five start lights on the intro', () => {
    expect(render('intro', LOCAL_SAMPLE, true).match(/class="pww-bulb" data-on=""/g)?.length).toBe(10);
  });

  it('summary: shows all nine records with their numbers on the race report', () => {
    const html = render('summary', LOCAL_SAMPLE, true);
    const cells = summaryCells(LOCAL_SAMPLE);
    expect(cells).toHaveLength(9);
    for (const c of cells) {
      const [value, unit] = splitValue(c.value);
      expect((unit ? `${value} ${unit}` : value).toLowerCase()).toBe(c.value.toLowerCase()); // the number is kept as given
      expect(html).toContain(`>${c.label}<`);
      expect(html).toContain(`aria-label="${value}"`);
    }
    expect(html).toContain('Race report');
    expect(html.match(/pww-trow/g)?.length).toBe(LOCAL_SAMPLE.squads.length);
    for (const data of [LOCAL_SAMPLE, SAMPLE_WRAPPED, edgy(), sparse()]) expect(render('summary', data, true)).not.toMatch(/undefined|NaN/);
  });

  it('summary: caps the classification with a "+N more teams" line', () => {
    const html = render('summary', edgy(), true);
    const shown = html.match(/pww-trow/g)?.length ?? 0;
    const more = Number(/\+(\d+) more teams/.exec(html)?.[1]);
    expect(shown).toBeGreaterThan(3);
    expect(shown + more).toBe(16);
  });

  it('summary: a sparse auction renders without crashing', () => {
    const html = render('summary', sparse(), true);
    expect(html).toContain('No classified finishers');
    expect(html).not.toContain('pww-sum-grid');
    expect(() => render('summary', sparse(), false)).not.toThrow();
  });
});
