import { describe, expect, it } from 'vitest';
import { badmintonExportRows, badmintonExportSections } from '@/features/badminton/fixtureImages';
import { paginate } from '@/features/fixtures/exportImages';
import { badmintonSettings } from '@/lib/sport/badminton';
import type { Match, Team } from '@/types/database.types';

const settings = badmintonSettings({
  badminton: {
    categories: [
      { id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false },
      { id: 'XD', name: 'Mixed Doubles', kind: 'XD', doubles: true },
    ],
    courts: ['Court 1', 'Court 2'],
  },
});

const match = (i: number, category: string, round: number, extra: Partial<Match> = {}): Match =>
  ({
    id: `m${i}`,
    match_number: i,
    category,
    round,
    code: `${category}-R${round}-${i}`,
    status: 'scheduled',
    scheduled_at: new Date(Date.UTC(2026, 11, 13, 3, 30 + i * 10)).toISOString(),
    venue: `Court ${(i % 2) + 1}`,
    home_team_id: `h${i}`,
    away_team_id: `a${i}`,
    ...extra,
  }) as unknown as Match;

const label = (m: Match) => `Round ${m.round}`;

describe('badminton fixtures export', () => {
  it('the matches to play, by category and round; byes and played matches left out', () => {
    const ms = [
      match(1, 'XD', 1),
      match(2, 'MS', 1, { status: 'completed' }),
      match(3, 'MS', 2),
      match(4, 'MS', 1),
      match(5, 'MS', 1, { away_team_id: null }),
    ];
    const secs = badmintonExportSections(ms, settings, label);
    expect(secs.map(s => [s.title, s.matches.map(m => m.id)])).toEqual([
      ["Men's Singles · Round 1", ['m4']],
      ["Men's Singles · Round 2", ['m3']],
      ['Mixed Doubles · Round 1', ['m1']],
    ]);
    expect(paginate(secs).flat().filter(it => it.kind === 'heading')).toHaveLength(3);
  });

  it('everything played: the whole draw', () => {
    const ms = [match(1, 'MS', 1, { status: 'completed' }), match(2, 'MS', 1, { status: 'completed' })];
    expect(badmintonExportSections(ms, settings, label).flatMap(s => s.matches)).toHaveLength(2);
  });

  it('a side is its players, one per line; to be decided when empty', () => {
    const pair = { id: 'h1', name: 'A / B', members: [{ player_id: 'p1', player: { id: 'p1', full_name: 'Asha' } }, { player_id: 'p2', player: { id: 'p2', full_name: 'Bilal' } }] } as unknown as Team;
    const rows = badmintonExportRows(new Map([['h1', pair]]));
    const m = match(1, 'XD', 1);
    expect(rows.side(m, 'home')).toEqual(['Asha', 'Bilal']);
    expect(rows.side(m, 'away')).toEqual([]);
    expect(rows.sub(m)).toBe('Court 2');
  });
});
