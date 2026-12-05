/**
 * Auction replay timeline (src/lib/auction/replay.ts): lot-start inference, ordering, unsold lots,
 * randomiser picks, an undone sale, seek correctness (the state at t equals the state played up to
 * t), the snapshot -> live diff pipeline, and the real SpaceBar Cup auction
 * (fixtures/replay-spacebar-cup.json, public GET data; newest 200 of 314 bids, see its _meta).
 */
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  REPLAY_RULES,
  advanceReplayState,
  bidRuns,
  buildReplayTimeline,
  gapSkipTarget,
  lotAt,
  lotSeekTime,
  replayGaps,
  replayMomentFromSearch,
  replayStateAt,
  initialReplayState,
  type ReplayInput,
  type ReplayTimeline,
} from '@/lib/auction/replay';
import { indexReplay, replaySnapshot } from '@/features/auction/replay/snapshot';
import { diffSnapshots, type LiveSnapshot } from '@/features/auction/live/diff';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import fixture from './fixtures/replay-spacebar-cup.json';

const T0 = Date.parse('2026-12-05T10:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const sec = (tl: ReplayTimeline, t: number) => (Date.parse(tl.origin) + t - T0) / 1000;

const GAP = REPLAY_RULES.drawGapMs / 1000;
const GRACE = REPLAY_RULES.graceMs / 1000;

function base(over: Partial<ReplayInput> = {}): ReplayInput {
  return {
    tournament: { id: 't1', name: 'Test Cup', slug: 'test-cup', logo_url: null },
    auction: { id: 'a1', status: 'completed', phase: 'done', timer_seconds: 20, bid_reset_seconds: 15, auto_sell: 1, auto_draw: 1 },
    teams: [
      { id: 'A', name: 'Alpha', slug: 'alpha', primary_color: '#f00', secondary_color: '#fff', allocated_tokens: 1000, spent_tokens: 0 },
      { id: 'B', name: 'Bravo', slug: 'bravo', primary_color: '#00f', secondary_color: '#fff', allocated_tokens: 1000, spent_tokens: 0 },
    ],
    players: ['p1', 'p2', 'p3', 'p4', 'p5'].map(id => ({ id, full_name: `Player ${id}`, photo_url: null, position: 'MID' })),
    members: [],
    auctionPlayers: [],
    bids: [],
    ...over,
  };
}

/** Three lots: p1 sold (bids), p2 unsold (no bids), p3 sold after a long silence. */
function threeLots(): ReplayInput {
  return base({
    teams: [
      { id: 'A', name: 'Alpha', slug: 'alpha', allocated_tokens: 1000, spent_tokens: 70 },
      { id: 'B', name: 'Bravo', slug: 'bravo', allocated_tokens: 1000, spent_tokens: 50 },
    ],
    auctionPlayers: [
      { player_id: 'p1', order_index: 1, status: 'sold', starting_bid: 50, final_price: 70, winning_team_id: 'A', auctioned_at: at(15 + 15.8) },
      { player_id: 'p2', order_index: 2, status: 'unsold', starting_bid: 50, auctioned_at: at(70) },
      { player_id: 'p3', order_index: 3, status: 'sold', starting_bid: 50, final_price: 50, winning_team_id: 'B', auctioned_at: at(200 + 15.8) },
      { player_id: 'p4', order_index: 4, status: 'upcoming', starting_bid: 50 },
    ],
    bids: [
      { player_id: 'p1', team_id: 'B', amount: 50, created_at: at(10) },
      { player_id: 'p1', team_id: 'A', amount: 60, created_at: at(12) },
      { player_id: 'p1', team_id: 'A', amount: 70, created_at: at(15) },
      { player_id: 'p3', team_id: 'B', amount: 50, created_at: at(200) },
    ],
  });
}

describe('bidRuns', () => {
  it('cuts bids into runs of one player with rising amounts', () => {
    const runs = bidRuns([
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(1) },
      { player_id: 'p1', team_id: 'B', amount: 60, created_at: at(2) },
      { player_id: 'p2', team_id: 'A', amount: 50, created_at: at(30) },
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(60) },
      { player_id: 'p1', team_id: 'B', amount: 40, created_at: at(70) }, // amount drops: a new lot
    ]);
    expect(runs.map(r => [r.player_id, r.bids.length])).toEqual([
      ['p1', 2],
      ['p2', 1],
      ['p1', 1],
      ['p1', 1],
    ]);
  });

  it('sorts by time and keeps the input order for ties', () => {
    const runs = bidRuns([
      { player_id: 'p1', team_id: 'B', amount: 60, created_at: at(5) },
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(1) },
      { player_id: 'p1', team_id: 'A', amount: 70, created_at: at(5) },
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0].bids.map(b => b.amount)).toEqual([50, 60, 70]);
  });
});

