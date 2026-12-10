import { describe, expect, it } from 'vitest';
import { addRally, newScore, type BadmintonScore, type Side } from '../badminton';
import { badmintonEntryStats, badmintonPlayerStats, byWins, type BadmintonStatsMatch } from '../badmintonStats';
import { categoryRounds, drawRoundOne, matchMinutes, positionOf, projectRounds, roundOf, roundOnePairs, scheduleSlots } from '../badmintonDraw';

/** A finished score from game scores ("11-7", "9-11"...). */
function scoreFrom(games: [number, number][], bestOf = 3, points = 11): BadmintonScore {
  let s = newScore({ best_of: bestOf, points_to_win: points }, 'home');
  for (const [h, a] of games) {
    // Alternate so nobody reaches the target early, then finish.
    const seq: Side[] = [];
    let hh = 0;
    let aa = 0;
    while (hh < h - 1 || aa < a - 1) {
      if (hh < h - 1) { seq.push('home'); hh++; }
      if (aa < a - 1) { seq.push('away'); aa++; }
    }
    if (h > a) { if (aa < a) seq.push('away'); seq.push('home'); }
    else { if (hh < h) seq.push('home'); seq.push('away'); }
    for (const side of seq) s = addRally(s, side).score;
  }
  return s;
}

const done = (id: string, home: string, away: string, score: BadmintonScore, category = 'MS'): BadmintonStatsMatch => {
  const g = score.games.filter(x => x.winner);
  const hw = g.filter(x => x.winner === 'home').length;
  const aw = g.length - hw;
  return { id, status: 'completed', home_team_id: home, away_team_id: away, home_score: hw, away_score: aw, winner_team_id: hw > aw ? home : away, category, score_detail: JSON.stringify(score) };
};

describe('badminton stats', () => {
  const s1 = scoreFrom([[11, 7], [9, 11], [11, 5]]);
  const s2 = scoreFrom([[11, 3]], 1);
  const matches: BadmintonStatsMatch[] = [
    done('m1', 'A', 'B', s1),
    done('m2', 'A', 'C', s2),
    // A bye and an unplayed match do not count.
    { id: 'm3', status: 'completed', home_team_id: 'D', away_team_id: null, home_score: 0, away_score: 0, winner_team_id: 'D' },
    { id: 'm4', status: 'scheduled', home_team_id: 'B', away_team_id: 'C', home_score: 0, away_score: 0 },
  ];

  it('checks the fixture scores', () => {
    expect(s1.games.map(g => `${g.home}-${g.away}`)).toEqual(['11-7', '9-11', '11-5']);
    expect(s1.winner).toBe('home');
  });

  it('counts played, won, lost, games and points per entry', () => {
    const e = badmintonEntryStats(matches);
    expect(e.get('A')).toEqual({ team_id: 'A', played: 2, won: 2, lost: 0, games_won: 3, games_lost: 1, points_won: 31 + 11, points_lost: 23 + 3 });
    expect(e.get('B')).toEqual({ team_id: 'B', played: 1, won: 0, lost: 1, games_won: 1, games_lost: 2, points_won: 23, points_lost: 31 });
    expect(e.has('D')).toBe(false);
  });

  it('adds up per player (doubles partners share the entry) and lists categories', () => {
    const p = badmintonPlayerStats({
      matches,
      members: [
        { player_id: 'p1', team_id: 'A' },
        { player_id: 'p2', team_id: 'A' },
        { player_id: 'p3', team_id: 'B' },
        { player_id: 'p4', team_id: 'X' },
      ],
      teams: [{ id: 'A', category: 'XD' }, { id: 'B', category: 'MS' }, { id: 'X', category: 'WS' }],
    });
    expect(p.get('p1')).toMatchObject({ played: 2, won: 2, categories: ['XD'] });
    expect(p.get('p2')).toEqual({ ...p.get('p1')!, player_id: 'p2' });
    expect(p.get('p4')).toMatchObject({ played: 0, won: 0, points_won: 0, categories: ['WS'] });
  });

  it('works without a rally score (games only) and from winner_team_id', () => {
    const e = badmintonEntryStats([{ id: 'x', status: 'completed', home_team_id: 'A', away_team_id: 'B', home_score: 0, away_score: 0, winner_team_id: 'B' }]);
    expect(e.get('B')).toMatchObject({ played: 1, won: 1, points_won: 0 });
    expect(e.get('A')).toMatchObject({ lost: 1 });
  });

  it('orders a leaderboard by wins, then points difference', () => {
    const z = { played: 1, lost: 0, games_won: 0, games_lost: 0 };
    const list = [
      { ...z, won: 1, points_won: 20, points_lost: 18 },
      { ...z, won: 2, points_won: 10, points_lost: 30 },
      { ...z, won: 1, points_won: 22, points_lost: 10 },
    ].sort(byWins);
    expect(list.map(l => l.points_won)).toEqual([10, 22, 20]);
  });
});

