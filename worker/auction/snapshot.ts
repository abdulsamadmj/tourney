/**
 * Live auction snapshot pushed over the realtime socket.
 *
 * Every open auction screen used to refetch five endpoints after each change (tournament,
 * auction, catalogue, teams, bids). With ~110 viewers and ~400 auction events that is
 * ~200k Worker requests and >10M D1 row reads: beyond Workers Free (100k requests/day,
 * 5M D1 rows read/day). Instead the AuctionRoom builds this snapshot ONCE per change and
 * sends it to every socket (outgoing WebSocket messages are free); clients use it instead
 * of refetching. Same shapes as the REST endpoints, built by the same queries.
 * Only for public tournaments: anything else falls back to "changed, please refetch".
 */
import type { Auction, AuctionPlayer, Bid, Team, Tournament, TournamentSettings } from '../../src/types/database.types';
import { findSettings, findTournament, getAuction, listAuctionPlayers, listBids, listTeams } from '../db/queries';

export const SNAPSHOT_BID_LIMIT = 30;

export interface LiveSnapshot {
  tournament: Tournament;
  settings: TournamentSettings;
  /** With `phase` and the parsed `phase_state` (0010; decoded by worker/schema.ts). */
  auction: Auction | null;
  auctionPlayers: AuctionPlayer[];
  teams: Team[];
  /** Newest first, at most SNAPSHOT_BID_LIMIT. */
  bids: Bid[];
  bidLimit: number;
}

export async function buildLiveSnapshot(db: D1Database, tournamentId: string): Promise<LiveSnapshot | null> {
  const tournament = await findTournament(db, { id: tournamentId });
  if (!tournament || !tournament.is_public) return null;
  const [settings, auction, auctionPlayers, teams] = await Promise.all([
    findSettings(db, tournamentId),
    getAuction(db, tournamentId),
    listAuctionPlayers(db, tournamentId),
    listTeams(db, { tournamentId }),
  ]);
  if (!settings) return null;
  const bids = auction ? await listBids(db, auction.id, SNAPSHOT_BID_LIMIT) : [];
  return { tournament, settings, auction, auctionPlayers, teams, bids, bidLimit: SNAPSHOT_BID_LIMIT };
}
