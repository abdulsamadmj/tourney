/**
 * Player match stats (src/lib/matchday/stats.ts): goals, assists, cards, appearances from lineups
 * or the team fallback, wins, leaderboards with shared ranks, a player's match lines, next match.
 */
import { describe, expect, it } from 'vitest';
import {
  appearances,
  cleanSheets,
  computePlayerStats,
  describeLine,
  keeperOf,
  leaderboard,
  matchWinner,
  nextMatchFor,
  parseLineupRow,
  playerMatchLines,
  rankOf,
  recentResultsFor,
  resultFor,
  type StatsEvent,
  type StatsLineup,
  type StatsMatch,
  type StatsMember,
} from '@/lib/matchday/stats';

const match = (id: string, over: Partial<StatsMatch> = {}): StatsMatch => ({
  id,
  status: 'completed',
  home_team_id: 'A',
  away_team_id: 'B',
  home_score: 0,
  away_score: 0,
  winner_team_id: null,
  ...over,
});

const members: StatsMember[] = [
  { player_id: 'a1', team_id: 'A' },
  { player_id: 'a2', team_id: 'A' },
  { player_id: 'a3', team_id: 'A' },
  { player_id: 'b1', team_id: 'B' },
  { player_id: 'b2', team_id: 'B' },
];

const ev = (match_id: string, kind: string, player_id: string | null, team_id: string | null, extra: Partial<StatsEvent> = {}): StatsEvent => ({
  match_id,
  kind,
  player_id,
  team_id,
  ...extra,
});

const by = (stats: ReturnType<typeof computePlayerStats>, id: string) => stats.find(s => s.player_id === id)!;

