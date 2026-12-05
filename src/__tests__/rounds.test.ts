/**
 * Randomiser round and squad reveal: the pure turn rules (src/lib/auction/rounds.ts) and the
 * automation phase guard (src/lib/auction/clock.ts). docs/design/ROUNDS_AND_REVEAL.md.
 */
import { describe, expect, it } from 'vitest';
import { nextAutoAction, type AutomationFields } from '@/lib/auction/clock';
import {
  advanceRound,
  applyPick,
  canStartReveal,
  firstTurn,
  nextTurn,
  revealOrderProblem,
  roundOrder,
  startReveal,
  startRound,
} from '@/lib/auction/rounds';

const NOW = '2026-12-05T10:00:00.000Z';

/** Deterministic index source cycling through fixed values. */
const seq = (values: number[]) => {
  let i = 0;
  return (n: number) => values[i++ % values.length] % n;
};

describe('roundOrder', () => {
  it('lists the teams with open slots, fewest members first', () => {
    const teams = [
      { id: 'a', members: 4 },
      { id: 'b', members: 2 },
      { id: 'c', members: 6 }, // full
      { id: 'd', members: 3 },
    ];
    expect(roundOrder(teams, 6, seq([0]))).toEqual(['b', 'd', 'a']);
  });

  it('breaks ties in fair random order (every order of tied teams happens)', () => {
    const teams = [
      { id: 'x', members: 1 },
      { id: 'y', members: 1 },
      { id: 'z', members: 1 },
      { id: 'big', members: 3 },
    ];
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const order = roundOrder(teams, 5);
      expect(order[3]).toBe('big');
      seen.add(order.slice(0, 3).join(''));
    }
    expect(seen.size).toBe(6);
  });

  it('is empty when every team is full', () => {
    expect(roundOrder([{ id: 'a', members: 5 }], 5)).toEqual([]);
  });
});

describe('nextTurn', () => {
  const order = ['a', 'b', 'c'];

  it('goes to the next team, and wrapping starts the next lap', () => {
    const counts = { a: 1, b: 1, c: 1 };
    expect(nextTurn(order, counts, 5, 0, 1)).toEqual({ turn: 1, round: 1 });
    expect(nextTurn(order, counts, 5, 1, 1)).toEqual({ turn: 2, round: 1 });
    expect(nextTurn(order, counts, 5, 2, 1)).toEqual({ turn: 0, round: 2 });
    expect(nextTurn(order, counts, 5, 2, 4)).toEqual({ turn: 0, round: 5 });
  });

  it('skips full teams', () => {
    expect(nextTurn(order, { a: 1, b: 5, c: 1 }, 5, 0, 1)).toEqual({ turn: 2, round: 1 });
    expect(nextTurn(order, { a: 1, b: 5, c: 5 }, 5, 0, 1)).toEqual({ turn: 0, round: 2 });
    expect(nextTurn(order, { a: 5, b: 1, c: 5 }, 5, 1, 2)).toEqual({ turn: 1, round: 3 });
    expect(nextTurn(order, { a: 5, b: 1, c: 1 }, 5, 2, 1)).toEqual({ turn: 1, round: 2 });
  });

  it('is null when nobody has an open slot', () => {
    expect(nextTurn(order, { a: 5, b: 5, c: 5 }, 5, 0, 1)).toBeNull();
    expect(nextTurn([], {}, 5, 0, 1)).toBeNull();
  });

  it('counts teams missing from counts as empty', () => {
    expect(nextTurn(order, {}, 5, 0, 1)).toEqual({ turn: 1, round: 1 });
  });
});

describe('firstTurn / startRound', () => {
  it('starts with the first team, lap 1', () => {
    expect(firstTurn(['a', 'b'], { a: 0, b: 1 }, 5)).toEqual({ turn: 0, round: 1 });
    expect(startRound(['a', 'b'], { a: 0, b: 1 }, 5, 3, NOW)).toEqual({
      kind: 'randomiser',
      order: ['a', 'b'],
      turn: 0,
      round: 1,
      picks: [],
      done: false,
      started_at: NOW,
    });
  });

  it('skips a first team that is already full; done when nobody can go or the pool is empty', () => {
    expect(firstTurn(['a', 'b'], { a: 5, b: 1 }, 5)).toEqual({ turn: 1, round: 1 });
    expect(firstTurn(['a', 'b'], { a: 5, b: 5 }, 5)).toBeNull();
    expect(startRound(['a'], { a: 5 }, 5, 3, NOW).done).toBe(true);
    expect(startRound(['a'], { a: 0 }, 5, 0, NOW).done).toBe(true);
  });
});

