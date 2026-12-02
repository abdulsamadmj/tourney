import type { AuctionPlayer, Player, Team } from '@/types/database.types';
import type { LiveAuctionState } from './types';

/** The most recently finished lot (sold or unsold), for the "Last lot" row under the bids. */
export interface LastLot {
  /** auction_players row id (stable React key). */
  id: string;
  player: Player | null;
  status: 'sold' | 'unsold';
  /** Winning team (sold only). */
  team: Team | null;
  /** Final price (sold only). */
  price: number | null;
}

const ms = (s: string | null) => (s ? Date.parse(s) || 0 : 0);

/**
 * The latest sold or unsold lot, skipping `excludePlayerId` (the player on screen, e.g. during the
 * sold ceremony the just-sold player is still the hero, so the row shows the lot before it).
 */
export function lastLotOf(live: Pick<LiveAuctionState, 'sold' | 'unsold' | 'teamsById'>, excludePlayerId?: string | null): LastLot | null {
  const pick = (rows: AuctionPlayer[]) => rows.find(r => r.player_id !== excludePlayerId) ?? null;
  const s = pick(live.sold);
  const u = pick(live.unsold);
  const ap = s && u ? (ms(u.auctioned_at) > ms(s.auctioned_at) ? u : s) : s ?? u;
  if (!ap) return null;
  const sold = ap.status === 'sold';
  return {
    id: ap.id,
    player: ap.player ?? null,
    status: sold ? 'sold' : 'unsold',
    team: sold ? ap.winning_team ?? (ap.winning_team_id ? live.teamsById[ap.winning_team_id] ?? null : null) : null,
    price: sold ? ap.final_price : null,
  };
}

/**
 * Lot number in the order lots are actually auctioned (players are drawn at random, so the
 * catalogue's order_index means nothing on screen): a finished lot's position by auctioned_at,
 * anyone else (in the ring, just nominated) is the next number.
 */
export function lotNumberOf(live: Pick<LiveAuctionState, 'sold' | 'unsold'>, playerId: string | null | undefined): number | null {
  if (!playerId) return null;
  const done = [...live.sold, ...live.unsold].sort((a, b) => ms(a.auctioned_at) - ms(b.auctioned_at));
  const i = done.findIndex(a => a.player_id === playerId);
  return i >= 0 ? i + 1 : done.length + 1;
}
