import { describe, expect, it } from 'vitest';
import {
  checkBid,
  checkNominate,
  checkSell,
  checkStatusChange,
  checkUnsold,
  nominationStartingBid,
  requiredBid,
  type AuctionState,
  type BidContext,
} from '../auction/rules';
import type { Actor } from '../auth/session';

const T = 'tour-1';
const captain: Actor = { userId: 'cap-1', email: 'c@x.io', role: 'captain', displayName: 'Cap' };
const otherCaptain: Actor = { userId: 'cap-2', email: 'd@x.io', role: 'captain', displayName: 'Cap 2' };
const admin: Actor = { userId: 'adm', email: 'a@x.io', role: 'admin', displayName: 'Admin' };

const auction = (over: Partial<AuctionState> = {}): AuctionState => ({
  id: 'auc',
  tournament_id: T,
  status: 'active',
  current_player_id: 'p1',
  current_bid: 50,
  current_bidder_team_id: null,
  bid_count: 0,
  ...over,
});

const ctx = (over: Partial<BidContext> = {}): BidContext => ({
  actor: captain,
  auction: auction(),
  team: { id: 'team-1', tournament_id: T, captain_user_id: 'cap-1' },
  auctionPlayerStatus: 'in_ring',
  settings: { min_starting_bid: 50, bid_increment: 10, max_squad_size: 10 },
  wallet: { allocated_tokens: 1000, spent_tokens: 0 },
  squadCount: 4,
  ...over,
});

const bid = (amount: number, teamId = 'team-1', playerId = 'p1') => ({ tournamentId: T, playerId, teamId, amount });

describe('requiredBid', () => {
  const settings = { min_starting_bid: 50, bid_increment: 10, max_squad_size: 10 };
  it('first bid must reach the starting price (or the tournament minimum, whichever is higher)', () => {
    expect(requiredBid({ current_bid: 80, current_bidder_team_id: null }, settings)).toBe(80);
    expect(requiredBid({ current_bid: 0, current_bidder_team_id: null }, settings)).toBe(50);
  });
  it('later bids must beat the current bid by the increment', () => {
    expect(requiredBid({ current_bid: 120, current_bidder_team_id: 'team-2' }, settings)).toBe(130);
  });
});

describe('checkBid (place_bid)', () => {
  it('accepts a valid opening bid', () => {
    expect(checkBid(bid(50), ctx())).toBeNull();
  });

  it('accepts a valid raise over another team', () => {
    expect(checkBid(bid(70), ctx({ auction: auction({ current_bid: 60, current_bidder_team_id: 'team-2', bid_count: 1 }) }))).toBeNull();
  });

  it('rejects a captain bidding for a team they do not captain', () => {
    expect(checkBid(bid(60), ctx({ actor: otherCaptain }))?.status).toBe(403);
  });

  it('lets an admin place a proxy bid for any team', () => {
    expect(checkBid(bid(60), ctx({ actor: admin }))).toBeNull();
  });

  it('rejects a team from another tournament', () => {
    expect(checkBid(bid(60), ctx({ team: { id: 'team-1', tournament_id: 'other', captain_user_id: 'cap-1' } }))?.status).toBe(404);
  });

  it('rejects when the auction is paused or missing', () => {
    expect(checkBid(bid(60), ctx({ auction: auction({ status: 'paused' }) }))?.code).toBe('auction_not_active');
    expect(checkBid(bid(60), ctx({ auction: null }))?.status).toBe(404);
  });

  it('rejects a bid on a player who is not in the ring', () => {
    expect(checkBid(bid(60, 'team-1', 'p2'), ctx())?.code).toBe('player_not_in_ring');
    expect(checkBid(bid(60), ctx({ auctionPlayerStatus: 'sold' }))?.code).toBe('player_not_in_ring');
  });

  it('prevents the leading team from outbidding itself', () => {
    const r = checkBid(bid(100), ctx({ auction: auction({ current_bid: 80, current_bidder_team_id: 'team-1' }) }));
    expect(r?.message).toMatch(/Your team already holds the highest bid/);
  });

  it('rejects bids below the starting price or the increment', () => {
    expect(checkBid(bid(40), ctx())?.code).toBe('bid_too_low');
    expect(checkBid(bid(75), ctx({ auction: auction({ current_bid: 70, current_bidder_team_id: 'team-2' }) }))?.code).toBe('bid_too_low');
    expect(checkBid(bid(60), ctx({ auction: auction({ current_bid: 60 }) }))).toBeNull();
    expect(checkBid(bid(55), ctx({ auction: auction({ current_bid: 60 }) }))?.code).toBe('bid_too_low');
  });

  it('rejects bids above the wallet balance', () => {
    const r = checkBid(bid(300), ctx({ wallet: { allocated_tokens: 1000, spent_tokens: 750 } }));
    expect(r?.status).toBe(422);
    expect(r?.message).toBe('Insufficient tokens. Available: 250, Bid: 300');
    expect(checkBid(bid(250), ctx({ wallet: { allocated_tokens: 1000, spent_tokens: 750 } }))).toBeNull();
  });

  it('rejects when the squad is full', () => {
    expect(checkBid(bid(60), ctx({ squadCount: 10 }))?.code).toBe('squad_full');
    expect(checkBid(bid(60), ctx({ squadCount: 9 }))).toBeNull();
  });

  it('rejects non-integer or non-positive amounts', () => {
    expect(checkBid(bid(60.5), ctx())?.status).toBe(400);
    expect(checkBid(bid(0), ctx())?.status).toBe(400);
  });

  it('reports a missing wallet', () => {
    expect(checkBid(bid(60), ctx({ wallet: null }))?.code).toBe('wallet_not_found');
  });
});

