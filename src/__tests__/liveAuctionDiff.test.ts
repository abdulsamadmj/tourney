import { describe, it, expect, beforeEach } from 'vitest';
import { dataService } from '../lib/supabase/dataService';
import { diffSnapshots, type LiveSnapshot } from '../features/auction/live/diff';
import { monogram, readableInk } from '../features/auction/live/teamIdentity';

const T = 'a0000000-0000-0000-0000-000000000001';
const TEAM_A = 'b0000000-0000-0000-0000-000000000003';
const TEAM_B = 'b0000000-0000-0000-0000-000000000004';
const P1 = 'd0000000-0000-0000-0000-000000000001';

async function snap(): Promise<LiveSnapshot> {
  const { tournament, settings } = await dataService.getTournament();
  const auction = await dataService.getAuctionSession(T);
  return {
    tournament,
    settings,
    auction,
    auctionPlayers: await dataService.getAuctionPlayers(T),
    teams: await dataService.getTeams(T),
    bids: auction ? await dataService.getBids(auction.id, 30) : [],
  };
}

describe('live auction snapshot diff', () => {
  beforeEach(() => dataService.resetDemoData());

  it('seeds 16 pool players with auction rows and player 1 in the ring', async () => {
    const s = await snap();
    expect(s.auctionPlayers).toHaveLength(16);
    expect(s.auctionPlayers.map(a => a.order_index)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(s.auction?.current_player_id).toBe(P1);
    expect(s.auction?.status).toBe('active');
  });

  it('emits nothing on first load, then bid → sold → nominated in order', async () => {
    const seen = new Set<string>();
    const s0 = await snap();
    expect(diffSnapshots(null, s0, seen)).toEqual([]);

    await dataService.placeBid(T, P1, TEAM_A, 50);
    await dataService.placeBid(T, P1, TEAM_B, 70);
    const s1 = await snap();
    const bids = diffSnapshots(s0, s1, seen);
    expect(bids.map(e => e.type)).toEqual(['bid', 'bid']);
    const [b1, b2] = bids as Extract<(typeof bids)[number], { type: 'bid' }>[];
    expect(b1.previousAmount).toBe(50);
    expect(b1.previousTeam).toBeNull();
    expect(b2.amount).toBe(70);
    expect(b2.previousTeam?.id).toBe(TEAM_A);
    expect(b2.delta).toBe(20);

    // no duplicates on an unchanged reload
    expect(diffSnapshots(s1, await snap(), seen)).toEqual([]);

    await dataService.sellPlayer(T, P1);
    const next = s1.auctionPlayers.find(a => a.status === 'upcoming')!;
    await dataService.nominatePlayer(T, next.player_id, next.starting_bid);
    const s2 = await snap();
    const evs = diffSnapshots(s1, s2, seen);
    expect(evs.map(e => e.type)).toEqual(['sold', 'nominated']);
    const sold = evs[0] as Extract<(typeof evs)[number], { type: 'sold' }>;
    expect(sold.team?.id).toBe(TEAM_B);
    expect(sold.price).toBe(70);
    expect(sold.bidCount).toBe(2);
  });

  it('emits unsold and status changes', async () => {
    const seen = new Set<string>();
    const s0 = await snap();
    diffSnapshots(null, s0, seen);
    await dataService.markPlayerUnsold(T, P1);
    await dataService.updateAuctionStatus(T, 'paused');
    const evs = diffSnapshots(s0, await snap(), seen);
    expect(evs.map(e => e.type)).toEqual(['status', 'unsold']);
  });
});

describe('team identity helpers', () => {
  it('builds monograms', () => {
    expect(monogram('Neon Strikers FC')).toBe('NS');
    expect(monogram('Red Titans SC')).toBe('RT');
    expect(monogram('Apex')).toBe('AP');
    expect(monogram('Manchester United')).toBe('MA');
  });
  it('picks readable ink', () => {
    expect(readableInk('#f59e0b')).toBe('#0A0A0A');
    expect(readableInk('#7f1d1d')).toBe('#FFFFFF');
  });
});