describe('buildReplayTimeline: lot starts', () => {
  const tl = buildReplayTimeline(threeLots());
  const [l1, l2, l3] = tl.lots;

  it('numbers lots in the order they were auctioned, upcoming players have none', () => {
    expect(tl.lots.map(l => [l.n, l.player_id, l.outcome])).toEqual([
      [1, 'p1', 'sold'],
      [2, 'p2', 'unsold'],
      [3, 'p3', 'sold'],
    ]);
    expect(l1).toMatchObject({ team_id: 'A', price: 70, bids: 3 });
    expect(l2).toMatchObject({ team_id: null, price: null, bids: 0 });
  });

  it('first lot: opens maxLead before its first bid; the timeline starts a lead-in earlier', () => {
    expect(sec(tl, l1.start)).toBeCloseTo(10 - REPLAY_RULES.maxLeadMs / 1000, 3);
    expect(l1.start).toBe(REPLAY_RULES.leadInMs);
    expect(sec(tl, l1.end!)).toBeCloseTo(30.8, 3);
  });

  it('lot without bids: opens the opening clock plus the grace before it went unsold', () => {
    expect(sec(tl, l2.start)).toBeCloseTo(70 - 20 - GRACE, 3);
    expect(sec(tl, l2.end!)).toBeCloseTo(70, 3);
  });

  it('long silence before a first bid: the lot opens maxLead before it (an empty ring before)', () => {
    expect(sec(tl, l3.start)).toBeCloseTo(200 - REPLAY_RULES.maxLeadMs / 1000, 3);
  });

  it('a first bid soon after the draw gap: previous end + gap', () => {
    const t = buildReplayTimeline(
      base({
        auctionPlayers: [
          { player_id: 'p1', order_index: 1, status: 'sold', final_price: 50, winning_team_id: 'A', auctioned_at: at(25.8) },
          { player_id: 'p2', order_index: 2, status: 'sold', final_price: 50, winning_team_id: 'B', auctioned_at: at(36 + 15.8) },
        ],
        bids: [
          { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) },
          { player_id: 'p2', team_id: 'B', amount: 50, created_at: at(36) }, // 10.2 s after the sale
        ],
      }),
    );
    expect(sec(t, t.lots[1].start)).toBeCloseTo(25.8 + GAP, 3);
  });

  it('a first bid right after the previous lot: at most minLead before it, never before the previous end', () => {
    const t = buildReplayTimeline(
      base({
        auctionPlayers: [
          { player_id: 'p1', order_index: 1, status: 'sold', final_price: 50, winning_team_id: 'A', auctioned_at: at(25.8) },
          { player_id: 'p2', order_index: 2, status: 'sold', final_price: 50, winning_team_id: 'B', auctioned_at: at(44) },
        ],
        bids: [
          { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) },
          { player_id: 'p2', team_id: 'B', amount: 50, created_at: at(28) },
        ],
      }),
    );
    expect(sec(t, t.lots[1].start)).toBeCloseTo(27, 3);
    const t2 = buildReplayTimeline(
      base({
        auctionPlayers: [
          { player_id: 'p1', order_index: 1, status: 'sold', final_price: 50, winning_team_id: 'A', auctioned_at: at(25.8) },
          { player_id: 'p2', order_index: 2, status: 'sold', final_price: 50, winning_team_id: 'B', auctioned_at: at(42) },
        ],
        bids: [
          { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) },
          { player_id: 'p2', team_id: 'B', amount: 50, created_at: at(26.2) },
        ],
      }),
    );
    expect(sec(t2, t2.lots[1].start)).toBeCloseTo(25.8, 3);
  });

  it('manual draws use the shorter gap', () => {
    const input = base({
      auction: { id: 'a1', status: 'completed', timer_seconds: 20, bid_reset_seconds: 15, auto_sell: 0, auto_draw: 0 },
      auctionPlayers: [
        { player_id: 'p1', order_index: 1, status: 'sold', final_price: 50, winning_team_id: 'A', auctioned_at: at(30) },
        { player_id: 'p2', order_index: 2, status: 'sold', final_price: 50, winning_team_id: 'B', auctioned_at: at(60) },
      ],
      bids: [
        { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) },
        { player_id: 'p2', team_id: 'B', amount: 50, created_at: at(37) },
      ],
    });
    const t = buildReplayTimeline(input);
    expect(sec(t, t.lots[1].start)).toBeCloseTo(30 + REPLAY_RULES.manualGapMs / 1000, 3);
    expect(t.settings).toMatchObject({ auto_sell: false, auto_draw: false });
  });
});

