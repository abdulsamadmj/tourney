import { describe, expect, it } from 'vitest';
import type { RandomiserRoundState } from '@/types/database.types';
import { boardTally } from '../tally';

const member = (player_id: string) => ({ player_id }) as never;

const state: RandomiserRoundState = {
  kind: 'randomiser',
  order: ['a', 'b', 'c'],
  turn: 0,
  round: 1,
  done: false,
  started_at: '2026-12-05T10:00:00.000Z',
  picks: [
    { seq: 1, player_id: 'p1', team_id: 'b', at: '2026-12-05T10:01:00.000Z', by: 'captain' },
    { seq: 2, player_id: 'p2', team_id: 'c', at: '2026-12-05T10:02:00.000Z', by: 'captain' },
  ],
};

const live = {
  teamsById: {
    a: { members: [member('x1'), member('x2')] },
    b: { members: [member('y1'), member('p1')] },
    c: { members: [member('z1'), member('z2'), member('p2')] },
  },
  unsold: [1, 2, 3, 4],
};

describe('boardTally', () => {
  it('hides queued picks from the list and the squad counts', () => {
    const t = boardTally(live, state, [`${state.started_at}#2`], 3);
    expect(t.shownPicks.map(p => p.seq)).toEqual([1]);
    expect(t.filled('c')).toBe(2);
    expect(t.openOf('c')).toBe(1);
    expect(t.left).toBe(5);
  });

  it('lists picks newest first and finds the next open team', () => {
    const t = boardTally(live, state, [], 3);
    expect(t.shownPicks.map(p => p.seq)).toEqual([2, 1]);
    // c is full (3 / 3): the next after a is b
    expect(t.openOf('c')).toBe(0);
    expect(t.nextId).toBe('b');
  });

  it('has no next team once the round is done', () => {
    expect(boardTally(live, { ...state, done: true }, [], 3).nextId).toBeNull();
  });
});
