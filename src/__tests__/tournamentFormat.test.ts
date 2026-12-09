import { describe, expect, it } from 'vitest';
import {
  OWNER_FORMAT,
  autoGroupPicks,
  boardGroups,
  computeStandings,
  drawOp,
  finalizeOutcome,
  formatProblems,
  generateGroupFixtures,
  generateKnockoutMatches,
  groupSizes,
  groupsFromDraw,
  isForced,
  isKnockoutForced,
  mergeStoredFormat,
  nextGroupPick,
  nextKnockoutPick,
  parseStoredFormat,
  planFormatSave,
  presetKnockoutFill,
  presetPairsProblem,
  previewGroupPick,
  previewKnockoutPick,
  qualifiersFromStandings,
  rankTeams,
  resolveFormat,
  restViolations,
  roundRobinRounds,
  scheduleStart,
  seededRng,
  stageAfterFinalize,
  startGroupDraw,
  startKnockoutDraw,
  undoGroupPick,
  undoKnockoutPick,
  autoKnockoutPicks,
  buildLiveData,
  type FlowChange,
  type FlowData,
  type FlowMatch,
  type FormatConfig,
  type GroupDrawState,
  type KnockoutDrawState,
  type NewMatch,
  type Qualifier,
  type StandingsMatch,
  type TournamentFlow,
} from '@/lib/tournament/format';

const teams = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, spend: (n - i) * 100 }));
const fmt = (over: Partial<FormatConfig> = {}): FormatConfig => resolveFormat(over);
const done = (home: string, away: string, hs: number, as: number, group_id: string | null = null): StandingsMatch => ({
  group_id,
  stage: 'group',
  status: 'completed',
  home_team_id: home,
  away_team_id: away,
  home_score: hs,
  away_score: as,
});

describe('format resolution and validation', () => {
  it('merges the stored partial format over OWNER_FORMAT, points from the settings columns', () => {
    expect(resolveFormat()).toEqual({ ...OWNER_FORMAT, tiebreakers: [...OWNER_FORMAT.tiebreakers] });
    const f = resolveFormat({ groups: 4, schedule: { pitches: 2 } as FormatConfig['schedule'] }, { points_win: 2, points_draw: 1, points_loss: 0 });
    expect(f.groups).toBe(4);
    expect(f.schedule).toEqual({ ...OWNER_FORMAT.schedule, pitches: 2 });
    expect(f.points).toEqual({ win: 2, draw: 1, loss: 0 });
    // A stored points object wins over the columns.
    expect(resolveFormat({ points: { win: 3, draw: 1, loss: 0 } }, { points_win: 2 }).points.win).toBe(3);
    // Junk in the stored format is ignored, never thrown.
    expect(resolveFormat({ groups: 'x' as unknown as number, nope: 1 } as never).groups).toBe(2);
  });

  it('parses strictly: unknown keys, bad ranges, duplicate tiebreakers', () => {
    expect(parseStoredFormat({ groups: 2, advancePerGroup: 2 }).ok).toBe(true);
    expect(parseStoredFormat({ groups: 0 })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ colour: 'red' })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ tiebreakers: ['points', 'points'] })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ points: { win: 1, draw: 3, loss: 0 } })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ schedule: { pitches: 9 } })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ schedule: { start: '2026-12-20T09:00', utcOffsetMinutes: 330 } })).toMatchObject({ ok: true });
    expect(parseStoredFormat({ manualPots: [['a'], ['a']] })).toMatchObject({ ok: false });
    expect(parseStoredFormat('x')).toMatchObject({ ok: false });
  });

  it('team-count rules: 2 per group, advance <= the smallest group', () => {
    expect(formatProblems(OWNER_FORMAT, 8)).toEqual([]);
    expect(formatProblems(OWNER_FORMAT, 3).join(' ')).toMatch(/at least 4 teams/);
    expect(formatProblems(fmt({ advancePerGroup: 4 }), 7).join(' ')).toMatch(/smallest group/);
    expect(formatProblems(fmt({ groups: 1, advancePerGroup: 1 })).join(' ')).toMatch(/At least 2 teams must qualify/);
    expect(formatProblems(fmt({ type: 'league' }), 2)).toEqual([]);
  });

  it('merge patch: null removes, nested objects merge, arrays replace', () => {
    expect(mergeStoredFormat({ groups: 2, schedule: { pitches: 1, matchMinutes: 20 } as FormatConfig['schedule'] }, { groups: null, schedule: { pitches: 2 }, tiebreakers: ['points'] })).toEqual({
      schedule: { pitches: 2, matchMinutes: 20 },
      tiebreakers: ['points'],
    });
  });

  it('first kick-off: schedule.start, else tournament date + start time, local at utcOffsetMinutes', () => {
    expect(scheduleStart(fmt({ schedule: { ...OWNER_FORMAT.schedule, start: '2026-12-20T10:30', utcOffsetMinutes: 330 } })).toISOString()).toBe('2026-12-20T05:00:00.000Z');
    expect(scheduleStart(OWNER_FORMAT, { tournament_date: '2026-12-21', start_time: '08:15:00' }).toISOString()).toBe('2026-12-21T08:15:00.000Z');
    expect(scheduleStart(OWNER_FORMAT, { tournament_date: '2026-12-21', start_time: null }).toISOString()).toBe('2026-12-21T09:00:00.000Z');
  });

  it('group sizes differ by at most one', () => {
    expect(groupSizes(8, 2)).toEqual([4, 4]);
    expect(groupSizes(7, 2)).toEqual([4, 3]);
    expect(groupSizes(9, 2)).toEqual([5, 4]);
    expect(groupSizes(10, 3)).toEqual([4, 3, 3]);
  });
});