describe('buildReplayTimeline: ordering and results', () => {
  const tl = buildReplayTimeline(threeLots());

  it('orders events by time; each lot reads lot_start, bids, result', () => {
    const times = tl.events.map(e => e.t);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(tl.events.map(e => e.type)).toEqual(['lot_start', 'bid', 'bid', 'bid', 'sold', 'lot_start', 'unsold', 'lot_start', 'bid', 'sold', 'end']);
    for (const l of tl.lots) {
      const mine = tl.events.filter(e => 'lot' in e && e.lot === l.n);
      expect(mine[0]).toMatchObject({ type: 'lot_start', t: l.start, player_id: l.player_id });
      expect(mine.every(e => e.t >= l.start && e.t <= l.end!)).toBe(true);
    }
  });

  it('the auction ends a ceremony after the last lot; the timeline a little later', () => {
    const end = tl.events[tl.events.length - 1];
    expect(end.type).toBe('end');
    expect(end.t - tl.lots[2].end!).toBe(REPLAY_RULES.outroMs);
    expect(tl.duration).toBe(end.t + REPLAY_RULES.tailMs);
    expect(tl.auction).toMatchObject({ id: 'a1', status: 'completed', finished: true });
  });

  it('an unfinished auction has no end event', () => {
    const t = buildReplayTimeline({ ...threeLots(), auction: { id: 'a1', status: 'active', timer_seconds: 20, bid_reset_seconds: 15 } });
    expect(t.events.some(e => e.type === 'end')).toBe(false);
    expect(t.auction.finished).toBe(false);
  });

  it('the final state matches the catalogue, wallets and squads', () => {
    const s = replayStateAt(tl, tl.duration);
    expect(s.status).toBe('completed');
    expect(s.phase).toBe('done');
    expect(s.ring).toBeNull();
    expect(s.rows.p1).toMatchObject({ status: 'sold', final_price: 70, winning_team_id: 'A' });
    expect(s.rows.p2).toMatchObject({ status: 'unsold', winning_team_id: null });
    expect(s.rows.p3).toMatchObject({ status: 'sold', final_price: 50, winning_team_id: 'B' });
    expect(s.rows.p4.status).toBe('upcoming');
    expect(s.spent).toEqual({ A: 70, B: 50 });
    expect(s.bidCount).toBe(4);
  });

  it('wallets move as the sales happen; base spend (adjustments) is there from the start', () => {
    const input = threeLots();
    input.teams[0].spent_tokens = 100; // 70 at auction + 30 assigned by the admin
    const t = buildReplayTimeline(input);
    expect(t.teams[0].base_spent).toBe(30);
    expect(replayStateAt(t, 0).spent.A).toBe(30);
    expect(replayStateAt(t, t.lots[0].end!).spent.A).toBe(100);
  });

  it('the ring follows the lot: price, leader, bid count, and the clock restarting on each bid', () => {
    const bid2 = tl.events.filter(e => e.type === 'bid')[1];
    const s = replayStateAt(tl, bid2.t);
    expect(s.ring).toMatchObject({ lot: 1, player_id: 'p1', current_bid: 60, leader: 'A', bid_count: 2, clock_t: bid2.t });
    expect(s.rows.p1.status).toBe('in_ring');
    expect(replayStateAt(tl, tl.lots[0].start - 1).ring).toBeNull();
    expect(replayStateAt(tl, tl.lots[0].start).ring).toMatchObject({ current_bid: 50, leader: null, bid_count: 0 });
  });

  it('only players the timeline mentions are sent; squad rows of catalogue players are dropped', () => {
    const input = threeLots();
    input.members = [
      { team_id: 'A', player_id: 'p5', assignment_type: 'pre_registered', acquisition_price: 0, assigned_at: at(-3600) },
      { team_id: 'A', player_id: 'p1', assignment_type: 'auction_acquired', acquisition_price: 70, assigned_at: at(31) },
    ];
    const t = buildReplayTimeline(input);
    expect(t.members).toEqual([{ team_id: 'A', player_id: 'p5', assignment_type: 'pre_registered', acquisition_price: 0, t: null }]);
    expect(t.players.map(p => p.id).sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });
});

describe('buildReplayTimeline: randomiser picks', () => {
  const input = base({
    auctionPlayers: [
      { player_id: 'p1', order_index: 1, status: 'sold', final_price: 50, winning_team_id: 'A', auctioned_at: at(25.8) },
      { player_id: 'p2', order_index: 2, status: 'sold', allocation: 'random', final_price: 0, winning_team_id: 'B', auctioned_at: at(300) },
      { player_id: 'p3', order_index: 3, status: 'sold', allocation: 'random', final_price: 0, winning_team_id: 'A', auctioned_at: at(312) },
    ],
    bids: [{ player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) }],
  });
  const tl = buildReplayTimeline(input);

  it('emits the round 3 s before the first pick and a pick per placement; picks are not lots', () => {
    expect(tl.lots.map(l => l.player_id)).toEqual(['p1']);
    const kinds = tl.events.map(e => e.type);
    expect(kinds).toEqual(['lot_start', 'bid', 'sold', 'round_start', 'random_pick', 'random_pick', 'end']);
    const round = tl.events.find(e => e.type === 'round_start')!;
    const firstPick = tl.events.find(e => e.type === 'random_pick')!;
    expect(firstPick.t - round.t).toBe(REPLAY_RULES.roundLeadMs);
    expect(firstPick).toMatchObject({ player_id: 'p2', team_id: 'B' });
  });

  it('the state shows the round and the placements (free, allocation random)', () => {
    const mid = tl.events.filter(e => e.type === 'random_pick')[0].t;
    const s = replayStateAt(tl, mid);
    expect(s.phase).toBe('randomiser');
    expect(s.picks).toEqual([{ player_id: 'p2', team_id: 'B', t: mid }]);
    expect(s.rows.p2).toMatchObject({ status: 'sold', allocation: 'random', final_price: 0, winning_team_id: 'B' });
    expect(s.rows.p3.status).toBe('upcoming');
    expect(replayStateAt(tl, tl.duration).phase).toBe('done');
  });
});

