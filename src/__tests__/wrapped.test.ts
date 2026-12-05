/**
 * Auction Wrapped engine (src/lib/auction/wrapped.ts): synthetic edge cases, and the real
 * SpaceBar Cup auction (fixtures/wrapped-spacebar-cup.json, fetched from the public API; its bids
 * are the newest 200 of 314, see the fixture's _meta) checked for internal consistency.
 */
import { describe, expect, it } from 'vitest';
import { buildWrapped, toMs, type WrappedInput } from '@/lib/auction/wrapped';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { fmtDuration, fmtMinutes, slidesFor } from '@/features/auction/wrapped/slides';
import { WRAPPED_SLIDES } from '@/features/auction/wrapped/contract';
import fixture from './fixtures/wrapped-spacebar-cup.json';

const T0 = Date.parse('2026-12-05T10:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

function base(): WrappedInput {
  return {
    tournament: { id: 't1', name: 'Test Cup', slug: 'test-cup', logo_url: null, tournament_date: '2026-12-05' },
    settings: { token_budget_per_team: 1000 },
    teams: [
      { id: 'A', name: 'Alpha', primary_color: '#ff0000', secondary_color: '#ffffff', logo_url: '/media/a.webp', wallet: { allocated_tokens: 900 } },
      { id: 'B', name: 'Bravo', primary_color: 'red', secondary_color: null },
      { id: 'C', name: 'Charlie' },
    ],
    players: [
      { id: 'p1', full_name: 'Player One', photo_url: '/media/p1.webp', position: 'FWD' },
      { id: 'p2', full_name: 'Player Two' },
      { id: 'p3', full_name: 'Player Three' },
      { id: 'p4', full_name: 'Player Four' },
    ],
    auctionPlayers: [],
    bids: [],
  };
}

describe('buildWrapped: edge cases', () => {
  it('no auction rows, no bids: zero totals and every stat null', () => {
    const w = buildWrapped(base());
    expect(w.totals).toEqual({ playersSold: 0, randomised: 0, unsold: 0, bids: 0, spent: 0, durationMin: null, averagePrice: null });
    for (const k of ['topSigning', 'mostCompetitive', 'biggestSpender', 'mostActive', 'rivalry', 'bargain', 'biggestJump', 'longestLot', 'quickestSale'] as const) {
      expect(w[k]).toBeNull();
    }
    expect(w.squads.map(s => [s.team.name, s.signings, s.spent, s.topBuy])).toEqual([
      ['Alpha', 0, 0, null],
      ['Bravo', 0, 0, null],
      ['Charlie', 0, 0, null],
    ]);
    expect(slidesFor(w)).toEqual(['intro', 'outro', 'summary']);
  });

  it('sales without bids (admin-entered prices): sale stats only', () => {
    const input = base();
    input.auctionPlayers = [
      { player_id: 'p1', status: 'sold', final_price: 120, winning_team_id: 'A', starting_bid: 50, auctioned_at: at(10), order_index: 0 },
      { player_id: 'p2', status: 'sold', final_price: 80, winning_team_id: 'B', starting_bid: 50, auctioned_at: at(20), order_index: 1 },
    ];
    const w = buildWrapped(input);
    expect(w.totals).toMatchObject({ playersSold: 2, bids: 0, spent: 200, durationMin: null, averagePrice: 100 });
    expect(w.topSigning).toMatchObject({ price: 120, bids: 0, player: { name: 'Player One' }, team: { name: 'Alpha' } });
    expect(w.bargain).toMatchObject({ price: 80, player: { name: 'Player Two' } });
    expect(w.mostCompetitive).toBeNull();
    expect(w.mostActive).toBeNull();
    expect(w.rivalry).toBeNull();
    expect(w.biggestJump).toBeNull();
    expect(w.longestLot).toBeNull();
    expect(w.quickestSale).toBeNull();
    expect(w.biggestSpender).toMatchObject({ team: { id: 'A' }, spent: 120, signings: 1, purse: 900, share: 0.6 });
  });

  it('randomiser-only: placements are not sales', () => {
    const input = base();
    input.auctionPlayers = [
      { player_id: 'p1', status: 'sold', final_price: 0, winning_team_id: 'A', allocation: 'random', auctioned_at: at(5) },
      { player_id: 'p2', status: 'sold', final_price: 0, winning_team_id: 'B', allocation: 'random', auctioned_at: at(6) },
      { player_id: 'p3', status: 'unsold' },
    ];
    const w = buildWrapped(input);
    expect(w.totals).toMatchObject({ playersSold: 0, randomised: 2, unsold: 1, spent: 0, averagePrice: null });
    expect(w.topSigning).toBeNull();
    expect(w.biggestSpender).toBeNull();
    expect(w.bargain).toBeNull();
    expect(w.squads.every(s => s.signings === 0)).toBe(true);
  });

  it('one team: no rivalry, but every single-club stat', () => {
    const input = base();
    input.teams = [input.teams[0]];
    input.auctionPlayers = [
      { player_id: 'p1', status: 'sold', final_price: 70, winning_team_id: 'A', starting_bid: 50, auctioned_at: at(40), order_index: 0 },
      { player_id: 'p2', status: 'sold', final_price: 50, winning_team_id: 'A', starting_bid: 50, auctioned_at: at(100), order_index: 1 },
    ];
    // a club can raise its own bid in the demo store; the engine still counts it
    input.bids = [
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(0) },
      { player_id: 'p1', team_id: 'A', amount: 70, created_at: at(20) },
      { player_id: 'p2', team_id: 'A', amount: 50, created_at: at(90) },
    ];
    const w = buildWrapped(input);
    expect(w.rivalry).toBeNull();
    expect(w.mostActive).toEqual({ team: expect.objectContaining({ id: 'A' }), bids: 3, lotsBidOn: 2 });
    expect(w.biggestSpender).toMatchObject({ spent: 120, signings: 2, share: 1 });
    expect(w.biggestJump).toMatchObject({ from: 50, to: 70, player: { id: 'p1' } });
    expect(w.longestLot).toMatchObject({ seconds: 20, player: { id: 'p1' } });
    expect(w.quickestSale).toMatchObject({ seconds: 10, player: { id: 'p2' }, price: 50 });
    expect(w.totals.durationMin).toBe(2); // first bid (0 s) to last sale (100 s)
    expect(w.squads).toHaveLength(1);
    expect(w.squads[0]).toMatchObject({ signings: 2, spent: 120, topBuy: { price: 70, player: { id: 'p1' } } });
  });

  it('ties: earliest wins for price ties, more lots then name for activity, names for rivalry', () => {
    const input = base();
    input.auctionPlayers = [
      { player_id: 'p1', status: 'sold', final_price: 100, winning_team_id: 'A', starting_bid: 50, auctioned_at: at(30), order_index: 0 },
      { player_id: 'p2', status: 'sold', final_price: 100, winning_team_id: 'B', starting_bid: 50, auctioned_at: at(90), order_index: 1 },
      { player_id: 'p3', status: 'sold', final_price: 60, winning_team_id: 'C', starting_bid: 50, auctioned_at: at(150), order_index: 2 },
      { player_id: 'p4', status: 'sold', final_price: 60, winning_team_id: 'C', starting_bid: 50, auctioned_at: at(200), order_index: 3 },
    ];
    input.bids = [
      // p1: A, B, A  (A-B pair)
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(0) },
      { player_id: 'p1', team_id: 'B', amount: 60, created_at: at(5) },
      { player_id: 'p1', team_id: 'A', amount: 100, created_at: at(10) },
      // p2: B, A, B  (A-B pair, same jump of 40 later)
      { player_id: 'p2', team_id: 'B', amount: 50, created_at: at(60) },
      { player_id: 'p2', team_id: 'A', amount: 60, created_at: at(65) },
      { player_id: 'p2', team_id: 'B', amount: 100, created_at: at(70) },
      // p3, p4: C alone
      { player_id: 'p3', team_id: 'C', amount: 60, created_at: at(140) },
      { player_id: 'p4', team_id: 'C', amount: 60, created_at: at(190) },
    ];
    const w = buildWrapped(input);
    expect(w.topSigning?.player.id).toBe('p1'); // 100 vs 100: sold earlier
    expect(w.bargain?.player.id).toBe('p3'); // 60 vs 60: sold earlier
    // A and B both placed 3 bids on 2 lots; Alpha wins on name
    expect(w.mostActive).toMatchObject({ team: { id: 'A' }, bids: 3, lotsBidOn: 2 });
    expect(w.rivalry).toMatchObject({ a: { id: 'A' }, b: { id: 'B' }, lots: 2, bidsBetween: 6 });
    // most bids: p1 and p2 both 3 bids, same price -> earlier first bid
    expect(w.mostCompetitive).toMatchObject({ player: { id: 'p1' }, bids: 3, clubs: 2, startPrice: 50, price: 100, team: { id: 'A' } });
    // jump of 40 on both lots -> the earlier one, credited to the raiser
    expect(w.biggestJump).toMatchObject({ player: { id: 'p1' }, team: { id: 'A' }, from: 60, to: 100 });
    // longest: both 10 s -> earlier
    expect(w.longestLot).toMatchObject({ player: { id: 'p1' }, seconds: 10 });
    // biggest spender: A 100 (1), B 100 (1), C 120 (2) -> C
    expect(w.biggestSpender).toMatchObject({ team: { id: 'C' }, spent: 120, signings: 2, purse: 1000 });
    // squads: C 120, then A/B 100 with 1 signing each -> by name
    expect(w.squads.map(s => s.team.id)).toEqual(['C', 'A', 'B']);
    // team colours: 'red' is not a hex colour -> null; missing -> null
    expect(w.squads.find(s => s.team.id === 'B')?.team.primary).toBeNull();
    expect(w.squads.find(s => s.team.id === 'A')?.team).toMatchObject({ primary: '#ff0000', logoUrl: '/media/a.webp' });
  });

  it('unsold lots count for competition and longest lot, not for sales', () => {
    const input = base();
    input.auctionPlayers = [
      { player_id: 'p1', status: 'unsold', starting_bid: 50, order_index: 0 },
      { player_id: 'p2', status: 'sold', final_price: 50, winning_team_id: 'A', auctioned_at: at(200), order_index: 1 },
    ];
    input.bids = [
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(0) },
      { player_id: 'p1', team_id: 'B', amount: 60, created_at: at(30) },
      { player_id: 'p2', team_id: 'A', amount: 50, created_at: at(180) },
    ];
    const w = buildWrapped(input);
    expect(w.totals).toMatchObject({ playersSold: 1, unsold: 1, bids: 3 });
    expect(w.mostCompetitive).toMatchObject({ player: { id: 'p1' }, team: null, price: null, bids: 2 });
    expect(w.longestLot).toMatchObject({ player: { id: 'p1' }, team: null, seconds: 30 });
    expect(w.bargain).toBeNull(); // one sale only: it would repeat the top signing
  });

  it('bids arriving out of order are sorted by time; SQLite timestamps parse as UTC', () => {
    expect(toMs('2026-12-05 10:00:00')).toBe(T0);
    expect(toMs('2026-12-05T10:00:00')).toBe(T0);
    expect(toMs('2026-12-05T10:00:00.000Z')).toBe(T0);
    expect(Number.isNaN(toMs(null))).toBe(true);
    const input = base();
    input.auctionPlayers = [{ player_id: 'p1', status: 'sold', final_price: 90, winning_team_id: 'B', auctioned_at: at(50) }];
    input.bids = [
      { player_id: 'p1', team_id: 'B', amount: 90, created_at: at(40) },
      { player_id: 'p1', team_id: 'A', amount: 50, created_at: at(0) },
      { player_id: 'p1', team_id: 'B', amount: 60, created_at: '2026-12-05 10:00:10' },
    ];
    const w = buildWrapped(input);
    expect(w.biggestJump).toMatchObject({ from: 60, to: 90, team: { id: 'B' } });
    expect(w.quickestSale).toMatchObject({ seconds: 50 });
    expect(w.longestLot).toMatchObject({ seconds: 40 });
  });

  it('never returns a rating', () => {
    const input = base();
    (input.players[0] as Record<string, unknown>).rating = 99;
    input.auctionPlayers = [{ player_id: 'p1', status: 'sold', final_price: 50, winning_team_id: 'A' }];
    expect(JSON.stringify(buildWrapped(input))).not.toMatch(/rating/i);
  });
});