describe('computePlayerStats', () => {
  it('counts goals, penalties, assists, own goals and cards from completed and live matches only', () => {
    const matches = [
      match('m1', { home_score: 2, away_score: 1 }),
      match('m2', { status: 'live', home_score: 1, away_score: 0 }),
      match('m3', { status: 'scheduled' }),
    ];
    const events: StatsEvent[] = [
      ev('m1', 'goal', 'a1', 'A', { assist_player_id: 'a2', minute: 12 }),
      ev('m1', 'penalty_goal', 'a1', 'A', { minute: 40 }),
      ev('m1', 'own_goal', 'a3', 'B'),
      ev('m1', 'yellow_card', 'b1', 'B'),
      ev('m1', 'second_yellow', 'b1', 'B'),
      ev('m2', 'goal', 'a2', 'A', { assist_player_id: 'a1' }),
      ev('m2', 'red_card', 'b2', 'B'),
      // Not started: ignored.
      ev('m3', 'goal', 'a1', 'A'),
      // A shoot-out kick and unknown kinds are not goals.
      ev('m1', 'shootout_kick', 'a1', 'A'),
      ev('m1', 'corner', 'a1', 'A'),
    ];
    const stats = computePlayerStats({ matches, events, members });
    expect(by(stats, 'a1')).toMatchObject({ goals: 2, penalties_scored: 1, assists: 1, own_goals: 0 });
    expect(by(stats, 'a2')).toMatchObject({ goals: 1, assists: 1 });
    expect(by(stats, 'a3')).toMatchObject({ goals: 0, own_goals: 1 });
    expect(by(stats, 'b1')).toMatchObject({ yellow_cards: 2, red_cards: 1 });
    expect(by(stats, 'b2')).toMatchObject({ red_cards: 1 });
  });

  it('reads the 0001 event shape (event_type) as well', () => {
    const events: StatsEvent[] = [{ match_id: 'm1', event_type: 'goal', player_id: 'b1', team_id: 'B', assist_player_id: 'b2' }];
    const stats = computePlayerStats({ matches: [match('m1')], events, members });
    expect(by(stats, 'b1').goals).toBe(1);
    expect(by(stats, 'b2').assists).toBe(1);
  });

  it('without lineups: appearances are the team matches that started, wins those the team won', () => {
    const matches = [
      match('m1', { home_score: 2, away_score: 0 }),
      match('m2', { home_score: 1, away_score: 1 }),
      match('m3', { status: 'live' }),
      match('m4', { status: 'scheduled' }),
      match('m5', { home_team_id: 'C', away_team_id: 'B', home_score: 0, away_score: 3 }),
    ];
    const stats = computePlayerStats({ matches, events: [], members });
    expect(by(stats, 'a1')).toMatchObject({ matches: 3, starts: 0, wins: 1 });
    expect(by(stats, 'b1')).toMatchObject({ matches: 4, wins: 1 });
  });

  it('with lineups: starters start, a sub coming on appears, the bench and others do not; other teams fall back', () => {
    const matches = [match('m1', { home_score: 1, away_score: 0 })];
    const lineups = [{ match_id: 'm1', team_id: 'A', starters: [{ player_id: 'a1', x: 0.5, y: 0.5 } as { player_id: string }], bench: ['a2', 'a3'] }];
    const events = [ev('m1', 'substitution', 'a1', 'A', { player_in_id: 'a2' })];
    const stats = computePlayerStats({ matches, events, members, lineups });
    expect(by(stats, 'a1')).toMatchObject({ matches: 1, starts: 1, wins: 1 });
    expect(by(stats, 'a2')).toMatchObject({ matches: 1, starts: 0, wins: 1 });
    expect(by(stats, 'a3')).toMatchObject({ matches: 0, wins: 0 });
    // Team B has no lineup: its squad falls back to the team's matches.
    expect(by(stats, 'b1')).toMatchObject({ matches: 1, starts: 0, wins: 0 });
  });

  it('an event proves an appearance even when the player is missing from the lineup', () => {
    const matches = [match('m1', { home_score: 1 })];
    const lineups = [{ match_id: 'm1', team_id: 'A', starters: ['a1'], bench: [] }];
    const events = [ev('m1', 'goal', 'a3', 'A')];
    const stats = computePlayerStats({ matches, events, members, lineups });
    expect(by(stats, 'a3')).toMatchObject({ matches: 1, goals: 1, wins: 1, starts: 0 });
  });

  it('includes listed players with zeroes; a penalty shoot-out decides the winner of a draw', () => {
    const matches = [match('m1', { home_score: 1, away_score: 1, home_pens: 3, away_pens: 4 })];
    const stats = computePlayerStats({ matches, events: [], members, playerIds: ['pool'] });
    expect(by(stats, 'pool')).toMatchObject({ matches: 0, team_id: null, goals: 0 });
    expect(by(stats, 'b1').wins).toBe(1);
    expect(by(stats, 'a1').wins).toBe(0);
  });
});

describe('appearances', () => {
  it('a start beats a fallback for the same match', () => {
    const per = appearances({ matches: [match('m1')], events: [], members, lineups: [{ match_id: 'm1', team_id: 'A', starters: ['a1'] }] });
    expect(per.get('a1')?.get('m1')).toEqual({ how: 'start', team_id: 'A' });
    expect(per.get('a2')).toBeUndefined();
  });
});

describe('matchWinner / resultFor', () => {
  it('uses winner_team_id, then the score, then penalties; null while not completed', () => {
    expect(matchWinner(match('x', { winner_team_id: 'B', home_score: 3 }))).toBe('B');
    expect(matchWinner(match('x', { home_score: 0, away_score: 2 }))).toBe('B');
    expect(matchWinner(match('x', { home_score: 1, away_score: 1 }))).toBeNull();
    expect(matchWinner(match('x', { status: 'live', home_score: 3 }))).toBeNull();
    expect(resultFor('A', match('x', { home_score: 2 }))).toBe('W');
    expect(resultFor('B', match('x', { home_score: 2 }))).toBe('L');
    expect(resultFor('B', match('x'))).toBe('D');
  });
});