describe('buildReplayTimeline: an undone sale', () => {
  // p1 sold to A at 120, the sale undone, p2's lot, then p1 back in the ring and sold to B at 90.
  const input = base({
    teams: [
      { id: 'A', name: 'Alpha', allocated_tokens: 1000, spent_tokens: 50 }, // 120 refunded; p2 at 50
      { id: 'B', name: 'Bravo', allocated_tokens: 1000, spent_tokens: 90 },
    ],
    auctionPlayers: [
      { player_id: 'p1', order_index: 1, status: 'sold', starting_bid: 50, final_price: 90, winning_team_id: 'B', auctioned_at: at(120 + 15.8) },
      { player_id: 'p2', order_index: 2, status: 'sold', starting_bid: 50, final_price: 50, winning_team_id: 'A', auctioned_at: at(60 + 15.8) },
    ],
    bids: [
      { player_id: 'p1', team_id: 'B', amount: 100, created_at: at(10) },
      { player_id: 'p1', team_id: 'A', amount: 120, created_at: at(14) },
      { player_id: 'p2', team_id: 'A', amount: 50, created_at: at(60) },
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(110) },
      { player_id: 'p1', team_id: 'B', amount: 90, created_at: at(120) },
    ],
  });
  const tl = buildReplayTimeline(input);

  it('replays both lots of the player, with the bids of both', () => {
    expect(tl.lots.map(l => [l.player_id, l.outcome, l.team_id, l.price, l.bids])).toEqual([
      ['p1', 'undone', 'A', 120, 2],
      ['p2', 'sold', 'A', 50, 1],
      ['p1', 'sold', 'B', 90, 2],
    ]);
    expect(tl.events.filter(e => e.type === 'bid')).toHaveLength(5);
    // The undone lot ends when its clock would have run out after the last bid.
    expect(sec(tl, tl.lots[0].end!)).toBeCloseTo(14 + 15 + GRACE, 3);
  });

  it('sells, undoes just before the player comes back, then sells again', () => {
    const seq = tl.events.filter(e => e.type !== 'bid' && 'player_id' in e && e.player_id === 'p1').map(e => e.type);
    expect(seq).toEqual(['lot_start', 'sold', 'undo', 'lot_start', 'sold']);
    const undo = tl.events.find(e => e.type === 'undo')!;
    expect(undo).toMatchObject({ team_id: 'A', price: 120, t: tl.lots[2].start - 500 });
  });

  it('wallet and row follow the sale and the undo', () => {
    const sold = tl.events.find(e => e.type === 'sold')!;
    const undo = tl.events.find(e => e.type === 'undo')!;
    expect(tl.teams.find(t => t.id === 'A')!.base_spent).toBe(0);
    let s = replayStateAt(tl, sold.t);
    expect(s.rows.p1).toMatchObject({ status: 'sold', winning_team_id: 'A', final_price: 120 });
    expect(s.spent.A).toBe(120);
    s = replayStateAt(tl, undo.t);
    expect(s.rows.p1).toMatchObject({ status: 'unsold', winning_team_id: null });
    expect(s.spent.A).toBe(50);
    s = replayStateAt(tl, tl.duration);
    expect(s.rows.p1).toMatchObject({ status: 'sold', winning_team_id: 'B', final_price: 90 });
    expect(s.spent).toEqual({ A: 50, B: 90 });
  });

  it('a sale undone at the end (row unsold, with bids): undo at auctioned_at', () => {
    const t = buildReplayTimeline(
      base({
        auctionPlayers: [{ player_id: 'p1', order_index: 1, status: 'unsold', starting_bid: 50, auctioned_at: at(500) }],
        bids: [{ player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) }],
      }),
    );
    expect(t.lots.map(l => l.outcome)).toEqual(['undone']);
    const undo = t.events.find(e => e.type === 'undo')!;
    expect(sec(t, undo.t)).toBeCloseTo(500, 3);
    expect(replayStateAt(t, t.duration).rows.p1.status).toBe('unsold');
  });
});