describe('group draw', () => {
  it('random seeding: one pot, groups take turns A, B, A, B, positions drawn, the last ball forced', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = seededRng(seed);
      let s = startGroupDraw(teams(8), OWNER_FORMAT, rng);
      expect(s.pots).toHaveLength(1);
      const order: string[] = [];
      while (!s.done) {
        const forced = isForced(s);
        const r = nextGroupPick(s, rng, { at: 'now', by: 'admin' });
        expect(!!r.pick.forced).toBe(forced);
        order.push(r.pick.group_name);
        s = r.state;
      }
      expect(order).toEqual(['A', 'B', 'A', 'B', 'A', 'B', 'A', 'B']);
      expect(s.picks[7].forced).toBe(true);
      expect(s.picks.slice(0, 7).some(p => p.forced)).toBe(false);
      for (const g of groupsFromDraw(s)) expect(g.teams.map(t => t.position)).toEqual([1, 2, 3, 4]);
      expect(new Set(s.picks.map(p => p.team_id)).size).toBe(8);
    }
  });

  it('every position is reachable (positions are drawn, not assigned in order)', () => {
    const firstPositions = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const rng = seededRng(seed);
      firstPositions.add(nextGroupPick(startGroupDraw(teams(8), OWNER_FORMAT, rng), rng).pick.position);
    }
    expect([...firstPositions].sort()).toEqual([1, 2, 3, 4]);
  });

  it('auction_spend seeding: pots of `groups` by spend, pot 1 takes position 1, each pot gives one team per group', () => {
    const rng = seededRng(7);
    const f = fmt({ seeding: 'auction_spend' });
    let s = startGroupDraw(teams(8), f, rng);
    expect(s.pots).toEqual([['t1', 't2'], ['t3', 't4'], ['t5', 't6'], ['t7', 't8']]);
    ({ state: s } = autoGroupPicks(s, rng, { startAt: 0, stepMs: 4000 }));
    const groups = groupsFromDraw(s);
    for (const g of groups) {
      const pots = s.picks.filter(p => p.group_id === g.id).map(p => p.pot).sort();
      expect(pots).toEqual([1, 2, 3, 4]);
      expect(s.picks.find(p => p.group_id === g.id && p.pot === 1)!.position).toBe(1);
    }
    // Last ball of every pot is forced.
    expect(s.picks.filter(p => p.forced).map(p => p.pot)).toEqual([1, 2, 3, 4]);
    // draw_auto timestamps the picks a beat apart.
    expect(s.picks.map(p => p.at)).toEqual(Array.from({ length: 8 }, (_, i) => new Date(i * 4000).toISOString()));
  });

  it('manual seeding: the given pots, teams not listed in a last pot', () => {
    const s = startGroupDraw(teams(5), fmt({ seeding: 'manual', manualPots: [['t3', 't1'], ['t2', 'ghost']] }), seededRng(1));
    expect(s.pots).toEqual([['t3', 't1'], ['t2'], ['t4', 't5']]);
  });

  it('uneven team counts: 7 and 9 teams, groups differ by one, the first group is the bigger one', () => {
    for (const n of [7, 9]) {
      for (const seeding of ['random', 'auction_spend'] as const) {
        const rng = seededRng(n * 11);
        const { state } = autoGroupPicks(startGroupDraw(teams(n), fmt({ seeding }), rng), rng, { startAt: 0, stepMs: 1 });
        const sizes = groupsFromDraw(state).map(g => g.teams.length);
        expect(sizes).toEqual(groupSizes(n, 2));
        for (const g of groupsFromDraw(state)) expect(g.teams.map(t => t.position)).toEqual(Array.from({ length: g.teams.length }, (_, i) => i + 1));
      }
    }
  });

  it('undo puts the team back in its pot and the turn back to its group', () => {
    const rng = seededRng(3);
    let s = startGroupDraw(teams(8), OWNER_FORMAT, rng);
    s = nextGroupPick(s, rng).state;
    const before = s;
    const r = nextGroupPick(s, rng);
    const u = undoGroupPick(r.state);
    expect(u.undone).toEqual(r.pick);
    expect(u.state.picks).toEqual(before.picks);
    expect(u.state.next_group_index).toBe(1);
    expect([...u.state.pots[0]].sort()).toEqual([...before.pots[0]].sort());
    expect(() => undoGroupPick(startGroupDraw(teams(2), OWNER_FORMAT, rng))).toThrow();
  });

  it('preview: pot, group whose turn it is, positions; done at the end', () => {
    const s = startGroupDraw(teams(4), fmt({ seeding: 'auction_spend' }), seededRng(1));
    expect(previewGroupPick(s)).toMatchObject({ done: false, pot: 1, group: { name: 'A' }, positions: [1], forced: false });
    const { state } = autoGroupPicks(s, seededRng(1), { startAt: 0, stepMs: 1 });
    expect(previewGroupPick(state).done).toBe(true);
    expect(() => nextGroupPick(state, seededRng(1))).toThrow();
  });
});

