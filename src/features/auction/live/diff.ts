import type { Auction, AuctionPlayer, Bid, Player, Team, Tournament, TournamentSettings } from '@/types/database.types';
import type { AuctionEvent } from './types';

/** One consistent read of everything the live auction screen needs. */
export interface LiveSnapshot {
  tournament: Tournament;
  settings: TournamentSettings;
  auction: Auction | null;
  auctionPlayers: AuctionPlayer[];
  teams: Team[];
  /** Newest first. */
  bids: Bid[];
}

/** Distributive Omit so each union member keeps its own fields. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type AuctionEventDraft = DistributiveOmit<AuctionEvent, 'id' | 'seq' | 'at'>;

const byCreatedAsc = (a: Bid, b: Bid) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

function findPlayer(snap: LiveSnapshot, playerId: string | null | undefined): Player | null {
  if (!playerId) return null;
  if (snap.auction?.current_player_id === playerId && snap.auction.current_player) return snap.auction.current_player;
  const ap = snap.auctionPlayers.find(row => row.player_id === playerId);
  return ap?.player ?? null;
}

function findTeam(snap: LiveSnapshot, teamId: string | null | undefined): Team | null {
  if (!teamId) return null;
  return snap.teams.find(t => t.id === teamId) ?? null;
}

/**
 * Compare two snapshots and describe what happened in between.
 * Order of emitted drafts: status → bids (oldest first) → sold/unsold → nominated.
 * `seenBidIds` is updated in place; bids already in it never emit again.
 * When `prev` is null (first load) nothing is emitted, but all bids are marked seen.
 */
export function diffSnapshots(
  prev: LiveSnapshot | null,
  next: LiveSnapshot,
  seenBidIds: Set<string>
): AuctionEventDraft[] {
  const drafts: AuctionEventDraft[] = [];

  if (!prev) {
    next.bids.forEach(b => seenBidIds.add(b.id));
    return drafts;
  }

  const pa = prev.auction;
  const na = next.auction;

  // 1. Status
  if (na && pa?.status !== na.status) {
    drafts.push({ type: 'status', from: pa?.status ?? null, to: na.status });
  }

  // 2. New bids, oldest first
  // bids arrive newest first: reverse, then stable-sort so same-millisecond bids keep their order
  const fresh = next.bids.filter(b => !seenBidIds.has(b.id)).reverse().sort(byCreatedAsc);
  // Running "previous" price/leader per player, seeded from the previous snapshot
  const running = new Map<string, { amount: number | null; team: Team | null }>();
  if (pa?.current_player_id) {
    running.set(pa.current_player_id, {
      amount: pa.current_bid ?? null,
      team: findTeam(next, pa.current_bidder_team_id) ?? pa.current_bidder_team ?? null,
    });
  }
  for (const bid of fresh) {
    seenBidIds.add(bid.id);
    const before = running.get(bid.player_id) ?? {
      amount: next.auctionPlayers.find(r => r.player_id === bid.player_id)?.starting_bid ?? null,
      team: null,
    };
    const team = findTeam(next, bid.team_id) ?? bid.team ?? null;
    drafts.push({
      type: 'bid',
      bid: { ...bid, team: team ?? bid.team },
      team,
      amount: bid.amount,
      previousAmount: before.amount,
      previousTeam: before.team,
      delta: before.amount != null ? bid.amount - before.amount : null,
      player: findPlayer(next, bid.player_id) ?? findPlayer(prev, bid.player_id),
    });
    running.set(bid.player_id, { amount: bid.amount, team });
  }

  // 3. The previous in-ring player left the ring
  const leftId = pa?.current_player_id ?? null;
  if (leftId && na?.current_player_id !== leftId) {
    const row = next.auctionPlayers.find(r => r.player_id === leftId);
    const player = findPlayer(next, leftId) ?? findPlayer(prev, leftId);
    if (row && player) {
      if (row.status === 'sold') {
        const last = running.get(leftId);
        const newBidsForPlayer = fresh.filter(b => b.player_id === leftId).length;
        drafts.push({
          type: 'sold',
          player,
          team:
            findTeam(next, row.winning_team_id) ??
            row.winning_team ??
            last?.team ??
            findTeam(next, pa?.current_bidder_team_id) ??
            null,
          price: row.final_price ?? last?.amount ?? pa?.current_bid ?? 0,
          bidCount: Math.max((pa?.bid_count ?? 0) + newBidsForPlayer, newBidsForPlayer),
        });
      } else if (row.status === 'unsold' || row.status === 'passed') {
        drafts.push({ type: 'unsold', player });
      }
    }
  }

  // 4. A new player entered the ring
  const inId = na?.current_player_id ?? null;
  if (inId && inId !== leftId) {
    const player = findPlayer(next, inId);
    if (player) {
      const row = next.auctionPlayers.find(r => r.player_id === inId) ?? null;
      drafts.push({
        type: 'nominated',
        player,
        startingBid: row?.starting_bid ?? na?.current_bid ?? 0,
        auctionPlayer: row,
      });
    }
  }

  return drafts;
}