/** Times worth checking: every event, just before and after it, and points in between. */
function probeTimes(tl: ReplayTimeline): number[] {
  const set = new Set<number>([0, tl.duration]);
  for (const e of tl.events) [e.t - 1, e.t, e.t + 1, e.t + 777].forEach(x => set.add(Math.max(0, Math.min(tl.duration, x))));
  for (let x = 0; x < tl.duration; x += 4321) set.add(x);
  return [...set].sort((a, b) => a - b);
}

function seekCheck(tl: ReplayTimeline) {
  const times = probeTimes(tl);
  let played = initialReplayState(tl);
  for (const t of times) {
    played = advanceReplayState(tl, played, t);
    expect(replayStateAt(tl, t), `t=${t}`).toEqual(played);
  }
}

describe('seek correctness', () => {
  it('the state at t equals the state built by playing to t (three lots, undone sale, picks)', () => {
    seekCheck(buildReplayTimeline(threeLots()));
    seekCheck(
      buildReplayTimeline(
        base({
          auctionPlayers: [
            { player_id: 'p1', order_index: 1, status: 'unsold', auctioned_at: at(500) },
            { player_id: 'p2', order_index: 2, status: 'sold', allocation: 'random', final_price: 0, winning_team_id: 'B', auctioned_at: at(600) },
          ],
          bids: [
            { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(10) },
            { player_id: 'p1', team_id: 'B', amount: 60, created_at: at(11) },
          ],
        }),
      ),
    );
  });

  it('playing in big jumps lands on the same state as small steps', () => {
    const tl = buildReplayTimeline(threeLots());
    const t = tl.lots[2].start + 500;
    const jump = advanceReplayState(tl, initialReplayState(tl), t);
    let small = initialReplayState(tl);
    for (let x = 0; x <= t; x += 250) small = advanceReplayState(tl, small, x);
    small = advanceReplayState(tl, small, t);
    expect(jump).toEqual(small);
  });

  it('advancing never mutates the earlier state', () => {
    const tl = buildReplayTimeline(threeLots());
    const s0 = replayStateAt(tl, 1000);
    const copy = JSON.parse(JSON.stringify(s0));
    advanceReplayState(tl, s0, tl.duration);
    expect(s0).toEqual(copy);
  });
});