describe('leaderboard', () => {
  const s = (id: string, goals: number, assists = 0, matches = 1) => ({
    player_id: id,
    team_id: null,
    matches,
    starts: 0,
    goals,
    assists,
    own_goals: 0,
    penalties_scored: 0,
    yellow_cards: 0,
    red_cards: 0,
    wins: 0,
    clean_sheets: 0,
  });
  it('sorts by value, shares ranks on ties, skips zeroes', () => {
    const rows = leaderboard([s('a', 3), s('b', 5), s('c', 3), s('d', 0), s('e', 1)], 'goals');
    expect(rows.map(r => [r.stats.player_id, r.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
      ['e', 4],
    ]);
    expect(rankOf([s('a', 3), s('b', 5)], 'goals', 'a')).toBe(2);
    expect(rankOf([s('a', 3)], 'goals', 'zz')).toBeNull();
  });
  it('orders ties by assists then fewer matches', () => {
    const rows = leaderboard([s('a', 2, 0, 1), s('b', 2, 1, 3), s('c', 2, 1, 2)], 'goals');
    expect(rows.map(r => r.stats.player_id)).toEqual(['c', 'b', 'a']);
    expect(rows.every(r => r.rank === 1)).toBe(true);
    expect(leaderboard([s('a', 2), s('b', 1)], 'goals', 1)).toHaveLength(1);
  });
});

describe('playerMatchLines', () => {
  it('collects goals (with minutes), assists and cards per match', () => {
    const events = [
      ev('m1', 'goal', 'a1', 'A', { minute: 9 }),
      ev('m1', 'penalty_goal', 'a1', 'A', { minute: 70 }),
      ev('m1', 'goal', 'a2', 'A', { assist_player_id: 'a1' }),
      ev('m2', 'yellow_card', 'a1', 'A'),
      ev('m2', 'own_goal', 'a1', 'B'),
    ];
    const lines = playerMatchLines('a1', events);
    expect(lines.get('m1')).toMatchObject({ goals: 2, penalties: 1, assists: 1, goal_minutes: [9, 70] });
    expect(describeLine(lines.get('m1'))).toBe('2 goals · 1 assist');
    expect(describeLine(lines.get('m2'))).toBe('1 own goal · 1 yellow');
    expect(describeLine(undefined)).toBe('');
  });
});

describe('fixtures', () => {
  const ms = [
    match('m1', { status: 'scheduled', scheduled_at: '2026-12-10T10:00:00Z', match_number: 3 }),
    match('m2', { status: 'scheduled', scheduled_at: '2026-12-09T10:00:00Z', match_number: 4 }),
    match('m3', { status: 'scheduled', scheduled_at: null, match_number: 1 }),
    match('m4', { status: 'completed', scheduled_at: '2026-12-01T10:00:00Z', match_number: 1 }),
    match('m5', { status: 'completed', scheduled_at: '2026-12-02T10:00:00Z', match_number: 2 }),
    match('m6', { status: 'scheduled', home_team_id: 'C', away_team_id: 'D', scheduled_at: '2026-12-01T00:00:00Z' }),
  ];
  it('next match: live first, else the earliest kick-off, unscheduled last', () => {
    expect(nextMatchFor('A', ms)?.id).toBe('m2');
    expect(nextMatchFor('A', [...ms, match('m7', { status: 'live' })])?.id).toBe('m7');
    expect(nextMatchFor('A', ms.filter(m => m.scheduled_at))?.id).toBe('m2');
    expect(nextMatchFor(null, ms)).toBeNull();
    expect(nextMatchFor('Z', ms)).toBeNull();
  });
  it('recent results: completed, newest first', () => {
    expect(recentResultsFor('A', ms).map(m => m.id)).toEqual(['m5', 'm4']);
  });
});

describe('parseLineupRow', () => {
  it('reads JSON text or arrays, spots (keeping their depth) or ids; null without ids', () => {
    expect(parseLineupRow({ match_id: 'm', team_id: 't', starters: '[{"player_id":"p1","x":0.5,"y":0.2},"p2"]', bench: '["p3"]' })).toEqual({
      match_id: 'm',
      team_id: 't',
      starters: [{ player_id: 'p1', y: 0.2 }, 'p2'],
      bench: ['p3'],
    });
    expect(parseLineupRow({ match_id: 'm', team_id: 't', starters: 'not json' })?.starters).toEqual([]);
    expect(parseLineupRow({ team_id: 't' })).toBeNull();
  });
});

describe('clean sheets', () => {
  const positions = [
    { id: 'a1', position: 'GK' },
    { id: 'a2', position: 'DEF' },
    { id: 'a3', position: 'FWD' },
    { id: 'b1', position: 'GK' },
    { id: 'b2', position: 'MID' },
  ];
  const posOf = new Map(positions.map(p => [p.id, p.position]));
  const lineup = (matchId: string, teamId: string, starters: StatsLineup['starters']): StatsLineup => ({ match_id: matchId, team_id: teamId, starters });

  it("the keeper is the deepest starter in the goal area, else the starter registered as GK, else the squad's only GK", () => {
    // a3 (a forward) placed in goal keeps it, whatever the registered positions say.
    expect(keeperOf(lineup('m', 'A', [{ player_id: 'a1', y: 0.5 }, { player_id: 'a3', y: 0.92 }]), [], posOf)).toBe('a3');
    // Nobody in the goal area: the starter registered as GK.
    expect(keeperOf(lineup('m', 'A', [{ player_id: 'a1', y: 0.6 }, { player_id: 'a2', y: 0.4 }]), [], posOf)).toBe('a1');
    // Plain ids (older lineups): the starter registered as GK.
    expect(keeperOf(lineup('m', 'A', ['a2', 'a1']), [], posOf)).toBe('a1');
    // No lineup: the squad's only GK; none or several, nobody.
    expect(keeperOf(undefined, ['a1', 'a2'], posOf)).toBe('a1');
    expect(keeperOf(undefined, ['a2', 'a3'], posOf)).toBeNull();
    expect(keeperOf(undefined, ['a1', 'b1'], posOf)).toBeNull();
  });

  it('credits the keeper of each side that conceded nothing in a completed match', () => {
    const matches = [
      match('m1', { home_score: 2, away_score: 0 }), // A keep a clean sheet
      match('m2', { home_score: 0, away_score: 0 }), // both do
      match('m3', { home_score: 1, away_score: 1 }), // nobody
      match('m4', { status: 'live', home_score: 0, away_score: 0 }), // not finished
    ];
    const lineups = [lineup('m1', 'A', [{ player_id: 'a2', y: 0.92 }, { player_id: 'a1', y: 0.3 }])];
    expect(cleanSheets({ matches, events: [], members, lineups, positions })).toEqual([
      { match_id: 'm1', team_id: 'A', keeper_id: 'a2' },
      { match_id: 'm2', team_id: 'A', keeper_id: 'a1' },
      { match_id: 'm2', team_id: 'B', keeper_id: 'b1' },
    ]);
    const stats = computePlayerStats({ matches, events: [], members, lineups, positions });
    const cs = (id: string) => stats.find(s => s.player_id === id)?.clean_sheets;
    expect([cs('a1'), cs('a2'), cs('b1'), cs('b2')]).toEqual([1, 1, 1, 0]);
    expect(leaderboard(stats, 'clean_sheets').map(r => r.stats.player_id)).toHaveLength(3);
  });

  it('without positions or lineups, nobody is credited', () => {
    const stats = computePlayerStats({ matches: [match('m', { home_score: 1 })], events: [], members });
    expect(stats.every(s => s.clean_sheets === 0)).toBe(true);
  });
});
