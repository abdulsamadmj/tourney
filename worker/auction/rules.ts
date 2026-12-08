/**
 * Auction validation rules, ported from the Supabase RPCs (place_bid, sell_player,
 * mark_player_unsold, nominate_player in supabase/migrations/*_rpc_functions.sql and
 * *_security_hardening.sql). Pure functions over a state snapshot: the AuctionRoom
 * Durable Object loads the snapshot, calls these inside its serialised queue, then
 * writes. Unit-tested in worker/__tests__/rules.test.ts.
 *
 * Where the two SQL versions differ, the stricter rule that the UI already follows wins
 * (see docs/cloudflare/MIGRATION.md, "Auction rules").
 */
import type { Actor } from '../auth/session';

export interface RuleError {
  status: 400 | 401 | 403 | 404 | 409 | 422;
  code: string;
  message: string;
}

export type RuleResult = RuleError | null;

export interface AuctionState {
  id: string;
  tournament_id: string;
  status: 'pending' | 'active' | 'paused' | 'completed';
  current_player_id: string | null;
  current_bid: number;
  current_bidder_team_id: string | null;
  bid_count: number;
  /** auctions.phase (0010); absent = 'auction'. */
  phase?: string | null;
}

export interface BidSettings {
  min_starting_bid: number;
  bid_increment: number;
  max_squad_size: number;
}

export interface TeamState {
  id: string;
  tournament_id: string;
  /** The sign-in account of the team's captain: its flagged player's players.user_id (0021), or null. */
  captain_user_id: string | null;
}

export interface WalletState {
  allocated_tokens: number;
  spent_tokens: number;
}

export const err = (status: RuleError['status'], code: string, message: string): RuleError => ({ status, code, message });

const PHASE_LABEL: Record<string, string> = {
  auction: 'the live auction',
  randomiser: 'the randomiser round',
  squad_reveal: 'the squad reveal',
  done: 'the end of the auction',
};

/**
 * 409 `wrong_phase` unless the auction is in `expected` (docs/design/ROUNDS_AND_REVEAL.md): bids,
 * nominations, sales, unsold, randomise and requeue only work in the live auction.
 */
export function checkPhase(auction: { phase?: string | null } | null, expected = 'auction'): RuleResult {
  const phase = auction?.phase ?? 'auction';
  if (phase === expected) return null;
  return err(409, 'wrong_phase', `Not available during ${PHASE_LABEL[phase] ?? phase}.`);
}

/** Smallest valid bid: the starting price for the first bid, then current + increment. */
export function requiredBid(auction: Pick<AuctionState, 'current_bid' | 'current_bidder_team_id'>, settings: BidSettings): number {
  const increment = settings.bid_increment || 10;
  const minStart = settings.min_starting_bid || 50;
  return auction.current_bidder_team_id ? auction.current_bid + increment : Math.max(auction.current_bid, minStart);
}

export interface BidInput {
  tournamentId: string;
  playerId: string;
  teamId: string;
  amount: number;
}

export interface BidContext {
  actor: Actor;
  auction: AuctionState | null;
  team: TeamState | null;
  /** Status of the player's auction_players row (null if not in the catalogue). */
  auctionPlayerStatus: string | null;
  settings: BidSettings | null;
  wallet: WalletState | null;
  squadCount: number;
}

/**
 * place_bid. Captains bid for their own team; admins may place a bid for any team
 * (the admin console's "proxy bid", allowed by the original RPC).
 */
export function checkBid(input: BidInput, ctx: BidContext): RuleResult {
  const { actor, auction, team, settings, wallet } = ctx;
  if (!Number.isInteger(input.amount) || input.amount <= 0) return err(400, 'invalid_amount', 'Bid amount must be a positive whole number.');
  if (!team || team.tournament_id !== input.tournamentId) return err(404, 'team_not_found', 'Team does not belong to this tournament.');
  if (actor.role === 'captain' && team.captain_user_id !== actor.userId) {
    return err(403, 'not_team_captain', 'You are not the captain of this team.');
  }
  if (actor.role !== 'captain' && actor.role !== 'admin') return err(403, 'forbidden', 'Only captains can place bids.');
  if (!settings) return err(404, 'settings_not_found', 'Tournament settings not found.');
  if (!auction) return err(404, 'auction_not_found', 'Auction session not found.');
  if (auction.status !== 'active') return err(409, 'auction_not_active', `Auction is not active (status: ${auction.status}).`);
  if (!auction.current_player_id || auction.current_player_id !== input.playerId) {
    return err(409, 'player_not_in_ring', 'This player is not currently in the auction ring.');
  }
  if (ctx.auctionPlayerStatus !== 'in_ring') return err(409, 'player_not_in_ring', 'Player status is not in_ring.');
  if (auction.current_bidder_team_id === input.teamId) {
    return err(409, 'already_leading', 'Your team already holds the highest bid');
  }
  const required = requiredBid(auction, settings);
  if (input.amount < required) {
    return err(409, 'bid_too_low', `Bid must be at least ${required} TKN (current bid ${auction.current_bid}).`);
  }
  if (!wallet) return err(404, 'wallet_not_found', 'Team wallet not found');
  const available = wallet.allocated_tokens - wallet.spent_tokens;
  if (available < input.amount) {
    return err(422, 'insufficient_tokens', `Insufficient tokens. Available: ${available}, Bid: ${input.amount}`);
  }
  const maxSquad = settings.max_squad_size || 10;
  if (ctx.squadCount >= maxSquad) return err(422, 'squad_full', `Squad is full (max ${maxSquad} players)`);
  return null;
}