describe('replay snapshots through the live diff', () => {
  const tournament = { id: 't1', name: 'Test Cup', slug: 'test-cup' } as Tournament;
  const settings = { tournament_id: 't1', token_budget_per_team: 1000, bid_increment: 10, max_squad_size: 10 } as TournamentSettings;

  /** Play the timeline event by event and collect what the live pipeline would announce. */
  function playThrough(tl: ReplayTimeline) {
    const ix = indexReplay(tl, tournament, settings);
    const origin = Date.parse(tl.origin);
    const toWall = (t: number) => origin + t;
    const seen = new Set<string>();
    let prev: LiveSnapshot | null = null;
    const out: string[] = [];
    let s = initialReplayState(tl);
    for (const t of [0, ...tl.events.map(e => e.t)]) {
      s = advanceReplayState(tl, s, t);
      const snap = replaySnapshot(ix, s, toWall);
      for (const d of diffSnapshots(prev, snap, seen)) {
        if (d.type === 'bid') out.push(`bid:${d.bid.player_id}:${d.team?.id}:${d.amount}`);
        else if (d.type === 'sold') out.push(`sold:${d.player.id}:${d.team?.id}:${d.price}`);
        else if (d.type === 'unsold') out.push(`unsold:${d.player.id}`);
        else if (d.type === 'nominated') out.push(`nominated:${d.player.id}:${d.startingBid}`);
        else out.push(`status:${d.to}`);
      }
      prev = snap;
    }
    return { out, ix };
  }

  it('emits nominated, bid, sold and unsold in the order they happened', () => {
    const { out } = playThrough(buildReplayTimeline(threeLots()));
    expect(out).toEqual([
      'nominated:p1:50',
      'bid:p1:B:50',
      'bid:p1:A:60',
      'bid:p1:A:70',
      'sold:p1:A:70',
      'nominated:p2:50',
      'unsold:p2',
      'nominated:p3:50',
      'bid:p3:B:50',
      'sold:p3:B:50',
      'status:completed',
    ]);
  });

  it('snapshots carry the ring, clock, wallets and squads like a live load', () => {
    const tl = buildReplayTimeline(threeLots());
    const ix = indexReplay(tl, tournament, settings);
    const origin = Date.parse(tl.origin);
    const bid2 = tl.events.filter(e => e.type === 'bid')[1];
    const snap = replaySnapshot(ix, replayStateAt(tl, bid2.t), t => origin + t);
    expect(snap.auction).toMatchObject({ status: 'active', current_player_id: 'p1', current_bid: 60, current_bidder_team_id: 'A', bid_count: 2 });
    // The clock restarted at the bid: bid_reset_seconds from then.
    expect(Date.parse(snap.auction!.timer_started_at!)).toBe(origin + bid2.t);
    expect(snap.bids.map(b => b.amount)).toEqual([60, 50]);
    expect(snap.auctionPlayers.find(r => r.player_id === 'p1')?.status).toBe('in_ring');
    const end = replaySnapshot(ix, replayStateAt(tl, tl.duration), t => origin + t);
    expect(end.teams.find(t => t.id === 'A')?.members?.map(m => m.player_id)).toEqual(['p1']);
    expect(end.teams.find(t => t.id === 'A')?.wallet?.spent_tokens).toBe(70);
    expect(end.auction?.phase).toBe('done');
  });

  it('at 2x the clock ends where the lot ends, in wall time', () => {
    const tl = buildReplayTimeline(threeLots());
    const ix = indexReplay(tl, tournament, settings);
    const w0 = 1_000_000;
    const lastBid = tl.events.filter(e => e.type === 'bid')[2];
    const toWall = (t: number) => w0 + (t - lastBid.t) / 2;
    const snap = replaySnapshot(ix, replayStateAt(tl, lastBid.t), toWall);
    const startedAt = Date.parse(snap.auction!.timer_started_at!);
    // clockEndsAt = timer_started_at + bid_reset_seconds: the wall time the 15 s run out at 2x.
    expect(startedAt + 15_000).toBe(w0 + 7_500);
  });
});