describe('sample and slides', () => {
  it('formats durations', () => {
    expect([fmtDuration(45), fmtDuration(142), fmtDuration(3725)]).toEqual(['45s', '2:22', '1:02:05']);
    expect([fmtMinutes(40), fmtMinutes(94)]).toEqual(['40 min', '1h 34m']);
  });

  it('the sample is internally consistent and shows every slide', () => {
    const s = SAMPLE_WRAPPED;
    expect(s.squads.reduce((n, q) => n + q.spent, 0)).toBe(s.totals.spent);
    expect(s.squads.reduce((n, q) => n + q.signings, 0)).toBe(s.totals.playersSold);
    expect(Math.max(...s.squads.map(q => q.topBuy?.price ?? 0))).toBe(s.topSigning?.price);
    expect(slidesFor(s)).toEqual([...WRAPPED_SLIDES]);
  });
});

describe('buildWrapped: SpaceBar Cup (real auction, 2026-12-05)', () => {
  const input = fixture as unknown as WrappedInput & { teams: { wallet: { spent_tokens: number } }[] };
  const w = buildWrapped(input);
  const sold = input.auctionPlayers.filter(a => a.status === 'sold' && a.allocation !== 'random');

  it('prints the stats', () => {
    const name = (x: { name: string } | null | undefined) => x?.name ?? '-';
    const lines = [
      `sold ${w.totals.playersSold}, randomised ${w.totals.randomised}, unsold ${w.totals.unsold}, bids ${w.totals.bids} (fixture), spent ${w.totals.spent}, avg ${w.totals.averagePrice}, duration ${w.totals.durationMin} min`,
      `top signing: ${name(w.topSigning?.player)} -> ${name(w.topSigning?.team)} for ${w.topSigning?.price} (${w.topSigning?.bids} bids)`,
      `most competitive: ${name(w.mostCompetitive?.player)} ${w.mostCompetitive?.bids} bids, ${w.mostCompetitive?.clubs} clubs, ${w.mostCompetitive?.startPrice} -> ${w.mostCompetitive?.price} (${name(w.mostCompetitive?.team)})`,
      `biggest spender: ${name(w.biggestSpender?.team)} ${w.biggestSpender?.spent} on ${w.biggestSpender?.signings}, purse ${w.biggestSpender?.purse}, share ${w.biggestSpender?.share}`,
      `most active: ${name(w.mostActive?.team)} ${w.mostActive?.bids} bids on ${w.mostActive?.lotsBidOn} lots`,
      `rivalry: ${name(w.rivalry?.a)} v ${name(w.rivalry?.b)} on ${w.rivalry?.lots} lots, ${w.rivalry?.bidsBetween} bids`,
      `bargain: ${name(w.bargain?.player)} -> ${name(w.bargain?.team)} for ${w.bargain?.price}`,
      `biggest jump: ${name(w.biggestJump?.player)} ${w.biggestJump?.from} -> ${w.biggestJump?.to} by ${name(w.biggestJump?.team)}`,
      `longest lot: ${name(w.longestLot?.player)} ${w.longestLot?.seconds}s (${name(w.longestLot?.team)})`,
      `quickest sale: ${name(w.quickestSale?.player)} ${w.quickestSale?.seconds}s for ${w.quickestSale?.price} (${name(w.quickestSale?.team)})`,
      ...w.squads.map(s => `  ${s.team.name}: ${s.signings} for ${s.spent}, top ${name(s.topBuy?.player)} ${s.topBuy?.price ?? ''}`),
    ];
    console.log(`SpaceBar Cup Wrapped\n${lines.join('\n')}`);
    expect(lines.length).toBeGreaterThan(10);
  });

  it('totals match the auction rows', () => {
    expect(w.totals.playersSold).toBe(43);
    expect(w.totals.playersSold).toBe(sold.length);
    expect(w.totals.spent).toBe(sold.reduce((n, a) => n + (a.final_price ?? 0), 0));
    expect(w.totals.bids).toBe(input.bids.length);
    expect(w.totals.averagePrice).toBeCloseTo(w.totals.spent / w.totals.playersSold, 2);
  });

  it('squads add up, match the wallets and are sorted by spend', () => {
    expect(w.squads).toHaveLength(8);
    expect(w.squads.reduce((n, s) => n + s.spent, 0)).toBe(w.totals.spent);
    expect(w.squads.reduce((n, s) => n + s.signings, 0)).toBe(w.totals.playersSold);
    for (const s of w.squads) {
      const wallet = (fixture.teams.find(t => t.id === s.team.id)?.wallet ?? null) as { spent_tokens: number } | null;
      expect(s.spent).toBe(wallet?.spent_tokens);
    }
    for (let i = 1; i < w.squads.length; i++) expect(w.squads[i - 1].spent).toBeGreaterThanOrEqual(w.squads[i].spent);
  });

  it('top signing is the max price, bargain the min, spender the top squad', () => {
    const prices = sold.map(a => a.final_price ?? 0);
    expect(w.topSigning?.price).toBe(Math.max(...prices));
    expect(w.bargain?.price).toBe(Math.min(...prices));
    expect(w.biggestSpender?.team.id).toBe(w.squads[0].team.id);
    expect(w.biggestSpender?.spent).toBe(w.squads[0].spent);
    expect(w.biggestSpender?.purse).toBe(1000);
    const topRow = sold.find(a => a.player_id === w.topSigning?.player.id);
    expect(topRow?.winning_team_id).toBe(w.topSigning?.team.id);
  });

  it('bid stats agree with the raw bids', () => {
    const perLot = new Map<string, number>();
    const perTeam = new Map<string, number>();
    for (const b of input.bids) {
      perLot.set(b.player_id, (perLot.get(b.player_id) ?? 0) + 1);
      perTeam.set(b.team_id, (perTeam.get(b.team_id) ?? 0) + 1);
    }
    expect(w.mostCompetitive?.bids).toBe(Math.max(...perLot.values()));
    expect(w.mostActive?.bids).toBe(Math.max(...perTeam.values()));
    expect(w.mostActive?.lotsBidOn).toBe(new Set(input.bids.filter(b => b.team_id === w.mostActive?.team.id).map(b => b.player_id)).size);
    expect(w.biggestJump && w.biggestJump.to > w.biggestJump.from).toBe(true);
    expect(w.rivalry && w.rivalry.a.id !== w.rivalry.b.id).toBe(true);
    expect(w.rivalry!.lots).toBeGreaterThan(0);
    expect(w.longestLot!.seconds).toBeGreaterThanOrEqual(0);
    expect(w.quickestSale!.seconds).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(w)).not.toMatch(/rating/i);
  });

  it('is fast: 50 runs well under the Workers CPU budget', () => {
    const t = performance.now();
    for (let i = 0; i < 50; i++) buildWrapped(input);
    expect((performance.now() - t) / 50).toBeLessThan(5);
  });
});