describe('checkSell (sell_player)', () => {
  const wallet = { allocated_tokens: 1000, spent_tokens: 0 };
  const led = auction({ current_bid: 200, current_bidder_team_id: 'team-2', bid_count: 3 });
  it('is admin only', () => {
    expect(checkSell('p1', { actor: captain, auction: led, wallet })?.status).toBe(403);
  });
  it('requires the player in the ring and a leading bid', () => {
    expect(checkSell('p2', { actor: admin, auction: led, wallet })?.code).toBe('player_not_in_ring');
    expect(checkSell('p1', { actor: admin, auction: auction(), wallet })?.code).toBe('no_bids');
  });
  it('re-checks that the winner can still pay', () => {
    expect(checkSell('p1', { actor: admin, auction: led, wallet: { allocated_tokens: 1000, spent_tokens: 900 } })?.code).toBe('insufficient_tokens');
    expect(checkSell('p1', { actor: admin, auction: led, wallet })).toBeNull();
  });
});

describe('checkUnsold, checkNominate, checkStatusChange', () => {
  it('unsold is admin only and needs the player in the ring', () => {
    expect(checkUnsold('p1', { actor: captain, auction: auction() })?.status).toBe(403);
    expect(checkUnsold('p2', { actor: admin, auction: auction() })?.status).toBe(409);
    expect(checkUnsold('p1', { actor: admin, auction: auction() })).toBeNull();
  });

  it('nominate is admin only, catalogue players only, never a sold player', () => {
    const base = { auction: auction(), settings: { min_starting_bid: 50, bid_increment: 10, max_squad_size: 10 } };
    expect(checkNominate(undefined, { ...base, actor: captain, auctionPlayerStatus: 'upcoming' })?.status).toBe(403);
    expect(checkNominate(undefined, { ...base, actor: admin, auctionPlayerStatus: null })?.status).toBe(404);
    expect(checkNominate(undefined, { ...base, actor: admin, auctionPlayerStatus: 'sold' })?.status).toBe(409);
    expect(checkNominate(-5, { ...base, actor: admin, auctionPlayerStatus: 'upcoming' })?.status).toBe(400);
    expect(checkNominate(80, { ...base, actor: admin, auctionPlayerStatus: 'unsold' })).toBeNull();
  });

  it('nomination starting bid falls back to the tournament minimum, then 50', () => {
    expect(nominationStartingBid(80, { min_starting_bid: 60, bid_increment: 10, max_squad_size: 10 })).toBe(80);
    expect(nominationStartingBid(undefined, { min_starting_bid: 60, bid_increment: 10, max_squad_size: 10 })).toBe(60);
    expect(nominationStartingBid(undefined, null)).toBe(50);
  });

  it('status changes are admin only and limited to known statuses', () => {
    expect(checkStatusChange('paused', { actor: captain, auction: auction() })?.status).toBe(403);
    expect(checkStatusChange('frozen', { actor: admin, auction: auction() })?.status).toBe(400);
    expect(checkStatusChange('completed', { actor: admin, auction: auction() })).toBeNull();
  });
});
