import { describe, expect, it } from 'vitest';
import { fixturePages } from '@/features/fixtures/exportImages';
import type { FormatMatch } from '@/features/tournament/bracket/labels';

const match = (i: number, stage: string, round: number | null, code: string): FormatMatch =>
  ({ id: `m${i}`, match_number: i, stage, round, code, status: 'scheduled', scheduled_at: new Date(Date.UTC(2026, 11, 13, 12, 30 + i * 15)).toISOString(), venue: 'Turf 1', home_team_id: null, away_team_id: null }) as unknown as FormatMatch;

/** The owner's evening: 12 group matches over 3 rounds, SF1, SF2, losers' final, final. */
const owner = [
  ...Array.from({ length: 12 }, (_, i) => match(i + 1, 'group', Math.floor(i / 4) + 1, `G-${i % 2 ? 'B' : 'A'}-${Math.floor(i / 2) + 1}`)),
  match(13, 'semi_final', 2, 'SF1'),
  match(14, 'semi_final', 2, 'SF2'),
  match(15, 'third_place', 3, '3P'),
  match(16, 'final', 3, 'F'),
];

describe('fixtures export pages (Instagram portrait)', () => {
  it('every match once, in order, on two pages; a heading never ends a page', () => {
    const pages = fixturePages(owner);
    expect(pages).toHaveLength(2);
    const codes = pages.flat().flatMap(it => (it.kind === 'match' ? [it.match.code] : []));
    expect(codes).toEqual(owner.map(m => m.code));
    for (const p of pages) {
      expect(p[0].kind).toBe('heading');
      expect(p[p.length - 1].kind).toBe('match');
    }
    expect(pages.flat().filter(it => it.kind === 'heading').map(it => (it as { text: string }).text)).toContain('Final');
    // The 12 group matches on the first image, the knockouts on the second.
    expect(pages[0].filter(it => it.kind === 'match')).toHaveLength(12);
    expect(pages[1].flatMap(it => (it.kind === 'match' ? [it.match.code] : []))).toEqual(['SF1', 'SF2', '3P', 'F']);
  });

  it('a section split across pages repeats its heading', () => {
    const pages = fixturePages(owner, false, 54 + 65 * 3);
    expect(pages[1][0]).toEqual({ kind: 'heading', text: expect.stringMatching(/\(cont\.\)$/) });
    expect(pages.flat().filter(it => it.kind === 'match')).toHaveLength(16);
  });

  it('no matches: no pages', () => {
    expect(fixturePages([])).toEqual([]);
  });
});
