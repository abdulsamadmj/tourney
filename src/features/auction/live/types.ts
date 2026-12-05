import type {
  Auction,
  AuctionPlayer,
  Bid,
  Player,
  Team,
  Tournament,
  TournamentSettings,
} from '@/types/database.types';

export type AuctionStatus = Auction['status'];

/** Fields shared by every auction event. */
interface AuctionEventBase {
  /** Unique, stable id (use as React key). */
  id: string;
  /** Monotonic sequence number within one useLiveAuction instance (higher = newer). */
  seq: number;
  /** Client timestamp (ms) when the event was detected. */
  at: number;
}

/** A new player entered the ring. */
export interface NominatedEvent extends AuctionEventBase {
  type: 'nominated';
  player: Player;
  startingBid: number;
  auctionPlayer: AuctionPlayer | null;
}

/** A new bid was placed (one event per bid row, oldest first). */
export interface BidEvent extends AuctionEventBase {
  type: 'bid';
  bid: Bid;
  team: Team | null;
  amount: number;
  /** Price before this bid (the starting bid for the first bid on a player). */
  previousAmount: number | null;
  /** Team that held the lead before this bid (null for the opening bid). */
  previousTeam: Team | null;
  /** amount − previousAmount (null when previousAmount is unknown). */
  delta: number | null;
  player: Player | null;
}

/** The in-ring player was sold. */
export interface SoldEvent extends AuctionEventBase {
  type: 'sold';
  player: Player;
  team: Team | null;
  price: number;
  bidCount: number;
}

/** The in-ring player left the ring unsold (or passed). */
export interface UnsoldEvent extends AuctionEventBase {
  type: 'unsold';
  player: Player;
}

/** Auction session status changed (pending / active / paused / completed). */
export interface StatusEvent extends AuctionEventBase {
  type: 'status';
  from: AuctionStatus | null;
  to: AuctionStatus;
}

export type AuctionEvent = NominatedEvent | BidEvent | SoldEvent | UnsoldEvent | StatusEvent;
export type AuctionEventType = AuctionEvent['type'];
/** Events the overlay host can show (status changes are not overlays). */
export type OverlayEvent = NominatedEvent | BidEvent | SoldEvent | UnsoldEvent;

export interface LiveAuctionState {
  /** True until the first snapshot has loaded. */
  loading: boolean;
  /** Last load error (the previous snapshot is kept on screen). */
  error: Error | null;
  tournament: Tournament | null;
  settings: TournamentSettings | null;
  auction: Auction | null;
  /** The opening bid clock as saved (auction.timer_seconds above is the current window's length). */
  openingSeconds: number | null;
  /** Player currently in the ring (null when the ring is empty). */
  currentPlayer: Player | null;
  /** auction_players row for the in-ring player. */
  currentAuctionPlayer: AuctionPlayer | null;
  /** Team holding the highest bid (with wallet + members), null before the first bid. */
  currentBidderTeam: Team | null;
  /** All teams with `wallet` and `members` (as dataService.getTeams returns them). */
  teams: Team[];
  teamsById: Record<string, Team>;
  /** Recent bids across the auction, NEWEST FIRST, `team` filled in (≈30). */
  bids: Bid[];
  /** Bids on the in-ring player only, newest first. */
  currentBids: Bid[];
  /** Every auction_players row, ordered by order_index. */
  auctionPlayers: AuctionPlayer[];
  /** Still to be nominated, ordered by order_index. */
  upcoming: AuctionPlayer[];
  /** Sold rows, most recently sold first. */
  sold: AuctionPlayer[];
  /** Unsold / passed rows, most recent first. */
  unsold: AuctionPlayer[];
  /** Players the randomiser placed in a team (free, no bids), most recent first. Not in `sold`. */
  randomised: AuctionPlayer[];
  /** Bounded queue (last 50) of detected events, NEWEST LAST. */
  events: AuctionEvent[];
  lastEvent: AuctionEvent | null;
  /** Seconds left on the bid clock (fractional, ≥ 0), null when no timer is running. Ticks every 250ms. */
  timeLeft: number | null;
  /** timeLeft / the current clock window in 0..1, null when no timer. `auction.timer_seconds` is that window. */
  timerFraction: number | null;
  /** Epoch ms when the bid clock hits zero (null if no timer). Use with useCountdown() for rAF-smooth timers. */
  timerEndsAt: number | null;
  /** Force a reload (also diffs and may emit events). */
  refresh: () => Promise<void>;
}
