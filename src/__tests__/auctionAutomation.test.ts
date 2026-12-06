import { describe, expect, it } from 'vitest';
import { AUTO_DRAW_GAP_MS, AUTO_SELL_GRACE_MS, clockEndsAt, clockSeconds, nextAutoAction, type AutomationFields } from '@/lib/auction/clock';
import { allocateRandomly, fairShuffle } from '@/lib/auction/randomiser';

const T0 = '2026-12-05T10:00:00.000Z';
const t0 = Date.parse(T0);

const base: AutomationFields = {
  status: 'active',
  current_player_id: 'p1',
  current_bidder_team_id: null,
  bid_count: 0,
  timer_seconds: 20,
  bid_reset_seconds: 15,
  timer_started_at: T0,
  auto_sell: true,
  auto_draw: true,
  updated_at: T0,
};

describe('bid clock', () => {
  it('opens at timer_seconds and resets to bid_reset_seconds after a bid', () => {
    expect(clockSeconds(base)).toBe(20);
    expect(clockSeconds({ ...base, bid_count: 3 })).toBe(15);
    expect(clockSeconds({ ...base, bid_count: 1, bid_reset_seconds: null })).toBe(15);
    expect(clockEndsAt(base)).toBe(t0 + 20_000);
    expect(clockEndsAt({ ...base, bid_count: 1 })).toBe(t0 + 15_000);
    expect(clockEndsAt({ ...base, current_player_id: null })).toBeNull();
    expect(clockEndsAt({ ...base, timer_started_at: null })).toBeNull();
  });
});

describe('nextAutoAction', () => {
  it('sells to the leader, or marks unsold, just after the clock runs out', () => {
    expect(nextAutoAction({ ...base, current_bidder_team_id: 't1', bid_count: 2 }, 5)).toEqual({ kind: 'sell', at: t0 + 15_000 + AUTO_SELL_GRACE_MS });
    expect(nextAutoAction(base, 5)).toEqual({ kind: 'unsold', at: t0 + 20_000 + AUTO_SELL_GRACE_MS });
  });

  it('does nothing in the ring without auto sell, and never while not active', () => {
    expect(nextAutoAction({ ...base, auto_sell: false }, 5)).toBeNull();
    expect(nextAutoAction({ ...base, auto_sell: 0 }, 5)).toBeNull();
    for (const status of ['paused', 'pending', 'completed'] as const) expect(nextAutoAction({ ...base, status }, 5)).toBeNull();
    expect(nextAutoAction(null, 5)).toBeNull();
  });

  it('draws the next player a gap after the ring empties, while the pool has players', () => {
    const empty = { ...base, current_player_id: null, timer_started_at: null };
    expect(nextAutoAction(empty, 4)).toEqual({ kind: 'draw', at: t0 + AUTO_DRAW_GAP_MS });
    expect(nextAutoAction(empty, 0)).toBeNull();
    expect(nextAutoAction({ ...empty, auto_draw: false }, 4)).toBeNull();
    expect(nextAutoAction({ ...empty, auto_draw: 1, auto_sell: 0 }, 4)?.kind).toBe('draw');
    // The tournament has moved on (group draw, matches): no more automatic draws.
    expect(nextAutoAction(empty, 4, 'setup')?.kind).toBe('draw');
    expect(nextAutoAction(empty, 4, null)?.kind).toBe('draw');
    for (const stage of ['group_draw', 'group_stage', 'knockout_draw', 'knockout', 'completed']) expect(nextAutoAction(empty, 4, stage)).toBeNull();
  });
});

describe('randomiser', () => {
  /** Deterministic index source cycling through fixed values. */
  const seq = (values: number[]) => {
    let i = 0;
    return (n: number) => values[i++ % values.length] % n;
  };

  it('fills squads evenly and never past the cap', () => {
    const players = Array.from({ length: 9 }, (_, i) => `p${i}`);
    const teams = [
      { id: 'a', members: 4 },
      { id: 'b', members: 2 },
      { id: 'c', members: 3 },
    ];
    const out = allocateRandomly(players, teams, 6);
    // Room: a 2, b 4, c 3 = 9.
    expect(out).toHaveLength(9);
    const per = (id: string) => out.filter(o => o.teamId === id).length;
    expect([per('a'), per('b'), per('c')]).toEqual([2, 4, 3]);
    expect(new Set(out.map(o => o.playerId)).size).toBe(9);
  });

  it('always gives the next player to a team with the fewest players', () => {
    const teams = [
      { id: 'a', members: 5 },
      { id: 'b', members: 3 },
      { id: 'c', members: 3 },
    ];
    for (let run = 0; run < 50; run++) {
      const counts: Record<string, number> = { a: 5, b: 3, c: 3 };
      for (const { teamId } of allocateRandomly(['x', 'y', 'z', 'w'], teams, 10)) {
        const fewest = Math.min(...Object.values(counts));
        expect(counts[teamId]).toBe(fewest);
        counts[teamId]++;
      }
    }
  });

  it('leaves players unsold when every team is full', () => {
    const out = allocateRandomly(['p1', 'p2', 'p3'], [{ id: 'a', members: 9 }, { id: 'b', members: 10 }], 10);
    expect(out).toHaveLength(1);
    expect(out[0].teamId).toBe('a');
    expect(allocateRandomly(['p1'], [{ id: 'a', members: 10 }], 10)).toEqual([]);
  });

  it('shuffles with the given index source (Fisher-Yates) and keeps every item', () => {
    expect(fairShuffle(['a', 'b', 'c', 'd'], seq([0]))).toEqual(['b', 'c', 'd', 'a']);
    const big = Array.from({ length: 30 }, (_, i) => i);
    expect([...fairShuffle(big)].sort((x, y) => x - y)).toEqual(big);
  });

  it('picks among tied teams without bias (roughly uniform over many runs)', () => {
    const hits: Record<string, number> = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 3000; i++) {
      const [first] = allocateRandomly(['p'], [{ id: 'a', members: 1 }, { id: 'b', members: 1 }, { id: 'c', members: 1 }], 5);
      hits[first.teamId]++;
    }
    for (const n of Object.values(hits)) expect(n).toBeGreaterThan(850);
  });
});
