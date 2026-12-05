import { describe, expect, it } from 'vitest';
import type { RandomiserRoundState } from '@/types/database.types';
import { boardCounts, CARD_ASPECT, standSizes } from '../layout';

describe('home-colours standSizes', () => {
  it('fits the tallest line and the bench on the stage', () => {
    const s = standSizes('stage', 1920, 1080, [1, 2, 3, 1], 3);
    expect(s.cardH * 3).toBeLessThan(1080 * 0.84);
    expect(s.benchH).toBeLessThanOrEqual(s.cardH);
    expect(s.benchCols).toBe(1);
  });
  it('fits the widest row across a phone', () => {
    const s = standSizes('phone', 390, 844, [1, 4, 4, 2], 2);
    expect(s.cardH * CARD_ASPECT * 4).toBeLessThan(390);
    expect(s.cardH * 5).toBeLessThan(844 * 0.88);
  });
  it('uses two bench columns past three subs', () => {
    expect(standSizes('stage', 1920, 1080, [1, 2, 3, 1], 5).benchCols).toBe(2);
  });
});

describe('home-colours boardCounts', () => {
  const state: RandomiserRoundState = {
    kind: 'randomiser',
    order: ['a', 'b', 'c'],
    turn: 0,
    round: 1,
    picks: [
      { seq: 1, player_id: 'p1', team_id: 'a', at: '2026-12-05T10:00:00Z', by: 'captain' },
      { seq: 2, player_id: 'p2', team_id: 'b', at: '2026-12-05T10:01:00Z', by: 'captain' },
    ],
    done: false,
    started_at: '2026-12-05T09:59:00Z',
  } as RandomiserRoundState;
  const live = {
    teamsById: {
      a: { members: [{ player_id: 'x' }, { player_id: 'p1' }] },
      b: { members: [{ player_id: 'p2' }, { player_id: 'y' }, { player_id: 'z' }] },
      c: { members: [{ player_id: 'q' }, { player_id: 'r' }] },
    },
    unsold: [1, 2, 3],
  } as never;

  it('hides queued picks from counts and the pick list', () => {
    const k = boardCounts(live, state, [`${state.started_at}#2`], 3);
    expect(k.filled('b')).toBe(2);
    expect(k.openOf('b')).toBe(1);
    expect(k.shown.map(p => p.seq)).toEqual([1]);
    expect(k.left).toBe(4);
  });
  it('skips full teams for next', () => {
    expect(boardCounts(live, state, [], 3).nextId).toBe('c');
  });
});
