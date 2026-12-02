import type { TournamentSettings } from '@/types/database.types';

/** Bidding rules from tournament settings, with the defaults the consoles have always used. */
export interface BidRules {
  increment: number;
  minStart: number;
  maxSquad: number;
  minSquad: number;
  minPrice: number;
}

export function bidRules(settings: TournamentSettings | null): BidRules {
  return {
    increment: settings?.bid_increment || 10,
    minStart: settings?.min_starting_bid || 50,
    maxSquad: settings?.max_squad_size || 10,
    minSquad: settings?.min_squad_size || 0,
    minPrice: settings?.min_player_acquisition_price || settings?.min_starting_bid || 0,
  };
}

/**
 * Highest bid a team can make without starving its squad: tokens left minus the minimum
 * price of every slot it still has to fill (to reach min squad size) after this player.
 * 0 when the squad is full.
 */
export function maxAffordableBid(left: number, members: number, rules: BidRules): number {
  if (members >= rules.maxSquad) return 0;
  const stillNeeded = Math.max(0, rules.minSquad - (members + 1));
  return Math.max(0, left - stillNeeded * rules.minPrice);
}