describe('badminton round 1 draw', () => {
  it('pairs in order, a bye for an odd count', () => {
    expect(roundOnePairs(['a', 'b', 'c', 'd', 'e'], 'as_entered')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', null],
    ]);
  });

  it('shuffles with the given random source and keeps every entry once', () => {
    let i = 0;
    const seq = [0.9, 0.1, 0.5, 0.3, 0.7];
    const pairs = roundOnePairs(['a', 'b', 'c', 'd'], 'shuffle', () => seq[i++ % seq.length]);
    expect(pairs.flat().sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('spaces matches by their length, one wave per court', () => {
    expect(matchMinutes({ best_of: 1, points_to_win: 11 })).toBe(10);
    expect(matchMinutes({ best_of: 3, points_to_win: 21 })).toBe(50);
    const start = new Date('2026-12-13T09:00:00.000Z');
    const s = scheduleSlots({ count: 3, courts: ['Court 1', 'Court 2'], start, minutes: 10 });
    expect(s).toEqual([
      { at: '2026-12-13T09:00:00.000Z', court: 'Court 1' },
      { at: '2026-12-13T09:00:00.000Z', court: 'Court 2' },
      { at: '2026-12-13T09:10:00.000Z', court: 'Court 1' },
    ]);
    const planned = scheduleSlots({ count: 2, courts: ['Court 1'], planned: [{ at: '2026-12-13T10:00:00.000Z', court: 'Court 2' }], start, minutes: 10 });
    expect(planned).toEqual([
      { at: '2026-12-13T10:00:00.000Z', court: 'Court 2' },
      { at: '2026-12-13T10:10:00.000Z', court: 'Court 1' },
    ]);
  });

  it('makes the round-1 rows: codes, stage, the bye through at once', () => {
    const rows = drawRoundOne({
      category: { id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false, rules: { best_of: 1, points_to_win: 11, cap: 15 }, format: 'lucky_loser' },
      entryIds: ['a', 'b', 'c'],
      order: 'as_entered',
      courts: ['Court 1', 'Court 2'],
      start: new Date('2026-12-13T09:00:00.000Z'),
    });
    expect(rows.map(r => [r.code, r.stage, r.status, r.winner_team_id, r.venue])).toEqual([
      ['MS-R1-1', 'semi_final', 'scheduled', null, 'Court 1'],
      ['MS-R1-2', 'semi_final', 'completed', 'c', ''],
    ]);
  });

  it('projects the rounds still to come (the lucky loser evens an odd round)', () => {
    expect(projectRounds(3)).toEqual([2, 1]);
    expect(projectRounds(4)).toEqual([2, 1]);
    expect(projectRounds(5)).toEqual([3, 2, 1]);
    expect(projectRounds(1)).toEqual([]);
  });

  it('groups a category by round in bracket order', () => {
    const m = (id: string, code: string, n: number) => ({ id, code, category: 'MS', match_number: n, home_team_id: 'x', away_team_id: 'y' });
    const rounds = categoryRounds([m('3', 'MS-R2-1', 3), m('2', 'MS-R1-2', 1), m('1', 'MS-R1-1', 2), { ...m('9', 'WS-R1-1', 9), category: 'WS' }], 'MS');
    expect(rounds.map(r => [r.round, r.title, r.matches.map(x => x.id)])).toEqual([
      [1, 'Semi-finals', ['1', '2']],
      [2, 'Final', ['3']],
    ]);
    expect(roundOf({ round: null, code: 'XD-R3-2' })).toBe(3);
    expect(positionOf({ code: 'XD-R3-2', match_number: 7 })).toBe(1);
  });
});