describe('gaps, lots and links', () => {
  const tl = buildReplayTimeline(threeLots());

  it('skips the empty ring between lots, keeping each ceremony and a beat before the next lot', () => {
    const gaps = replayGaps(tl);
    // p2 unsold at 70 s, p3 opens at 195 s: one long gap.
    const g = gaps.find(x => x.from === tl.lots[1].end! + 7000)!;
    expect(g).toBeDefined();
    expect(g.to).toBe(tl.lots[2].start - 1500);
    // Never inside a running lot.
    for (const gap of gaps) for (const l of tl.lots) expect(gap.to <= l.start || gap.from >= l.end!).toBe(true);
    expect(gapSkipTarget(gaps, g.from + 10)).toBe(g.to);
    expect(gapSkipTarget(gaps, tl.lots[0].start + 10)).toBeNull();
  });

  it('lotAt and lotSeekTime', () => {
    expect(lotAt(tl, 0)).toBeNull();
    expect(lotAt(tl, tl.lots[1].start)?.n).toBe(2);
    expect(lotAt(tl, tl.duration)?.n).toBe(3);
    expect(lotSeekTime(tl.lots[1])).toBe(tl.lots[1].start - 800);
  });

  it('?t= and ?lot= deep links', () => {
    expect(replayMomentFromSearch(tl, '?t=42')).toBe(42_000);
    expect(replayMomentFromSearch(tl, '?t=999999')).toBe(tl.duration);
    expect(replayMomentFromSearch(tl, '?lot=2')).toBe(lotSeekTime(tl.lots[1]));
    expect(replayMomentFromSearch(tl, '?lot=99')).toBeNull();
    expect(replayMomentFromSearch(tl, '?t=-3')).toBeNull();
    expect(replayMomentFromSearch(tl, '')).toBeNull();
  });
});