export interface SellContext {
  actor: Actor;
  auction: AuctionState | null;
  wallet: WalletState | null;
}

/** sell_player: admin only, the player must be in the ring with a leading bid the team can afford. */
export function checkSell(playerId: string, ctx: SellContext): RuleResult {
  if (ctx.actor.role !== 'admin') return err(403, 'admin_only', 'Only admins can finalize player sales.');
  const { auction } = ctx;
  if (!auction) return err(404, 'auction_not_found', 'Auction session not found.');
  if (auction.current_player_id !== playerId) return err(409, 'player_not_in_ring', 'This player is not currently in the ring.');
  if (!auction.current_bidder_team_id) return err(409, 'no_bids', 'No bids have been placed for this player.');
  if (!ctx.wallet) return err(404, 'wallet_not_found', 'Team wallet not found');
  if (ctx.wallet.allocated_tokens - ctx.wallet.spent_tokens < auction.current_bid) {
    return err(422, 'insufficient_tokens', 'Team does not have enough tokens to finalize this purchase.');
  }
  return null;
}

/** mark_player_unsold: admin only. The RPC did not check the ring; we require the player to be in it. */
export function checkUnsold(playerId: string, ctx: { actor: Actor; auction: AuctionState | null }): RuleResult {
  if (ctx.actor.role !== 'admin') return err(403, 'admin_only', 'Only admins can mark players unsold.');
  if (!ctx.auction) return err(404, 'auction_not_found', 'Auction session not found.');
  if (ctx.auction.current_player_id !== playerId) return err(409, 'player_not_in_ring', 'This player is not currently in the ring.');
  return null;
}

export interface NominateContext {
  actor: Actor;
  auction: AuctionState | null;
  auctionPlayerStatus: string | null;
  settings: BidSettings | null;
}

/** nominate_player: admin only, the player must be in the catalogue and not already sold. */
export function checkNominate(startingBid: number | undefined, ctx: NominateContext): RuleResult {
  if (ctx.actor.role !== 'admin') return err(403, 'admin_only', 'Only admins can nominate players.');
  if (!ctx.auction) return err(404, 'auction_not_found', 'Auction session not found.');
  if (ctx.auctionPlayerStatus === null) return err(404, 'player_not_in_catalogue', 'Player is not in the auction pool.');
  if (ctx.auctionPlayerStatus === 'sold') return err(409, 'already_sold', 'Player has already been sold.');
  if (startingBid !== undefined && (!Number.isInteger(startingBid) || startingBid <= 0)) {
    return err(400, 'invalid_starting_bid', 'Starting bid must be a positive whole number.');
  }
  return null;
}

/** Starting bid used by nominate_player: explicit value, else the tournament minimum, else 50. */
export function nominationStartingBid(startingBid: number | undefined, settings: BidSettings | null): number {
  return startingBid ?? settings?.min_starting_bid ?? 50;
}

export const AUCTION_STATUSES = ['pending', 'active', 'paused', 'completed'] as const;

export function checkStatusChange(status: unknown, ctx: { actor: Actor; auction: AuctionState | null }): RuleResult {
  if (ctx.actor.role !== 'admin') return err(403, 'admin_only', 'Only admins can change the auction status.');
  if (typeof status !== 'string' || !(AUCTION_STATUSES as readonly string[]).includes(status)) {
    return err(400, 'invalid_status', `Status must be one of ${AUCTION_STATUSES.join(', ')}.`);
  }
  if (!ctx.auction) return err(404, 'auction_not_found', 'Auction session not found.');
  return null;
}
