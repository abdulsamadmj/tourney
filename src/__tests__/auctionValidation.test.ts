import { describe, it, expect, beforeEach } from 'vitest';
import { dataService } from '../lib/supabase/dataService';

describe('Auction Validation & Atomic Transactions', () => {
  beforeEach(() => {
    dataService.resetDemoData();
  });

  it('rejects a bid when team has insufficient tokens', async () => {
    const tournamentId = 'a0000000-0000-0000-0000-000000000001';
    const playerId = 'd0000000-0000-0000-0000-000000000001';
    const teamId = 'b0000000-0000-0000-0000-000000000001';

    // Team has 1000 tokens, attempting to bid 1500
    await expect(
      dataService.placeBid(tournamentId, playerId, teamId, 1500)
    ).rejects.toThrow(/Insufficient tokens/);
  });

  it('allows a valid bid within budget and updates auction state', async () => {
    const tournamentId = 'a0000000-0000-0000-0000-000000000001';
    const playerId = 'd0000000-0000-0000-0000-000000000001';
    const teamId = 'b0000000-0000-0000-0000-000000000001';

    const result = await dataService.placeBid(tournamentId, playerId, teamId, 80);
    expect(result.success).toBe(true);

    const session = await dataService.getAuctionSession(tournamentId);
    expect(session?.current_bid).toBe(80);
    expect(session?.current_bidder_team_id).toBe(teamId);
  });

  it('prevents the same team from outbidding their own leading bid', async () => {
    const tournamentId = 'a0000000-0000-0000-0000-000000000001';
    const playerId = 'd0000000-0000-0000-0000-000000000001';
    const teamId = 'b0000000-0000-0000-0000-000000000001';

    await dataService.placeBid(tournamentId, playerId, teamId, 80);

    await expect(
      dataService.placeBid(tournamentId, playerId, teamId, 100)
    ).rejects.toThrow(/Your team already holds the highest bid/);
  });

  it('atomically sells player, deducts tokens from wallet, and adds to squad', async () => {
    const tournamentId = 'a0000000-0000-0000-0000-000000000001';
    const playerId = 'd0000000-0000-0000-0000-000000000001';
    const teamId = 'b0000000-0000-0000-0000-000000000001';

    // Place winning bid of 150
    await dataService.placeBid(tournamentId, playerId, teamId, 150);

    // Finalize sale
    const saleResult = await dataService.sellPlayer(tournamentId, playerId);
    expect(saleResult.success).toBe(true);

    // Check winning team wallet: 1000 - 150 = 850 remaining
    const team = await dataService.getTeam(teamId);
    expect(team?.wallet?.spent_tokens).toBe(150);

    // Check squad contains acquired player
    const member = team?.members?.find((m) => m.player_id === playerId);
    expect(member).toBeDefined();
    expect(member?.acquisition_price).toBe(150);
    expect(member?.assignment_type).toBe('auction_acquired');

    // Ring should now be cleared
    const session = await dataService.getAuctionSession(tournamentId);
    expect(session?.current_player_id).toBeNull();
    expect(session?.current_bid).toBe(0);
  });
});