describe('buildReplayTimeline: SpaceBar Cup (real auction, 2026-12-05)', () => {
  const input = fixture as unknown as ReplayInput;
  const tl = buildReplayTimeline(input);
  const rows = new Map(input.auctionPlayers.map(r => [r.player_id, r]));

  it('replays 44 lots: 43 sold, 1 unsold, in the order they were auctioned', () => {
    expect(tl.lots).toHaveLength(44);
    expect(tl.lots.filter(l => l.outcome === 'sold')).toHaveLength(43);
    expect(tl.lots.filter(l => l.outcome === 'unsold').map(l => l.player_id)).toEqual(['2d3793b2-e932-469b-9a17-126f8b542124']);
    const byAuctioned = [...input.auctionPlayers].sort((a, b) => Date.parse(a.auctioned_at!) - Date.parse(b.auctioned_at!)).map(r => r.player_id);
    expect(tl.lots.map(l => l.player_id)).toEqual(byAuctioned);
    // Each lot ends exactly when its row says, and lots never overlap.
    tl.lots.forEach((l, i) => {
      expect(Date.parse(tl.origin) + l.end!).toBe(Date.parse(rows.get(l.player_id)!.auctioned_at!));
      if (i) expect(l.start).toBeGreaterThanOrEqual(tl.lots[i - 1].end!);
    });
  });

  it('every bid in the data is replayed, inside its lot, and the sold price is the last bid', () => {
    const bids = tl.events.filter(e => e.type === 'bid');
    expect(bids).toHaveLength(input.bids.length);
    for (const l of tl.lots.filter(x => x.bids > 0)) {
      const mine = bids.filter(b => b.lot === l.n);
      expect(mine).toHaveLength(l.bids);
      expect(mine[mine.length - 1].amount).toBe(l.price);
      // The clock ran out 15 s + the auto sell grace (and the room's latency) after the last bid.
      expect((l.end! - mine[mine.length - 1].t) / 1000).toBeGreaterThan(15.5);
      expect((l.end! - mine[mine.length - 1].t) / 1000).toBeLessThan(16.5);
      // Nomination inferred 1..5 s before the first bid.
      const lead = mine[0].t - l.start;
      expect(lead).toBeGreaterThanOrEqual(REPLAY_RULES.minLeadMs - 1);
      expect(lead).toBeLessThanOrEqual(REPLAY_RULES.maxLeadMs + 1);
    }
  });

  it('auto draw: a quick first bid puts the nomination 8 s after the previous sale', () => {
    const rahul = tl.lots.find(l => l.price === 540)!; // the top signing, 38 bids
    const prev = tl.lots[rahul.n - 2];
    expect(rahul.bids).toBe(38);
    expect(rahul.start - prev.end!).toBe(REPLAY_RULES.drawGapMs);
  });

  it('the last lot (no bids, unsold): opens the 20 s clock plus grace before it went unsold', () => {
    const last = tl.lots[tl.lots.length - 1];
    expect(last.outcome).toBe('unsold');
    expect(last.end! - last.start).toBe(20_000 + REPLAY_RULES.graceMs);
    expect(last.start).toBeGreaterThanOrEqual(tl.lots[tl.lots.length - 2].end!);
  });

  it('the final state agrees with the database: rows, prices, wallets', () => {
    const s = replayStateAt(tl, tl.duration);
    expect(s.status).toBe('completed');
    for (const r of input.auctionPlayers) {
      expect(s.rows[r.player_id]).toMatchObject({ status: r.status, final_price: r.final_price ?? null, winning_team_id: r.winning_team_id ?? null });
    }
    for (const t of input.teams) expect(s.spent[t.id]).toBe(t.spent_tokens);
    expect(tl.players).toHaveLength(input.players.length);
    expect(tl.members).toHaveLength(input.members!.length);
  });

  it('seeks correctly through the whole auction', () => {
    seekCheck(tl);
  });

  it('is compact and holds no contact details', () => {
    const json = JSON.stringify(tl);
    // ~75 KB raw for 200 bids, ~9 KB gzipped (ids repeat): what the edge sends.
    expect(json.length).toBeLessThan(120_000);
    expect(gzipSync(json).length).toBeLessThan(20_000);
    expect(json).not.toMatch(/email|phone|captain|rating/i);
    const minutes = tl.duration / 60_000;
    console.log(`SpaceBar Cup replay: ${tl.lots.length} lots, ${tl.events.length} events, ${minutes.toFixed(1)} min, ${(json.length / 1024).toFixed(1)} KB; gaps skipped: ${(replayGaps(tl).reduce((n, g) => n + g.to - g.from, 0) / 60_000).toFixed(1)} min`);
  });
});
