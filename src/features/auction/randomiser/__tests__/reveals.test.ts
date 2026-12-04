import { describe, expect, it } from 'vitest';
import type { AuctionPlayer, Team, TeamMember } from '@/types/database.types';
import {
  allocationKey,
  boardCounts,
  detectNewAllocations,
  enqueue,
  openSpots,
  randomAllocationsOf,
  revealTimings,
} from '../reveals';

const T = (s: number) => new Date(Date.UTC(2026, 11, 4, 20, 0, s)).toISOString();

function ap(id: string, over: Partial<AuctionPlayer> = {}): AuctionPlayer {
  return {
    id,
    tournament_id: 't1',
    player_id: `p-${id}`,
    order_index: 0,
    status: 'upcoming',
    starting_bid: 10,
    final_price: null,
    winning_team_id: null,
    auctioned_at: null,
    ...over,
  };
}

const rnd = (id: string, team: string, s: number, over: Partial<AuctionPlayer> = {}) =>
  ap(id, { status: 'sold', allocation: 'random', final_price: 0, winning_team_id: team, auctioned_at: T(s), ...over });

function team(id: string, playerIds: string[]): Team {
  return {
    id,
    tournament_id: 't1',
    name: `Team ${id}`,
    slug: id,
    logo_url: null,
    primary_color: '#ff0000',
    secondary_color: '#ffffff',
    captain_user_id: null,
    status: 'active',
    created_at: T(0),
    updated_at: T(0),
    members: playerIds.map(
      (pid, i): TeamMember => ({
        id: `${id}-m${i}`,
        tournament_id: 't1',
        team_id: id,
        player_id: pid,
        assignment_type: 'auction_acquired',
        acquisition_price: 0,
        jersey_number: null,
        assigned_at: T(0),
      })
    ),
  };
}

describe('randomAllocationsOf', () => {
  it('keeps only sold random allocations with a team, ordered by auctioned_at', () => {
    const rows = [
      rnd('c', 'A', 30),
      ap('sold-normally', { status: 'sold', winning_team_id: 'A', final_price: 50, auctioned_at: T(1) }),
      rnd('a', 'B', 10),
      ap('unsold', { status: 'unsold', allocation: null }),
      rnd('no-team', 'A', 5, { winning_team_id: null }),
      rnd('b', 'A', 20),
    ];
    expect(randomAllocationsOf(rows).map(a => a.auctionPlayer.id)).toEqual(['a', 'b', 'c']);
  });

  it('breaks auctioned_at ties by order_index', () => {
    const rows = [rnd('x', 'A', 10, { order_index: 5 }), rnd('y', 'A', 10, { order_index: 2 })];
    expect(randomAllocationsOf(rows).map(a => a.auctionPlayer.id)).toEqual(['y', 'x']);
  });
});

describe('detectNewAllocations', () => {
  it('first snapshot marks everything seen and queues nothing (no replay on load)', () => {
    const rows = [rnd('a', 'A', 1), rnd('b', 'B', 2)];
    const r = detectNewAllocations(null, rows);
    expect(r.fresh).toEqual([]);
    expect([...r.seen].sort()).toEqual(rows.map(allocationKey).sort());
  });

  it('later snapshots queue only unseen allocations, oldest first', () => {
    const first = detectNewAllocations(null, [rnd('a', 'A', 1), ap('u1', { status: 'unsold' }), ap('u2', { status: 'unsold' })]);
    const second = detectNewAllocations(first.seen, [rnd('a', 'A', 1), rnd('u2', 'B', 12), rnd('u1', 'A', 11)]);
    expect(second.fresh.map(a => a.auctionPlayer.id)).toEqual(['u1', 'u2']);
    const third = detectNewAllocations(second.seen, [rnd('a', 'A', 1), rnd('u2', 'B', 12), rnd('u1', 'A', 11)]);
    expect(third.fresh).toEqual([]);
  });

  it('an empty first snapshot still arms detection', () => {
    const first = detectNewAllocations(null, []);
    expect(first.fresh).toEqual([]);
    expect(detectNewAllocations(first.seen, [rnd('a', 'A', 1)]).fresh).toHaveLength(1);
  });

  it('a re-run of the same row (new auctioned_at) is a new allocation', () => {
    const first = detectNewAllocations(null, [rnd('a', 'A', 1)]);
    const again = detectNewAllocations(first.seen, [rnd('a', 'B', 99)]);
    expect(again.fresh.map(a => a.teamId)).toEqual(['B']);
  });
});

describe('enqueue', () => {
  it('appends without duplicates', () => {
    const [a, b, c] = randomAllocationsOf([rnd('a', 'A', 1), rnd('b', 'A', 2), rnd('c', 'A', 3)]);
    expect(enqueue([a, b], [b, c]).map(x => x.auctionPlayer.id)).toEqual(['a', 'b', 'c']);
    const q = [a];
    expect(enqueue(q, [])).toBe(q);
  });
});

describe('boardCounts', () => {
  const allocs = randomAllocationsOf([rnd('x', 'A', 1), rnd('y', 'A', 2), rnd('z', 'B', 3)]);
  // Snapshot is final: members already include p-x, p-y (A) and p-z (B).
  const teams = [team('A', ['p1', 'p2', 'p-x', 'p-y']), team('B', ['p3', 'p-z']), team('C', ['p4'])];

  it('subtracts pending allocations so nothing is double counted', () => {
    const before = boardCounts(teams, 5, allocs);
    expect(before.map(b => b.filled)).toEqual([2, 1, 1]);
    expect(openSpots(before)).toBe(3 + 4 + 4);
    const mid = boardCounts(teams, 5, allocs.slice(1), allocs.slice(0, 1));
    expect(mid.map(b => b.filled)).toEqual([3, 1, 1]);
    const after = boardCounts(teams, 5, [], allocs);
    expect(after.map(b => b.filled)).toEqual([4, 2, 1]);
  });

  it('does not subtract a pending allocation whose member row is missing, and adds it once revealed', () => {
    const lagging = [team('A', ['p1', 'p2']), team('B', ['p3']), team('C', [])];
    expect(boardCounts(lagging, 5, allocs).map(b => b.filled)).toEqual([2, 1, 0]);
    expect(boardCounts(lagging, 5, [], allocs).map(b => b.filled)).toEqual([4, 2, 0]);
  });

  it('never shows fewer slots than filled', () => {
    const full = boardCounts([team('A', ['1', '2', '3', '4', '5', '6'])], 5, []);
    expect(full[0]).toMatchObject({ slots: 6, filled: 6 });
  });
});

describe('revealTimings', () => {
  it('≈4.5 s per player, 3 s when more than 10 are queued', () => {
    expect(revealTimings(1).perPlayer).toBe(4500);
    expect(revealTimings(10).perPlayer).toBe(4500);
    expect(revealTimings(11).perPlayer).toBe(3000);
    expect(revealTimings(3).summary).toBe(6000);
  });
});
