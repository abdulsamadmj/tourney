import { describe, expect, it } from 'vitest';
import { currentLotBids } from '../features/auction/live/useLiveAuction';

const bid = (id: string, player_id: string, at: number) => ({ id, player_id, created_at: new Date(Date.UTC(2026, 11, 5, 10, 0, at)).toISOString() });

describe('currentLotBids', () => {
  // p1 had two bids in an earlier lot (then unsold / sale undone, back in the ring).
  const history = [bid('n2', 'p1', 50), bid('n1', 'p1', 40), bid('x', 'p2', 30), bid('o2', 'p1', 20), bid('o1', 'p1', 10)];

  it('shows no bids for a player back in the ring before anyone bids on this lot', () => {
    expect(currentLotBids(history, 'p1', 0)).toEqual([]);
  });

  it('shows only this lot\'s bids (the newest bid_count), in the original order', () => {
    expect(currentLotBids(history, 'p1', 2).map(b => b.id)).toEqual(['n2', 'n1']);
    expect(currentLotBids(history, 'p1', 1).map(b => b.id)).toEqual(['n2']);
  });

  it('keeps every bid when the count covers them all', () => {
    expect(currentLotBids(history, 'p1', 9).map(b => b.id)).toEqual(['n2', 'n1', 'o2', 'o1']);
    expect(currentLotBids(history, 'p2', 1).map(b => b.id)).toEqual(['x']);
  });
});