describe('round robin and schedule', () => {
  it('circle method: 4 teams, 3 matchdays, everybody meets once; odd counts rest one per matchday', () => {
    expect(roundRobinRounds(4)).toEqual([
      [[1, 4], [2, 3]],
      [[3, 1], [4, 2]],
      [[1, 2], [3, 4]],
    ]);
    for (const n of [3, 5, 6]) {
      const rounds = roundRobinRounds(n);
      const pairs = rounds.flat().map(([a, b]) => [a, b].sort().join('-'));
      expect(new Set(pairs).size).toBe((n * (n - 1)) / 2);
      expect(rounds).toHaveLength(n % 2 ? n : n - 1);
    }
    const two = roundRobinRounds(4, 2);
    expect(two).toHaveLength(6);
    expect(two[3]).toEqual([[4, 1], [3, 2]]);
  });

  const drawn8 = (seed = 5) => {
    const rng = seededRng(seed);
    return groupsFromDraw(autoGroupPicks(startGroupDraw(teams(8), OWNER_FORMAT, rng), rng, { startAt: 0, stepMs: 1 }).state);
  };

  it('owner format: 12 group matches on 1 pitch, nobody back to back, A/B interleaved, 30-minute slots', () => {
    const start = new Date('2026-12-20T09:00:00Z');
    const m = generateGroupFixtures(drawn8(), OWNER_FORMAT, start);
    expect(m).toHaveLength(12);
    expect(m.map(x => x.code.slice(0, 3))).toEqual(['G-A', 'G-B', 'G-A', 'G-B', 'G-A', 'G-B', 'G-A', 'G-B', 'G-A', 'G-B', 'G-A', 'G-B']);
    expect(restViolations(m.map(x => ({ teams: [x.home_team_id!, x.away_team_id!] })), m, 1)).toBe(0);
    expect(m.map(x => x.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(m[1].scheduled_at).toBe('2026-12-20T09:30:00.000Z');
    expect(m.every(x => x.venue === 'Turf 1' && x.stage === 'group')).toBe(true);
    expect(m.map(x => x.match_number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(new Set(m.map(x => x.code)).size).toBe(12);
    expect(m.filter(x => x.code.startsWith('G-A')).map(x => x.round)).toEqual([1, 1, 2, 2, 3, 3]);
    // Each pair meets once.
    const pairs = m.map(x => [x.home_team_id, x.away_team_id].sort().join('-'));
    expect(new Set(pairs).size).toBe(12);
  });

  it('two pitches: two matches per slot, still nobody back to back, pitch names as venues', () => {
    const f = fmt({ schedule: { ...OWNER_FORMAT.schedule, pitches: 2, pitchNames: ['North', 'South'] } });
    const m = generateGroupFixtures(drawn8(), f, new Date('2026-12-20T09:00:00Z'));
    expect(Math.max(...m.map(x => x.slot)) + 1).toBe(6);
    expect(restViolations(m.map(x => ({ teams: [x.home_team_id!, x.away_team_id!] })), m, 1)).toBe(0);
    expect(new Set(m.map(x => x.venue))).toEqual(new Set(['North', 'South']));
    for (let s = 0; s < 6; s++) {
      const slot = m.filter(x => x.slot === s);
      expect(slot).toHaveLength(2);
      expect(new Set(slot.flatMap(x => [x.home_team_id, x.away_team_id])).size).toBe(4);
    }
  });

  it('a single group of 4 on one pitch cannot avoid back to back: it still schedules every match', () => {
    const g = [{ id: 'L', name: 'League', teams: teams(4).map((t, i) => ({ team_id: t.id, position: i + 1 })) }];
    const m = generateGroupFixtures(g, fmt({ type: 'league' }), new Date(0), { league: true });
    expect(m.map(x => x.code)).toEqual(expect.arrayContaining(['L-1', 'L-6']));
    expect(m).toHaveLength(6);
  });
});

describe('standings and tiebreakers', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('points, then GD, GF; rank and qualifying places', () => {
    const rows = computeStandings(
      [{ id: 'g', teams: ids.map(team_id => ({ team_id })) }],
      [done('a', 'b', 2, 0, 'g'), done('c', 'd', 1, 1, 'g'), done('a', 'c', 1, 0, 'g'), done('b', 'd', 3, 0, 'g')],
      OWNER_FORMAT,
    ).g;
    expect(rows.map(r => [r.team_id, r.points, r.rank, r.qualifies])).toEqual([
      ['a', 6, 1, true],
      ['b', 3, 2, true],
      ['c', 1, 3, false],
      ['d', 1, 4, false],
    ]);
    expect(rows[0]).toMatchObject({ played: 2, won: 2, drawn: 0, lost: 0, gf: 3, ga: 0, gd: 3 });
  });

  it('before any match the table is in draw order (no drawing of lots on a 0-0-0 table)', () => {
    const rows = computeStandings([{ id: 'g', teams: ['d', 'b', 'a', 'c'].map(team_id => ({ team_id })) }], [], OWNER_FORMAT, { lots: ['a', 'b', 'c', 'd'] }).g;
    expect(rows.map(r => [r.team_id, r.rank, r.qualifies])).toEqual([
      ['d', 1, true],
      ['b', 2, true],
      ['a', 3, false],
      ['c', 4, false],
    ]);
    // One result in: the table is ranked (lots split the teams still level).
    const one = computeStandings([{ id: 'g', teams: ['d', 'b', 'a', 'c'].map(team_id => ({ team_id })) }], [done('c', 'a', 1, 0, 'g')], OWNER_FORMAT, { lots: ['a', 'b', 'c', 'd'] }).g;
    expect(one.map(r => r.team_id)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('overall criteria decide before head-to-head', () => {
    // a, b, c: 1 W 1 L among themselves, 0-0 with d: all 4 pts; GD splits a (+2) off, GF splits b (2) from c (1).
    const tri = [done('a', 'b', 3, 0), done('b', 'c', 2, 0), done('c', 'a', 1, 0), done('a', 'd', 0, 0), done('b', 'd', 0, 0), done('c', 'd', 0, 0)];
    expect(rankTeams(['a', 'b', 'c', 'd'], tri, OWNER_FORMAT)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('3-way tie: head-to-head GD among the three decides when it separates all of them', () => {
    // Mini-league: a 1-0 b, b 3-0 c, c 1-0 a -> 3 h2h pts each; h2h GD b +2, a 0, c -2.
    // Against d and e everyone wins, scores chosen so a, b, c end level overall: 9 pts, GF 7, GA 3.
    const ms = [
      done('a', 'b', 1, 0),
      done('b', 'c', 3, 0),
      done('c', 'a', 1, 0),
      done('a', 'd', 3, 1),
      done('a', 'e', 3, 1),
      done('b', 'd', 2, 1),
      done('b', 'e', 2, 1),
      done('c', 'd', 3, 0),
      done('c', 'e', 3, 0),
      done('d', 'e', 1, 0),
    ];
    const rows = computeStandings([{ id: 'g', teams: ['a', 'b', 'c', 'd', 'e'].map(team_id => ({ team_id })) }], ms, OWNER_FORMAT).g;
    expect(rows.slice(0, 3).map(r => [r.points, r.gf, r.ga])).toEqual([[9, 7, 3], [9, 7, 3], [9, 7, 3]]);
    expect(rows.map(r => r.team_id)).toEqual(['b', 'a', 'c', 'd', 'e']);
  });

  it('3-way tie: h2h points split one off, then the remaining two are recomputed among themselves only', () => {
    // Level overall (7 pts, GF 8, GA 6). Mini-league: a beat b 1-0 and c 3-0 (6 h2h pts); b 2-2 c.
    // Among b and c only: 2-2 -> still level -> lots. (On the three-team mini-league GD b, -1, would beat c, -3.)
    const ms = [
      done('a', 'b', 1, 0),
      done('a', 'c', 3, 0),
      done('b', 'c', 2, 2),
      done('a', 'd', 2, 2),
      done('a', 'e', 2, 4),
      done('b', 'd', 3, 1),
      done('b', 'e', 3, 2),
      done('c', 'd', 3, 0),
      done('c', 'e', 3, 1),
      done('d', 'e', 1, 0),
    ];
    const rows = computeStandings([{ id: 'g', teams: ['a', 'b', 'c', 'd', 'e'].map(team_id => ({ team_id })) }], ms, OWNER_FORMAT, { lots: ['c', 'b'] }).g;
    expect(rows.slice(0, 3).map(r => [r.points, r.gf, r.ga])).toEqual([[7, 8, 6], [7, 8, 6], [7, 8, 6]]);
    expect(rows.map(r => r.team_id)).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(computeStandings([{ id: 'g', teams: ['a', 'b', 'c', 'd', 'e'].map(team_id => ({ team_id })) }], ms, OWNER_FORMAT, { lots: ['b', 'c'] }).g.map(r => r.team_id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('tied on everything: fair play (when cards are known), then the recorded lots', () => {
    // a 2-1 b, b 2-1 c, c 2-1 a; all beat d 1-0: level overall and in the mini-league.
    const exact = [done('a', 'b', 2, 1), done('b', 'c', 2, 1), done('c', 'a', 2, 1), done('a', 'd', 1, 0), done('b', 'd', 1, 0), done('c', 'd', 1, 0)];
    const lots = ['c', 'a', 'b', 'd'];
    expect(rankTeams(['a', 'b', 'c', 'd'], exact, OWNER_FORMAT, { lots })).toEqual(['c', 'a', 'b', 'd']);
    expect(rankTeams(['a', 'b', 'c', 'd'], exact, OWNER_FORMAT, { lots, cards: { a: 0, b: 1, c: 3 } })).toEqual(['a', 'b', 'c', 'd']);
    expect(rankTeams(['a', 'b', 'c', 'd'], exact, OWNER_FORMAT, { lots: ['b', 'c', 'a'] }).slice(0, 3)).toEqual(['b', 'c', 'a']);
    // A custom order: wins before goal difference.
    const f = { ...OWNER_FORMAT, tiebreakers: ['points', 'wins', 'lots'] as FormatConfig['tiebreakers'] };
    expect(rankTeams(['x', 'y', 'z'], [done('x', 'y', 0, 0), done('x', 'z', 0, 0), done('y', 'z', 5, 0), done('z', 'y', 1, 0)], f, { lots: ['x', 'z', 'y'] })).toEqual(['z', 'y', 'x']);
  });

  it('two level teams: head to head between them', () => {
    // a and b on 6 points; a beat b.
    const ms = [done('a', 'b', 1, 0), done('c', 'a', 1, 0), done('b', 'c', 1, 0), done('a', 'd', 1, 0), done('b', 'd', 1, 0), done('c', 'd', 0, 0)];
    const f = { ...OWNER_FORMAT, tiebreakers: ['points', 'h2h_points', 'lots'] as FormatConfig['tiebreakers'] };
    expect(rankTeams(['a', 'b', 'c', 'd'], ms, f, { lots: ['b', 'a', 'c'] })).toEqual(['a', 'b', 'c', 'd']);
  });

  it('lots without a recorded order: stable for the same seed (never changes on reload)', () => {
    const level = [done('a', 'b', 1, 1)];
    const one = rankTeams(['a', 'b'], level, OWNER_FORMAT, { lotsSeed: 'tournament-1' });
    for (let i = 0; i < 5; i++) expect(rankTeams(['a', 'b'], level, OWNER_FORMAT, { lotsSeed: 'tournament-1' })).toEqual(one);
  });

  it('qualifiers: winners first then runners-up, slots 1A 2B, per-match comparison across groups', () => {
    const standings = {
      A: [
        { team_id: 'a1', played: 3, won: 2, drawn: 1, lost: 0, gf: 5, ga: 1, gd: 4, points: 7, rank: 1, qualifies: true },
        { team_id: 'a2', played: 3, won: 1, drawn: 1, lost: 1, gf: 3, ga: 3, gd: 0, points: 4, rank: 2, qualifies: true },
      ],
      B: [
        { team_id: 'b1', played: 3, won: 3, drawn: 0, lost: 0, gf: 6, ga: 0, gd: 6, points: 9, rank: 1, qualifies: true },
        { team_id: 'b2', played: 3, won: 1, drawn: 0, lost: 2, gf: 2, ga: 4, gd: -2, points: 3, rank: 2, qualifies: true },
      ],
    };
    const q = qualifiersFromStandings([{ id: 'A', name: 'Group A' }, { id: 'B', name: 'Group B' }], standings, OWNER_FORMAT);
    expect(q.map(x => x.slot)).toEqual(['1B', '1A', '2A', '2B']);
    expect(q[0]).toEqual({ slot: '1B', team_id: 'b1', tier: 1, group: 'B' });
  });
});

const q4: Qualifier[] = [
  { slot: '1A', team_id: 'a1', tier: 1, group: 'A' },
  { slot: '1B', team_id: 'b1', tier: 1, group: 'B' },
  { slot: '2A', team_id: 'a2', tier: 2, group: 'A' },
  { slot: '2B', team_id: 'b2', tier: 2, group: 'B' },
];

describe('knockout draw', () => {
  it('drawn mode, owner format: each semi has a winner at home and the other group runner-up away; never the same group', () => {
    const pairs = new Set<string>();
    for (let seed = 1; seed <= 80; seed++) {
      const rng = seededRng(seed);
      let s = startKnockoutDraw(q4, OWNER_FORMAT, rng);
      expect(s.ties.map(t => t.code)).toEqual(['SF1', 'SF2']);
      expect(s.winnersPot).toEqual(['1A', '1B']);
      expect(s.runnersPot).toEqual(['2A', '2B']);
      const forced: boolean[] = [];
      while (!s.done) {
        forced.push(isKnockoutForced(s));
        s = nextKnockoutPick(s, rng, { at: 'x', by: 'admin' }).state;
      }
      // SF1 home random, SF1 away forced (other group), SF2 home forced (last winner), SF2 away forced.
      expect(forced).toEqual([false, true, true, true]);
      for (const t of s.ties) {
        expect(t.home!.slot[0]).toBe('1');
        expect(t.away!.slot[0]).toBe('2');
        expect(t.home!.slot[1]).not.toBe(t.away!.slot[1]);
      }
      expect(s.picks.map(p => [p.tie, p.side])).toEqual([['SF1', 'home'], ['SF1', 'away'], ['SF2', 'home'], ['SF2', 'away']]);
      pairs.add(`${s.ties[0].home!.slot}-${s.ties[0].away!.slot}`);
    }
    // The draw decides which pairing is SF1.
    expect(pairs).toEqual(new Set(['1A-2B', '1B-2A']));
  });

  it('never dead-ends: 3 groups x 2 (byes) and 4 groups x 2 with the same-group rule', () => {
    const make = (groups: string[], adv: number): Qualifier[] => {
      const out: Qualifier[] = [];
      for (let t = 1; t <= adv; t++) for (const g of groups) out.push({ slot: `${t}${g}`, team_id: `${g}${t}`, tier: t, group: g });
      return out;
    };
    for (const [groups, adv] of [[['A', 'B', 'C'], 2], [['A', 'B', 'C', 'D'], 2], [['A', 'B'], 4], [['A', 'B', 'C', 'D'], 3]] as const) {
      for (let seed = 1; seed <= 40; seed++) {
        const rng = seededRng(seed * 7 + groups.length);
        const f = fmt({ groups: groups.length, advancePerGroup: adv });
        const { state } = autoKnockoutPicks(startKnockoutDraw(make([...groups], adv), f, rng), rng, { startAt: 0, stepMs: 1 });
        expect(state.done).toBe(true);
        expect(state.avoidSameGroup).toBe(true);
        const byes = new Set(state.byes);
        for (const t of state.ties) {
          if (byes.has(t.code)) {
            expect(t.away).toBeNull();
            continue;
          }
          expect(t.home!.slot.replace(/\d/g, '')).not.toBe(t.away!.slot.replace(/\d/g, ''));
        }
        const placed = state.ties.flatMap(t => [t.home?.slot, t.away?.slot]).filter(Boolean);
        expect(new Set(placed).size).toBe(groups.length * adv);
      }
    }
  });

  it('byes go to the best-ranked qualifiers, spread across the bracket halves', () => {
    const q6: Qualifier[] = ['A', 'B', 'C'].flatMap((g, i) => [{ slot: `1${g}`, team_id: `w${i}`, tier: 1, group: g }]).concat(
      ['A', 'B', 'C'].map((g, i) => ({ slot: `2${g}`, team_id: `r${i}`, tier: 2, group: g })),
    );
    const s = startKnockoutDraw(q6, fmt({ groups: 3 }), seededRng(1));
    expect(s.ties.map(t => t.code)).toEqual(['QF1', 'QF2', 'QF3', 'QF4']);
    expect(s.byes).toEqual(['QF1', 'QF3']);
    expect(s.ties[0].home!.slot).toBe('1A');
    expect(s.ties[2].home!.slot).toBe('1B');
    expect(s.winnersPot).toEqual(['1C']);
  });

  it('one group: the same-group rule cannot hold and is switched off', () => {
    const one: Qualifier[] = [1, 2, 3, 4].map(t => ({ slot: `${t}A`, team_id: `a${t}`, tier: t, group: 'A' }));
    const s = startKnockoutDraw(one, fmt({ groups: 1, advancePerGroup: 4 }), seededRng(1));
    expect(s.avoidSameGroup).toBe(false);
    expect(autoKnockoutPicks(s, seededRng(2), { startAt: 0, stepMs: 1 }).state.done).toBe(true);
  });

  it('fixed mode: the crossover A1 v B2, B1 v A2 revealed pick by pick (every pick forced)', () => {
    let s = startKnockoutDraw(q4, fmt({ bracket: 'fixed' }), seededRng(1));
    while (!s.done) {
      expect(previewKnockoutPick(s).forced).toBe(true);
      s = nextKnockoutPick(s, seededRng(9)).state;
    }
    expect(s.ties.map(t => `${t.home!.slot} v ${t.away!.slot}`)).toEqual(['1A v 2B', '1B v 2A']);
  });

  it('undo puts the qualifier back in its pot', () => {
    const rng = seededRng(4);
    const s0 = startKnockoutDraw(q4, OWNER_FORMAT, rng);
    const r = nextKnockoutPick(s0, rng);
    const u = undoKnockoutPick(r.state);
    expect(u.state.ties).toEqual(s0.ties);
    expect([...u.state.winnersPot].sort()).toEqual([...s0.winnersPot].sort());
    expect(u.state.picks).toEqual([]);
  });

  it('straight knockout: 6 teams, all drawn (byes decided by the draw), unranked', () => {
    const ts: Qualifier[] = teams(6).map((t, i) => ({ slot: `T${i + 1}`, team_id: t.id }));
    const rng = seededRng(12);
    const { state } = autoKnockoutPicks(startKnockoutDraw(ts, fmt({ type: 'knockout' }), rng), rng, { startAt: 0, stepMs: 1 });
    expect(state.mode).toBe('drawn');
    expect(state.byes).toEqual(['QF1', 'QF3']);
    expect(state.picks).toHaveLength(6);
    expect(state.ties.filter(t => t.away).length).toBe(2);
  });
});

describe('knockout matches', () => {
  const drawnSemis = (): KnockoutDrawState => {
    const rng = seededRng(2);
    return autoKnockoutPicks(startKnockoutDraw(q4, OWNER_FORMAT, rng), rng, { startAt: 0, stepMs: 1 }).state;
  };

  it('owner format: SF1, SF2, 3P, F linked (winner -> F, loser -> 3P), sources, one pitch schedule after the groups', () => {
    const base = new Date('2026-12-20T14:30:00Z'); // last group kick-off
    const m = generateKnockoutMatches(drawnSemis(), OWNER_FORMAT, base, { firstSlot: 2, firstNumber: 13 });
    expect(m.map(x => x.code)).toEqual(['SF1', 'SF2', '3P', 'F']);
    const by = Object.fromEntries(m.map(x => [x.code, x]));
    expect(by.SF1).toMatchObject({ stage: 'semi_final', round: 1, next_code: 'F', next_slot: 'home', loser_next_code: '3P', loser_next_slot: 'home', is_knockout: true });
    expect(by.SF2).toMatchObject({ next_code: 'F', next_slot: 'away', loser_next_code: '3P', loser_next_slot: 'away' });
    expect(by['3P']).toMatchObject({ stage: 'third_place', round: 2, home_source: 'L:SF1', away_source: 'L:SF2', home_team_id: null });
    expect(by.F).toMatchObject({ stage: 'final', round: 2, home_source: 'W:SF1', away_source: 'W:SF2' });
    expect(by.SF1.home_source).toMatch(/^1[AB]$/);
    expect(by.SF1.home_team_id).toBeTruthy();
    // Slots: SF1 2, SF2 3, 3P >= SF2 + 2 = 5, F after 3P = 6.
    expect(m.map(x => x.slot)).toEqual([2, 3, 5, 6]);
    expect(by.SF1.scheduled_at).toBe('2026-12-20T15:30:00.000Z');
    expect(m.map(x => x.match_number)).toEqual([13, 14, 15, 16]);
  });

  it('two pitches: semis in parallel, 3P before the final', () => {
    const f = fmt({ schedule: { ...OWNER_FORMAT.schedule, pitches: 2 } });
    const m = generateKnockoutMatches(drawnSemis(), f, new Date(0), { firstSlot: 2 });
    const by = Object.fromEntries(m.map(x => [x.code, x]));
    expect(by.SF1.slot).toBe(by.SF2.slot);
    expect(by.SF1.venue).not.toBe(by.SF2.venue);
    expect(by['3P'].slot).toBeLessThan(by.F.slot);
  });

  it('no third place when the format says so; byes go straight into round 2', () => {
    const q6: Qualifier[] = ['A', 'B', 'C'].flatMap(g => [{ slot: `1${g}`, team_id: `w${g}`, tier: 1, group: g }]).concat(
      ['A', 'B', 'C'].map(g => ({ slot: `2${g}`, team_id: `r${g}`, tier: 2, group: g })),
    );
    const f = fmt({ groups: 3, thirdPlace: false });
    const rng = seededRng(5);
    const state = autoKnockoutPicks(startKnockoutDraw(q6, f, rng), rng, { startAt: 0, stepMs: 1 }).state;
    const m = generateKnockoutMatches(state, f, new Date(0));
    expect(m.map(x => x.code)).toEqual(['QF2', 'QF4', 'SF1', 'SF2', 'F']);
    const sf1 = m.find(x => x.code === 'SF1')!;
    expect(sf1).toMatchObject({ home_team_id: 'wA', home_source: '1A', away_source: 'W:QF2', away_team_id: null });
    expect(m.find(x => x.code === 'QF2')).toMatchObject({ next_code: 'SF1', next_slot: 'away', stage: 'quarter_final' });
  });
});

describe('finalising matches', () => {
  const ko = { stage: 'semi_final', is_knockout: true, home_team_id: 'h', away_team_id: 'a' };
  it('a level knockout match needs penalties, which decide it', () => {
    expect(finalizeOutcome(ko, 1, 1, {})).toMatchObject({ ok: false, error: { code: 'penalties_required' } });
    expect(finalizeOutcome(ko, 1, 1, { home: 4, away: 4 })).toMatchObject({ ok: false, error: { code: 'penalties_level' } });
    expect(finalizeOutcome(ko, 1, 1, { home: 3, away: 4 })).toEqual({ ok: true, winner: 'a', loser: 'h', home_pens: 3, away_pens: 4 });
    expect(finalizeOutcome(ko, 2, 1, { home: 3, away: 4 })).toEqual({ ok: true, winner: 'h', loser: 'a', home_pens: null, away_pens: null });
    expect(finalizeOutcome({ ...ko, stage: 'group', is_knockout: false }, 1, 1, {})).toEqual({ ok: true, winner: null, loser: null, home_pens: null, away_pens: null });
  });

  it('final -> completed; last league match -> completed', () => {
    expect(stageAfterFinalize('knockout', { id: 'f', stage: 'final', code: 'F' }, [])).toBe('completed');
    expect(stageAfterFinalize('knockout', { id: 's', stage: 'semi_final' }, [])).toBeNull();
    const lm = (id: string, status: string): FlowMatch => ({ id, stage: 'group', status, group_id: 'L', home_team_id: 'a', away_team_id: 'b', home_score: 0, away_score: 0, scheduled_at: null, match_number: 1 });
    expect(stageAfterFinalize('league', { id: 'x', stage: 'group' }, [lm('x', 'scheduled'), lm('y', 'completed')])).toBe('completed');
    expect(stageAfterFinalize('league', { id: 'x', stage: 'group' }, [lm('x', 'scheduled'), lm('y', 'live')])).toBeNull();
    expect(stageAfterFinalize('group_stage', { id: 'x', stage: 'group' }, [lm('x', 'scheduled')])).toBeNull();
  });
});

/** A tiny in-memory backend applying FlowChanges, like the demo store does. */
class Mem {
  flow: TournamentFlow | null = null;
  groups: FlowData['groups'][number][] = [];
  groupTeams: { group_id: string; team_id: string; position: number | null; pot: number }[] = [];
  matches: (FlowMatch & NewMatch & { winner_team_id: string | null; home_pens: number | null; away_pens: number | null })[] = [];
  n = 0;
  constructor(public format: FormatConfig, public teamList = teams(8)) {}
  data(): FlowData {
    return { tournamentId: 'T', format: this.format, flow: this.flow, tournament: { tournament_date: '2026-12-20', start_time: '09:00' }, teams: this.teamList, groups: this.groups, groupTeams: this.groupTeams, matches: this.matches };
  }
  apply(changes: FlowChange[]) {
    for (const c of changes) {
      if (c.type === 'flow') this.flow = { tournament_id: 'T', stage: c.stage, draw_state: c.draw_state, updated_at: 'now', lots: c.lots === undefined ? this.flow?.lots ?? null : c.lots };
      else if (c.type === 'delete_groups') {
        this.groups = [];
        this.groupTeams = [];
      } else if (c.type === 'insert_groups') this.groups.push(...c.groups);
      else if (c.type === 'insert_group_team') this.groupTeams.push({ group_id: c.group_id, team_id: c.team_id, position: c.position, pot: c.pot });
      else if (c.type === 'delete_group_team') this.groupTeams = this.groupTeams.filter(g => !(g.group_id === c.group_id && g.team_id === c.team_id));
      else if (c.type === 'delete_unplayed_matches')
        this.matches = this.matches.filter(m => m.status === 'live' || m.status === 'completed' || (c.scope === 'knockout' && !m.is_knockout) || (c.scope === 'group' && m.is_knockout));
      else if (c.type === 'insert_matches')
        this.matches.push(...c.matches.map(m => ({ ...m, status: 'scheduled', home_score: 0, away_score: 0, winner_team_id: null, home_pens: null, away_pens: null })));
      else if (c.type === 'retime_matches')
        for (const r of c.matches) Object.assign(this.matches.find(m => m.id === r.id)!, { scheduled_at: r.scheduled_at, venue: r.venue });
      else if (c.type === 'set_match_teams')
        for (const r of c.matches) Object.assign(this.matches.find(m => m.id === r.id)!, { home_team_id: r.home_team_id, away_team_id: r.away_team_id });
    }
  }
  op(op: Parameters<typeof drawOp>[1], body: { kind?: 'group' | 'knockout' } = {}, seed = 1) {
    const r = drawOp(this.data(), op, body, { rng: seededRng(seed + this.n++), now: new Date(Date.UTC(2026, 11, 20, 8, 0, this.n)).toISOString(), by: 'admin', newId: () => `id${this.n++}` });
    if (r.ok) this.apply(r.changes);
    return r;
  }
  finalize(id: string, hs: number, as: number, pens: { home?: number; away?: number } = {}) {
    const m = this.matches.find(x => x.id === id)!;
    const out = finalizeOutcome(m, hs, as, pens);
    if (!out.ok) return out;
    const next = stageAfterFinalize(this.flow?.stage ?? null, m, this.matches);
    Object.assign(m, { home_score: hs, away_score: as, status: 'completed', winner_team_id: out.winner, home_pens: out.home_pens, away_pens: out.away_pens });
    if (m.next_match_id && out.winner) Object.assign(this.matches.find(x => x.id === m.next_match_id)!, { [`${m.next_slot}_team_id`]: out.winner });
    if (m.loser_next_match_id && out.loser) Object.assign(this.matches.find(x => x.id === m.loser_next_match_id)!, { [`${m.loser_next_slot}_team_id`]: out.loser });
    if (next && this.flow) this.flow = { ...this.flow, stage: next };
    if (!m.is_knockout) this.apply(presetKnockoutFill(this.data(), () => `id${this.n++}`));
    return out;
  }
}

describe('the owner format end to end (drawOp + finalize, as the server and demo store run it)', () => {
  it('8 teams: group draw -> 12 fixtures -> results -> knockout draw (never same group) -> SF/3P/F -> completed', () => {
    const t = new Mem(OWNER_FORMAT);
    expect(t.op('draw_next')).toMatchObject({ ok: false, error: { code: 'no_draw' } });
    expect(t.op('draw_start', { kind: 'knockout' })).toMatchObject({ ok: false, error: { code: 'wrong_stage' } });
    expect(t.op('draw_start', { kind: 'group' })).toMatchObject({ ok: true });
    expect(t.flow?.stage).toBe('group_draw');
    expect(t.flow?.lots).toHaveLength(8);
    expect(t.groups.map(g => g.name)).toEqual(['Group A', 'Group B']);
    expect(t.op('draw_end')).toMatchObject({ ok: false, error: { code: 'draw_incomplete' } });
    expect(t.op('draw_undo')).toMatchObject({ ok: false, error: { code: 'nothing_to_undo' } });
    const p1 = t.op('draw_next');
    expect(p1.ok && p1.data.pick).toBeTruthy();
    expect(t.groupTeams).toHaveLength(1);
    expect(t.op('draw_undo')).toMatchObject({ ok: true });
    expect(t.groupTeams).toHaveLength(0);
    t.op('draw_next');
    const auto = t.op('draw_auto');
    expect(auto.ok && (auto.data.picks as unknown[]).length).toBe(7);
    expect(t.groupTeams).toHaveLength(8);
    expect(t.op('draw_next')).toMatchObject({ ok: false, error: { code: 'draw_done' } });
    expect(t.op('draw_end')).toMatchObject({ ok: true, data: { stage: 'group_stage', matches: 12 } });
    expect(t.matches).toHaveLength(12);
    expect(t.matches[0].scheduled_at).toBe('2026-12-20T09:00:00.000Z');
    expect(restViolations(t.matches.map(m => ({ teams: [m.home_team_id!, m.away_team_id!] })), t.matches, 1)).toBe(0);
    expect(t.op('draw_start', { kind: 'knockout' })).toMatchObject({ ok: false, error: { code: 'group_stage_incomplete' } });

    // Play the group stage: home wins 2-0 except a few draws.
    t.matches.forEach((m, i) => t.finalize(m.id, i % 5 === 0 ? 1 : 2, i % 5 === 0 ? 1 : 0));
    expect(t.op('draw_reset')).toMatchObject({ ok: false, error: { code: 'matches_played' } });
    const live = buildLiveData({ tournamentId: 'T', flow: t.flow, format: t.format, groups: t.groups, groupTeams: t.groupTeams, matches: t.matches });
    expect(live.groupStageComplete).toBe(true);
    expect(Object.values(live.standings).map(rows => rows.filter(r => r.qualifies).length)).toEqual([2, 2]);
    expect(live.groups.map(g => g.name)).toEqual(['A', 'B']);

    expect(t.op('draw_start', { kind: 'knockout' })).toMatchObject({ ok: true, data: { stage: 'knockout_draw' } });
    expect(t.op('draw_auto')).toMatchObject({ ok: true });
    const ks = t.flow!.draw_state as KnockoutDrawState;
    for (const tie of ks.ties) expect(tie.home!.slot[1]).not.toBe(tie.away!.slot[1]);
    expect(t.op('draw_end')).toMatchObject({ ok: true, data: { stage: 'knockout', matches: 4 } });
    const by = (code: string) => t.matches.find(m => m.code === code)!;
    expect(by('SF1').match_number).toBe(13);
    expect(Date.parse(by('SF1').scheduled_at!)).toBeGreaterThan(Date.parse(t.matches.find(m => m.code === 'G-B-6')!.scheduled_at!));

    // SF1 level -> penalties; SF2 a win.
    expect(t.finalize(by('SF1').id, 1, 1)).toMatchObject({ ok: false, error: { code: 'penalties_required' } });
    t.finalize(by('SF1').id, 1, 1, { home: 5, away: 4 });
    t.finalize(by('SF2').id, 0, 2);
    expect(by('F').home_team_id).toBe(by('SF1').home_team_id);
    expect(by('F').away_team_id).toBe(by('SF2').away_team_id);
    expect(by('3P').home_team_id).toBe(by('SF1').away_team_id);
    expect(by('3P').away_team_id).toBe(by('SF2').home_team_id);
    t.finalize(by('3P').id, 3, 2);
    expect(t.flow!.stage).toBe('knockout');
    t.finalize(by('F').id, 2, 1);
    expect(t.flow!.stage).toBe('completed');
  });

  it('reset before any group match: back to setup, groups and fixtures cleared', () => {
    const t = new Mem(OWNER_FORMAT);
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    expect(t.op('draw_reset')).toMatchObject({ ok: true });
    expect(t.flow!.stage).toBe('setup');
    expect(t.groups).toEqual([]);
    expect(t.matches).toEqual([]);
  });

  it('auction in progress blocks the group draw; too few teams refused', () => {
    const t = new Mem(OWNER_FORMAT, teams(3));
    expect(t.op('draw_start', { kind: 'group' })).toMatchObject({ ok: false, error: { code: 'invalid_format' } });
    const u = new Mem(OWNER_FORMAT);
    const d = { ...u.data(), auction: { phase: 'auction', current_player_id: 'p1' } };
    expect(drawOp(d, 'draw_start', { kind: 'group' }, { rng: seededRng(1), now: new Date().toISOString(), by: null, newId: () => 'x' })).toMatchObject({ ok: false, error: { code: 'auction_running' } });
  });

  it('league: one drawn table, L-n codes, completed after the last match', () => {
    const t = new Mem(fmt({ type: 'league' }), teams(5));
    expect(t.op('draw_start', { kind: 'knockout' })).toMatchObject({ ok: false, error: { code: 'wrong_format' } });
    t.op('draw_start', { kind: 'group' });
    expect(t.groups.map(g => g.name)).toEqual(['League']);
    t.op('draw_auto');
    expect(t.op('draw_end')).toMatchObject({ ok: true, data: { stage: 'league', matches: 10 } });
    expect(t.matches.every(m => m.code!.startsWith('L-'))).toBe(true);
    t.matches.forEach(m => t.finalize(m.id, 1, 0));
    expect(t.flow!.stage).toBe('completed');
    const live = buildLiveData({ tournamentId: 'T', flow: t.flow, format: t.format, groups: t.groups, groupTeams: t.groupTeams, matches: t.matches });
    expect(Object.values(live.standings)[0]).toHaveLength(5);
  });

  it('straight knockout of 8: draw -> QF/SF/3P/F', () => {
    const t = new Mem(fmt({ type: 'knockout' }));
    expect(t.op('draw_start', { kind: 'group' })).toMatchObject({ ok: false, error: { code: 'wrong_format' } });
    t.op('draw_start', { kind: 'knockout' });
    t.op('draw_auto');
    expect(t.op('draw_end')).toMatchObject({ ok: true, data: { matches: 8 } });
    expect(t.matches.map(m => m.code)).toEqual(['QF1', 'QF2', 'QF3', 'QF4', 'SF1', 'SF2', '3P', 'F']);
    expect(t.matches[0].scheduled_at).toBe('2026-12-20T09:00:00.000Z');
  });

  it('board groups: legacy rows without positions get them in order', () => {
    expect(
      boardGroups({ groups: [{ id: 'g', name: 'Group A', order_index: 1 }], groupTeams: [{ group_id: 'g', team_id: 'x', position: null }, { group_id: 'g', team_id: 'y', position: null }] }),
    ).toEqual([{ id: 'g', name: 'A', teams: [{ team_id: 'x', position: 1 }, { team_id: 'y', position: 2 }] }]);
  });
});

describe('fixtures_replay (the fixtures reveal, docs/design/MATCHDAY.md)', () => {
  it('only once fixtures exist; stores the replay time on the finished draw, stage unchanged', () => {
    const t = new Mem(OWNER_FORMAT);
    expect(t.op('fixtures_replay')).toMatchObject({ ok: false, error: { code: 'wrong_stage' } });
    t.op('draw_start', { kind: 'group' });
    expect(t.op('fixtures_replay')).toMatchObject({ ok: false, error: { code: 'wrong_stage' } });
    t.op('draw_auto');
    t.op('draw_end');
    const before = t.matches.length;
    const r = t.op('fixtures_replay');
    expect(r).toMatchObject({ ok: true, data: { stage: 'group_stage' } });
    expect(t.flow!.stage).toBe('group_stage');
    expect((t.flow!.draw_state as GroupDrawState).fixtures_replay_at).toBe(r.ok ? r.data.replay_at : 'x');
    expect((t.flow!.draw_state as GroupDrawState).done).toBe(true);
    expect(t.matches).toHaveLength(before);
    // The draw ops still refuse what they refused before.
    expect(t.op('draw_next')).toMatchObject({ ok: false });
  });
});

describe('preset bracket (format.bracket preset): the whole fixture list up front, no knockout draw', () => {
  const preset = (over: Partial<FormatConfig> = {}) => fmt({ bracket: 'preset', ...over });

  it('validates the pairs: a power-of-two bracket, every qualifier once', () => {
    expect(presetPairsProblem(preset())).toBeNull();
    expect(presetPairsProblem(preset({ presetPairs: [['1A', '2B'], ['1B', '2A']] }))).toBeNull();
    expect(presetPairsProblem(preset({ presetPairs: [['1A', '2B']] }))).toMatch(/2 ties needed/);
    expect(presetPairsProblem(preset({ presetPairs: [['1A', '2B'], ['1A', '2A']] }))).toMatch(/1A is in two ties/);
    expect(presetPairsProblem(preset({ presetPairs: [['1A', '3B'], ['1B', '2A']] }))).toMatch(/3B does not qualify/);
    expect(presetPairsProblem(preset({ groups: 3 }))).toMatch(/need 2, 4, 8/);
    expect(formatProblems(preset({ groups: 3 }), 12).join(' ')).toMatch(/Preset pairs/);
    expect(parseStoredFormat({ presetPairs: [['1A', 'x']] }).ok).toBe(false);
    expect(parseStoredFormat({ bracket: 'preset', presetPairs: [['1A', '1B'], ['2A', '2B']] })).toEqual({ ok: true, value: { bracket: 'preset', presetPairs: [['1A', '1B'], ['2A', '2B']] } });
  });

  it('group draw_end makes all 16 fixtures; the last group result fills the semis and moves to knockout', () => {
    const t = new Mem(preset({ presetPairs: [['1A', '1B'], ['2A', '2B']] }));
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    expect(t.op('draw_end')).toMatchObject({ ok: true, data: { stage: 'group_stage', matches: 16 } });
    const by = (code: string) => t.matches.find(m => m.code === code)!;
    expect([by('SF1').home_source, by('SF1').away_source, by('SF2').home_source, by('SF2').away_source]).toEqual(['1A', '1B', '2A', '2B']);
    expect([by('SF1').home_team_id, by('SF1').away_team_id]).toEqual([null, null]);
    expect([by('3P').home_source, by('F').home_source]).toEqual(['L:SF1', 'W:SF1']);
    expect(by('SF1').match_number).toBe(13);
    expect(Date.parse(by('SF1').scheduled_at!)).toBeGreaterThan(Date.parse(t.matches.find(m => m.code === 'G-B-6')!.scheduled_at!));
    expect(t.op('draw_start', { kind: 'knockout' })).toMatchObject({ ok: false, error: { code: 'preset_bracket' } });

    const group = t.matches.filter(m => !m.is_knockout);
    group.slice(0, -1).forEach(m => t.finalize(m.id, 2, 0));
    expect(t.flow!.stage).toBe('group_stage');
    expect(by('SF1').home_team_id).toBeNull();
    t.finalize(group[group.length - 1].id, 1, 0);
    expect(t.flow!.stage).toBe('knockout');
    const groups = boardGroups(t);
    const lots = { lots: t.flow!.lots };
    const standings = computeStandings(groups, t.matches.filter(m => !m.is_knockout), t.format, lots);
    const q = Object.fromEntries(qualifiersFromStandings(groups, standings, t.format, lots).map(x => [x.slot, x.team_id]));
    expect([by('SF1').home_team_id, by('SF1').away_team_id, by('SF2').home_team_id, by('SF2').away_team_id]).toEqual([q['1A'], q['1B'], q['2A'], q['2B']]);
    // The knockout then runs as usual.
    t.finalize(by('SF1').id, 1, 0);
    t.finalize(by('SF2').id, 0, 1);
    expect([by('F').home_team_id, by('3P').away_team_id]).toEqual([q['1A'], q['2A']]);
    t.finalize(by('3P').id, 1, 0);
    t.finalize(by('F').id, 1, 0);
    expect(t.flow!.stage).toBe('completed');
  });

  it('default pairs are the crossover; fixtures_retime keeps the knockout on the plan', () => {
    const t = new Mem(preset());
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    const by = (code: string) => t.matches.find(m => m.code === code)!;
    expect([by('SF1').home_source, by('SF1').away_source, by('SF2').home_source, by('SF2').away_source]).toEqual(['1A', '2B', '1B', '2A']);
    const at = by('F').scheduled_at;
    by('F').scheduled_at = '2030-01-01T00:00:00.000Z';
    expect(t.op('fixtures_retime')).toMatchObject({ ok: true, data: { retimed: 1 } });
    expect(by('F').scheduled_at).toBe(at);
  });

  it('format saves: preset knockout fields change until the knockout rounds', () => {
    const columns = { points_win: 3, points_draw: 1, points_loss: 0 };
    const current = { bracket: 'preset' as const };
    const pairs = { presetPairs: [['1A', '1B'], ['2A', '2B']] };
    expect(planFormatSave({ current, patch: pairs, columns, pointsTouched: false, stage: 'group_stage' })).toMatchObject({ ok: true });
    expect(planFormatSave({ current: null, patch: { bracket: 'preset' }, columns, pointsTouched: false, stage: 'group_stage' })).toMatchObject({ ok: true });
    expect(planFormatSave({ current, patch: pairs, columns, pointsTouched: false, stage: 'knockout' })).toMatchObject({ ok: false, code: 'format_locked' });
    expect(planFormatSave({ current, patch: { bracket: 'drawn' }, columns, pointsTouched: false, stage: 'completed' })).toMatchObject({ ok: false, code: 'format_locked' });
  });

  it('switched to preset during the group stage: fixtures_retime makes, rebuilds and removes the knockout fixtures', () => {
    const t = new Mem(OWNER_FORMAT);
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    t.matches.slice(0, 3).forEach(m => t.finalize(m.id, 1, 0));
    expect(t.matches).toHaveLength(12);
    t.format = preset();
    expect(t.op('fixtures_retime')).toMatchObject({ ok: true, data: { knockout: 4 } });
    const by = (code: string) => t.matches.find(m => m.code === code)!;
    expect(t.matches).toHaveLength(16);
    expect([by('SF1').home_source, by('SF1').away_source, by('SF1').match_number]).toEqual(['1A', '2B', 13]);
    expect(t.op('fixtures_retime')).toMatchObject({ ok: true, data: { retimed: 0 } });
    t.format = preset({ presetPairs: [['1A', '1B'], ['2A', '2B']] });
    t.op('fixtures_retime');
    expect([t.matches.length, by('SF1').away_source, by('F').home_source]).toEqual([16, '1B', 'W:SF1']);
    t.format = OWNER_FORMAT;
    t.op('fixtures_retime');
    expect(t.matches).toHaveLength(12);
  });

  it('knockout_sync (the settings save) builds the knockout fixtures and leaves hand-set group kick-offs alone', () => {
    const t = new Mem(OWNER_FORMAT);
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    // Kick-offs set by hand on the Fixtures page (not the saved schedule).
    t.matches.forEach((m, i) => (m.scheduled_at = new Date(Date.UTC(2026, 11, 13, 12, 30 + i * 13)).toISOString()));
    const before = t.matches.map(m => m.scheduled_at);
    t.format = preset();
    expect(t.op('knockout_sync')).toMatchObject({ ok: true, data: { knockout: 4 } });
    expect(t.matches.filter(m => !m.is_knockout).map(m => m.scheduled_at)).toEqual(before);
    const sf1 = t.matches.find(m => m.code === 'SF1')!;
    expect(Date.parse(sf1.scheduled_at!)).toBeGreaterThan(Date.parse(before[before.length - 1]!));
    expect(t.op('knockout_sync')).toMatchObject({ ok: true, data: { knockout: 0 } });
    t.format = OWNER_FORMAT;
    t.op('knockout_sync');
    expect(t.matches).toHaveLength(12);
    expect(t.matches.map(m => m.scheduled_at)).toEqual(before);
  });

  it('no placeholder fixtures when the group stage ends: they are made, filled', () => {
    const t = new Mem(OWNER_FORMAT);
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    t.format = preset();
    t.matches.forEach(m => t.finalize(m.id, 2, 1));
    expect(t.flow!.stage).toBe('knockout');
    const sf1 = t.matches.find(m => m.code === 'SF1')!;
    expect(t.matches).toHaveLength(16);
    expect([sf1.home_source, typeof sf1.home_team_id, typeof sf1.away_team_id]).toEqual(['1A', 'string', 'string']);
    expect(t.matches.find(m => m.code === 'F')!.home_team_id).toBeNull();
  });
});

describe('draw_replay (every screen plays the group draw again)', () => {
  it('re-times a copy of the group draw from now; refused before the draw is finished', () => {
    const t = new Mem(OWNER_FORMAT);
    expect(t.op('draw_replay')).toMatchObject({ ok: false, error: { code: 'wrong_stage' } });
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    expect(t.op('draw_replay')).toMatchObject({ ok: false, error: { code: 'wrong_stage' } });
    t.op('draw_end');
    const draw = t.flow!.draw_state as GroupDrawState;
    const r = t.op('draw_replay');
    expect(r).toMatchObject({ ok: true, data: { stage: 'group_stage', picks: 8 } });
    const replay = (t.flow!.draw_state as GroupDrawState).group_replay!;
    expect(replay.started_at).toBe(r.ok ? r.data.replay_at : 'x');
    expect(replay.started_at).not.toBe(draw.started_at);
    expect(replay.picks.map(p => [p.team_id, p.group_id, p.position])).toEqual(draw.picks.map(p => [p.team_id, p.group_id, p.position]));
    expect(Date.parse(replay.picks[1].at) - Date.parse(replay.picks[0].at)).toBe(4000);
    expect(t.flow!.stage).toBe('group_stage');
  });

  it('after a knockout draw: rebuilt from the groups (positions in turn)', () => {
    const t = new Mem(OWNER_FORMAT);
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    t.matches.forEach(m => t.finalize(m.id, 1, 0));
    t.op('draw_start', { kind: 'knockout' });
    expect(t.op('draw_replay')).toMatchObject({ ok: true, data: { stage: 'knockout_draw', picks: 8 } });
    const replay = (t.flow!.draw_state as KnockoutDrawState).group_replay!;
    expect(replay.kind).toBe('group_draw');
    expect(replay.picks.slice(0, 2).map(p => [p.group_name, p.position])).toEqual([['A', 1], ['B', 1]]);
  });
});

describe('match days (schedule.days): the draws use one plan; fixtures_retime', () => {
  const ownerDays = (over: Partial<FormatConfig['schedule']> = {}) =>
    resolveFormat({ schedule: { ...OWNER_FORMAT.schedule, matchMinutes: 10, utcOffsetMinutes: 330, days: [{ date: '2026-12-13', start: '18:00', end: '22:00' }], ...over } });
  const ist = (iso: string | null) => new Date(Date.parse(iso!) + 330 * 60_000).toISOString().slice(11, 16);

  it('group fixtures at the group draw and knockout fixtures at the knockout draw follow the same plan', () => {
    const t = new Mem(ownerDays());
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    expect(t.op('draw_end')).toMatchObject({ ok: true, data: { matches: 12 } });
    expect(t.matches.map(m => ist(m.scheduled_at))).toEqual(['18:00', '18:13', '18:26', '18:39', '18:52', '19:05', '19:18', '19:31', '19:44', '19:57', '20:10', '20:23']);
    expect(restViolations(t.matches.map(m => ({ teams: [m.home_team_id!, m.away_team_id!] })), t.matches.map((_, i) => ({ slot: i })), 1)).toBe(0);
    t.matches.forEach((m, i) => t.finalize(m.id, i % 2 ? 2 : 0, 1));
    t.op('draw_start', { kind: 'knockout' });
    t.op('draw_auto');
    const r = t.op('draw_end');
    expect(r).toMatchObject({ ok: true, data: { matches: 4 } });
    expect(r.ok && r.data.warning).toBeFalsy();
    const ko = t.matches.filter(m => m.is_knockout);
    expect(ko.map(m => [m.code, ist(m.scheduled_at), m.match_number])).toEqual([
      ['SF1', '20:48', 13],
      ['SF2', '21:01', 14],
      ['3P', '21:27', 15],
      ['F', '21:40', 16],
    ]);
  });

  it('draw_end warns when the fixtures do not fit (they are still made)', () => {
    const t = new Mem(ownerDays({ days: [{ date: '2026-12-13', start: '18:00', end: '19:00' }] }));
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    const r = t.op('draw_end');
    expect(r).toMatchObject({ ok: true, data: { matches: 12 } });
    expect(r.ok && r.data.warning).toMatch(/window is 60 min — add a pitch, a day, or shorten matches/);
  });

  it('fixtures_retime: unplayed fixtures move to the current plan, played ones stay', () => {
    const t = new Mem(ownerDays());
    expect(t.op('fixtures_retime')).toMatchObject({ ok: false, error: { code: 'wrong_stage' } });
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    expect(t.op('fixtures_retime')).toMatchObject({ ok: true, data: { retimed: 0 } });
    const first = t.matches[0];
    t.finalize(first.id, 1, 0);
    const playedAt = first.scheduled_at;
    // The admin moves the evening an hour later and switches to 5-minute fixed breaks.
    t.format = ownerDays({ days: [{ date: '2026-12-13', start: '19:00', end: '23:00' }], breakMode: 'fixed', breakMinutes: 5 });
    const r = t.op('fixtures_retime');
    expect(r).toMatchObject({ ok: true, data: { stage: 'group_stage', retimed: 11 } });
    expect(first.scheduled_at).toBe(playedAt);
    expect(t.matches.slice(1).map(m => ist(m.scheduled_at))).toEqual(['19:15', '19:30', '19:45', '20:00', '20:15', '20:30', '20:45', '21:00', '21:15', '21:30', '21:45']);
  });

  it('fixtures_retime without match days: back on the classic schedule', () => {
    const t = new Mem(OWNER_FORMAT);
    t.op('draw_start', { kind: 'group' });
    t.op('draw_auto');
    t.op('draw_end');
    const before = t.matches.map(m => m.scheduled_at);
    t.matches[3].scheduled_at = '2026-12-21T10:00:00.000Z';
    expect(t.op('fixtures_retime')).toMatchObject({ ok: true, data: { retimed: 1 } });
    expect(t.matches.map(m => m.scheduled_at)).toEqual(before);
  });

  it('the stored format accepts match days, breakMode and the knockout gap; rejects bad ones', () => {
    expect(parseStoredFormat({ schedule: { days: [{ date: '2026-12-13', start: '18:00', end: '22:00' }], breakMode: 'fit', knockoutGapMinutes: 15 } })).toEqual({
      ok: true,
      value: { schedule: { days: [{ date: '2026-12-13', start: '18:00', end: '22:00' }], breakMode: 'fit', knockoutGapMinutes: 15 } },
    });
    expect(parseStoredFormat({ schedule: { days: [{ date: '2026-12-13', start: '22:00', end: '18:00' }] } })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ schedule: { breakMode: 'loose' } })).toMatchObject({ ok: false });
    expect(parseStoredFormat({ schedule: { days: 'tonight' } })).toMatchObject({ ok: false });
    // Lenient read of an older or odd row: the bad key is dropped.
    expect(resolveFormat({ schedule: { days: 'x' } } as never).schedule.days).toBeUndefined();
  });
});