describe('applyPick / advanceRound', () => {
  it('records picks in order and plays laps until the pool is empty', () => {
    const counts: Record<string, number> = { a: 0, b: 1 };
    let pool = 4;
    let state = startRound(['a', 'b'], counts, 10, pool, NOW);
    const turns: string[] = [];
    while (!state.done) {
      const team = state.order[state.turn];
      turns.push(`${team}@${state.round}`);
      const r = applyPick(state, { player_id: `p${pool}`, team_id: team, at: NOW, by: 'captain' }, counts, 10, pool);
      expect(r.pick.seq).toBe(state.picks.length + 1);
      counts[team]++;
      pool--;
      state = r.state;
    }
    expect(turns).toEqual(['a@1', 'b@1', 'a@2', 'b@2']);
    expect(state.picks.map(p => p.seq)).toEqual([1, 2, 3, 4]);
    expect(state.picks.map(p => p.team_id)).toEqual(['a', 'b', 'a', 'b']);
  });

  it('is done when every team is full, even with players left', () => {
    const counts = { a: 4, b: 5 };
    const state = startRound(['a', 'b'], counts, 5, 10, NOW);
    expect(state.turn).toBe(0);
    const r = applyPick(state, { player_id: 'p', team_id: 'a', at: NOW, by: 'admin' }, counts, 5, 10);
    expect(r.state.done).toBe(true);
    expect(r.pick).toMatchObject({ seq: 1, by: 'admin', team_id: 'a' });
    // The input state is not mutated.
    expect(state.picks).toEqual([]);
  });

  it('a skip moves the turn without a pick; the only team left with slots goes again next lap', () => {
    const state = startRound(['a', 'b', 'c'], { a: 0, b: 0, c: 0 }, 5, 9, NOW);
    expect(advanceRound(state, { a: 0, b: 0, c: 0 }, 5, 9)).toMatchObject({ turn: 1, round: 1, done: false });
    const lastOne = { ...state, turn: 2 };
    expect(advanceRound(lastOne, { a: 5, b: 5, c: 3 }, 5, 9)).toMatchObject({ turn: 2, round: 2, done: false });
    expect(advanceRound(state, { a: 0, b: 0, c: 0 }, 5, 0).done).toBe(true);
  });
});

describe('squad reveal', () => {
  it('may start from the auction, done, or an ended randomiser round', () => {
    expect(canStartReveal('auction', null)).toBe(true);
    expect(canStartReveal('done', null)).toBe(true);
    expect(canStartReveal('randomiser', { kind: 'randomiser', done: true })).toBe(true);
    expect(canStartReveal('randomiser', { kind: 'randomiser', done: false })).toBe(false);
    expect(canStartReveal('squad_reveal', { kind: 'squad_reveal' })).toBe(false);
  });

  it('checks an admin-chosen order', () => {
    expect(revealOrderProblem(['a', 'b'], ['a', 'b', 'c'])).toBeNull();
    expect(revealOrderProblem([], ['a'])).toMatch(/at least one/);
    expect(revealOrderProblem(['a', 'a'], ['a'])).toMatch(/twice/);
    expect(revealOrderProblem(['a', 'z'], ['a'])).toMatch(/not in this tournament/);
  });

  it('starts on the first team', () => {
    expect(startReveal(['b', 'a'], NOW)).toEqual({ kind: 'squad_reveal', order: ['b', 'a'], index: 0, step_at: NOW, started_at: NOW });
  });
});

describe('automation is inert outside the live auction', () => {
  const base: AutomationFields = {
    status: 'active',
    current_player_id: null,
    current_bidder_team_id: null,
    bid_count: 0,
    timer_seconds: 20,
    bid_reset_seconds: 15,
    timer_started_at: null,
    auto_sell: true,
    auto_draw: true,
    updated_at: NOW,
  };
  it('draws in the auction phase (or with no phase), never in the others', () => {
    expect(nextAutoAction(base, 3)?.kind).toBe('draw');
    expect(nextAutoAction({ ...base, phase: 'auction' }, 3)?.kind).toBe('draw');
    expect(nextAutoAction({ ...base, phase: null }, 3)?.kind).toBe('draw');
    for (const phase of ['randomiser', 'squad_reveal', 'done']) {
      expect(nextAutoAction({ ...base, phase }, 3)).toBeNull();
      expect(nextAutoAction({ ...base, phase, current_player_id: 'p', timer_started_at: NOW }, 3)).toBeNull();
    }
  });
});
