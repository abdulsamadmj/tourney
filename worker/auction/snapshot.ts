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
 *
 * Tournament flow (docs/design/TOURNAMENT_FORMAT.md): the snapshot also carries the stage and draw
 * (`flow`), the effective `format`, the `groups` with their teams in position order, engine
 * `standings` per group and compact `matches` (TournamentLive in src/lib/tournament/format/contract.ts),
 * so the tournament dashboard and captain phones need no extra request either. Match writes push a
 * new snapshot too (AuctionRoom.notify 'matches').
 */
import type { Auction, AuctionPlayer, Bid, Team, Tournament, TournamentSettings } from '../../src/types/database.types';
import type { TournamentLiveData } from '../../src/lib/tournament/format/live';
import { findSettings, findTournament, getAuction, listAuctionPlayers, listBids, listTeams } from '../db/queries';
import { loadTournamentLive } from '../format/flow';
import type { LiveMatch } from '../../src/lib/matchday/contract';
import { loadLiveMatchesSafe } from '../matchday/load';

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
  /** Tournament flow (0014): stage + draw_state, effective format, groups, standings, compact matches. */
  flow: TournamentLiveData['flow'];
  format: TournamentLiveData['format'];
  groups: TournamentLiveData['groups'];
  standings: TournamentLiveData['standings'];
  matches: TournamentLiveData['matches'];
  groupStageComplete: boolean;
  /**
   * Match day (0015, worker/matchday/load.ts): matches live, at a break, or finished in the last
   * ~10 minutes, with clock and events (src/lib/matchday/contract.ts LiveMatch). Built on every
   * match write; clients drop ended ones older than 10 minutes themselves.
   */
  liveMatches: LiveMatch[];
}

/** The cached tournament flow part (room.ts liveCache), with the live matches. */
export type CachedLive = TournamentLiveData & { liveMatches?: LiveMatch[] };

/**
 * `cachedLive`: the tournament flow part from an earlier build, reused by the room for hot auction
 * ops (bids, sells...) that cannot change the stage, draw, groups or matches (saves ~9 D1 reads a bid).
 */
export async function buildLiveSnapshot(db: D1Database, tournamentId: string, cachedLive?: CachedLive): Promise<LiveSnapshot | null> {
  const tournament = await findTournament(db, { id: tournamentId });
  if (!tournament || !tournament.is_public) return null;
  const [settings, auction, auctionPlayers, teams, live, liveMatches] = await Promise.all([
    findSettings(db, tournamentId),
    getAuction(db, tournamentId),
    listAuctionPlayers(db, tournamentId),
    listTeams(db, { tournamentId }),
    cachedLive ?? loadTournamentLive(db, tournamentId),
    cachedLive?.liveMatches ?? loadLiveMatchesSafe(db, tournamentId),
  ]);
  if (!settings) return null;
  const bids = auction ? await listBids(db, auction.id, SNAPSHOT_BID_LIMIT) : [];
  return { tournament, settings, auction, auctionPlayers, teams, bids, bidLimit: SNAPSHOT_BID_LIMIT, ...live, liveMatches };
}
