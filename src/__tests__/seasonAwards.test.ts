/**
 * Season awards (src/lib/tournament/awards.ts): suggestions from the stats, the stat lines, and the
 * cleaning that keeps what is stored in extra_settings small and well-formed.
 */
import { describe, expect, it } from 'vitest';
import type { PlayerStats } from '@/lib/matchday/contract';
import { MAX_AWARDS, MAX_TITLE, awardsOf, cleanAwards, leaderOn, statLine, suggestedAwards } from '@/lib/tournament/awards';

const s = (id: string, over: Partial<PlayerStats> = {}): PlayerStats => ({
  player_id: id,
  team_id: 'T',
  matches: 3,
  starts: 3,
  goals: 0,
  assists: 0,
  own_goals: 0,
  penalties_scored: 0,
  yellow_cards: 0,
  red_cards: 0,
  wins: 0,
  clean_sheets: 0,
  ...over,
});

const stats = [
  s('striker', { goals: 7, assists: 1 }),
  s('maker', { goals: 2, assists: 6 }),
  s('keeper', { clean_sheets: 3 }),
  s('allround', { goals: 5, assists: 4 }),
];

describe('season awards', () => {
  it('suggests the stats leaders: goals + assists, goals, assists, clean sheets', () => {
    expect(suggestedAwards(stats).map(a => [a.title, a.player_id, a.stat])).toEqual([
      ['Player of the Tournament', 'allround', 'goal_involvements'],
      ['Golden Boot', 'striker', 'goals'],
      ['Playmaker', 'maker', 'assists'],
      ['Golden Glove', 'keeper', 'clean_sheets'],
    ]);
    // Nobody has any: no winner suggested.
    expect(suggestedAwards([s('a'), s('b')]).every(a => a.player_id === null)).toBe(true);
    expect(leaderOn([], 'goals')).toBeNull();
  });

  it('reads the stat behind an award as a line', () => {
    expect(statLine(stats[0], 'goals')).toBe('7 goals');
    expect(statLine(stats[2], 'clean_sheets')).toBe('3 clean sheets');
    expect(statLine(s('x', { goals: 1 }), 'goal_involvements')).toBe('1 goal + assist');
    expect(statLine(stats[0], null)).toBe('');
    expect(statLine(stats[2], 'goals')).toBe('');
  });

  it('cleans what is stored: short trimmed text, known stats, unique ids, at most MAX_AWARDS, untitled dropped', () => {
    const many = Array.from({ length: MAX_AWARDS + 3 }, (_, i) => ({ id: 'dup', title: `Award ${i}`, player_id: 'p', stat: 'goals' }));
    const out = cleanAwards({ published: true, published_at: '2026-12-14T08:00:00Z', items: many });
    expect(out.items).toHaveLength(MAX_AWARDS);
    expect(new Set(out.items.map(a => a.id)).size).toBe(MAX_AWARDS);
    const one = cleanAwards({ items: [{ id: 'x', title: `  ${'L'.repeat(80)}  `, player_id: '', stat: 'rating', note: '  well   played ', extra: 1 }, { title: '   ' }] });
    expect(one).toEqual({ published: false, published_at: null, items: [{ id: 'x', title: 'L'.repeat(MAX_TITLE), player_id: null, stat: null, note: 'well played' }] });
    expect(cleanAwards('nope')).toEqual({ published: false, published_at: null, items: [] });
  });

  it('reads the awards from the settings (none when absent)', () => {
    expect(awardsOf({ extra_settings: { awards: { published: true, items: [{ id: 'b', title: 'Golden Boot', player_id: 'p1', stat: 'goals' }] } } }).items[0].player_id).toBe('p1');
    expect(awardsOf({ extra_settings: { theme: 'tinker' } }).items).toEqual([]);
    expect(awardsOf(null).published).toBe(false);
  });
});
