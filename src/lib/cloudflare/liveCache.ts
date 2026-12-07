/**
 * Latest live auction snapshot per tournament, pushed by the AuctionRoom over the realtime
 * socket (worker/auction/snapshot.ts). While a tab holds a fresh snapshot, the Cloudflare
 * dataService answers the auction reads (tournament, auction, catalogue, teams, bids) from
 * it instead of making five requests per viewer per change: that is what keeps a busy
 * auction inside the Workers Free request and D1 read limits.
 *
 * A snapshot is dropped when its socket closes and whenever this tab writes anything
 * (the next pushed snapshot replaces it), so a reader never sees its own write undone.
 */
import type { Auction, AuctionPlayer, Bid, Team, Tournament, TournamentSettings } from '@/types/database.types';
import type { TournamentLiveData } from '@/lib/tournament/format/live';
import type { LiveMatch } from '@/lib/matchday/contract';

export interface LiveSnapshot {
  tournament: Tournament;
  settings: TournamentSettings;
  auction: Auction | null;
  auctionPlayers: AuctionPlayer[];
  teams: Team[];
  bids: Bid[];
  bidLimit: number;
  /** Tournament flow fields (worker/auction/snapshot.ts; absent from a Worker before 0016). */
  flow?: TournamentLiveData['flow'];
  format?: TournamentLiveData['format'];
  groups?: TournamentLiveData['groups'];
  standings?: TournamentLiveData['standings'];
  matches?: TournamentLiveData['matches'];
  groupStageComplete?: boolean;
  /** Match day (0017): live matches with clock and events (absent from an older Worker). src/lib/matchday/useLiveMatches.ts */
  liveMatches?: LiveMatch[];
}

interface Entry {
  epoch: string;
  seq: number;
  data: LiveSnapshot;
}

const entries = new Map<string, Entry>();

/** Store a pushed snapshot unless an equal or newer one from the same room is already here. */
export function putLiveSnapshot(tournamentId: string, epoch: string, seq: number, data: LiveSnapshot): void {
  const cur = entries.get(tournamentId);
  if (cur && cur.epoch === epoch && cur.seq >= seq) return;
  entries.set(tournamentId, { epoch, seq, data });
}

export function getLiveSnapshot(tournamentId: string): LiveSnapshot | null {
  return entries.get(tournamentId)?.data ?? null;
}

/**
 * Snapshot of the tournament with this slug (getTournament(slug)). Without a slug: null. This tab
 * may hold snapshots of several tournaments, so "any" snapshot could be the wrong one.
 */
export function anyLiveSnapshot(slug?: string | null): LiveSnapshot | null {
  if (!slug) return null;
  for (const e of entries.values()) if (e.data.tournament.slug === slug) return e.data;
  return null;
}

/** Snapshot whose auction has this id (getBids(auctionId)), or null. */
export function liveSnapshotForAuction(auctionId: string): LiveSnapshot | null {
  for (const e of entries.values()) if (e.data.auction?.id === auctionId) return e.data;
  return null;
}

export function dropLiveSnapshot(tournamentId: string): void {
  entries.delete(tournamentId);
}

/** This tab wrote something: stop serving snapshots until the next push. */
export function invalidateLiveSnapshots(): void {
  entries.clear();
}
