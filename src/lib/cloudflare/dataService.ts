/**
 * dataService implementation for the Cloudflare backend (VITE_BACKEND=cloudflare).
 * Same method signatures and return shapes as the Supabase/demo implementation in
 * src/lib/supabase/dataService.ts; every call goes to the Worker API.
 */
import type {
  Auction,
  AuctionPlayer,
  Bid,
  Match,
  MatchEvent,
  Player,
  Profile,
  StandingsRow,
  Team,
  Tournament,
  TournamentSettings,
} from '@/types/database.types';
import type { DataService, ProvisionCaptainInput, ProvisionCaptainResult } from '@/lib/supabase/dataService';
import { compressImageToWebp } from '@/lib/media/compress';
import { ApiError, api, del, get, patch, post } from './api';
import type { CsvRecord } from '@/lib/import/csv';
import type { RowIssue } from '@/lib/import/rules';
import { ImportRejected, type PlayerImportResult, type TeamImportResult } from '@/lib/import/types';
import { subscribeTopic } from './realtime';
import { anyLiveSnapshot, getLiveSnapshot } from './liveCache';

const enc = encodeURIComponent;

function anySnapshotForAuction(auctionId: string) {
  const snap = anyLiveSnapshot();
  return snap?.auction?.id === auctionId ? snap : null;
}

async function importCall<T>(path: string, tournamentId: string, headers: string[], records: CsvRecord[]): Promise<T> {
  try {
    return await post<T>(path, { tournament_id: tournamentId, headers, records });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'invalid_import') {
      const d = (e.details ?? {}) as { errors?: RowIssue[]; warnings?: RowIssue[] };
      throw new ImportRejected(e.message, d.errors ?? [], d.warnings ?? []);
    }
    throw e;
  }
}

export function createCloudflareDataService(resetLocalDemo: () => void): DataService {
  return {
    // 1. TOURNAMENT & SETTINGS
    // Auction reads are answered from the pushed live snapshot when this tab has a fresh one
    // (see liveCache.ts); otherwise they go to the API.
    async getTournament(slug?: string) {
      const snap = anyLiveSnapshot(slug);
      if (snap) return { tournament: snap.tournament, settings: snap.settings };
      return get<{ tournament: Tournament; settings: TournamentSettings }>(`/api/tournament${slug ? `?slug=${enc(slug)}` : ''}`);
    },
    async updateTournament(id: string, updates: Partial<Tournament>) {
      return patch<Tournament>(`/api/tournaments/${enc(id)}`, updates);
    },
    async updateTournamentSettings(tournamentId: string, updates: Partial<TournamentSettings>) {
      return patch<TournamentSettings>(`/api/tournaments/${enc(tournamentId)}/settings`, updates);
    },

    // 2. TEAMS
    async getTeams(tournamentId: string) {
      const snap = getLiveSnapshot(tournamentId);
      if (snap) return snap.teams;
      return get<Team[]>(`/api/tournaments/${enc(tournamentId)}/teams`);
    },
    async getTeam(teamId: string) {
      try {
        return await get<Team>(`/api/teams/${enc(teamId)}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    async getCaptains() {
      return get<Profile[]>('/api/captains');
    },
    async createTeam(teamData) {
      return post<Team>('/api/teams', teamData);
    },
    async updateTeam(teamId: string, updates: Partial<Team>) {
      return patch<Team>(`/api/teams/${enc(teamId)}`, updates);
    },
    async deleteTeam(teamId: string) {
      await del(`/api/teams/${enc(teamId)}`);
    },

    // 3. PLAYERS
    async getPlayers(tournamentId: string) {
      return get<Player[]>(`/api/tournaments/${enc(tournamentId)}/players`);
    },
    async createPlayer(playerData) {
      return post<Player>('/api/players', playerData);
    },
    async updatePlayer(playerId: string, updates: Partial<Player>) {
      return patch<Player>(`/api/players/${enc(playerId)}`, updates);
    },
    async deletePlayer(playerId: string) {
      await del(`/api/players/${enc(playerId)}`);
    },
    async uploadPlayerPhoto(file: File, tournamentId: string) {
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!allowedTypes.includes(file.type)) throw new Error('Only JPG, PNG, or WebP images are allowed.');
      if (file.size > 20 * 1024 * 1024) throw new Error('Original image must be smaller than 20 MB.');
      // Same in-browser resize/compression as the Supabase path (max 600px, WebP or JPEG).
      const blob = await compressImageToWebp(file, 600, 0.82);
      if (blob.size > 5 * 1024 * 1024) throw new Error('Compressed image still exceeds 5 MB.');
      const res = await api<{ url: string }>('POST', `/api/media/player-photos?tournament_id=${enc(tournamentId)}`, blob);
      return res.url;
    },

    // 4. AUCTION
    async getAuctionSession(tournamentId: string) {
      const snap = getLiveSnapshot(tournamentId);
      if (snap) return snap.auction;
      return get<Auction | null>(`/api/tournaments/${enc(tournamentId)}/auction`);
    },
    async getAuctionPlayers(tournamentId: string) {
      const snap = getLiveSnapshot(tournamentId);
      if (snap) return snap.auctionPlayers;
      return get<AuctionPlayer[]>(`/api/tournaments/${enc(tournamentId)}/auction-players`);
    },
    async getBids(auctionId: string, limit = 20) {
      const snap = anySnapshotForAuction(auctionId);
      if (snap && limit <= snap.bidLimit) return snap.bids.slice(0, limit);
      return get<Bid[]>(`/api/auctions/${enc(auctionId)}/bids?limit=${limit}`);
    },
    async placeBid(tournamentId: string, playerId: string, teamId: string, amount: number) {
      return post<{ success: boolean; message?: string }>(`/api/tournaments/${enc(tournamentId)}/auction/bid`, {
        player_id: playerId,
        team_id: teamId,
        amount,
      });
    },
    async sellPlayer(tournamentId: string, playerId: string) {
      return post<{ success: boolean; winning_team_name?: string }>(`/api/tournaments/${enc(tournamentId)}/auction/sell`, {
        player_id: playerId,
      });
    },
    async markPlayerUnsold(tournamentId: string, playerId: string) {
      await post(`/api/tournaments/${enc(tournamentId)}/auction/unsold`, { player_id: playerId });
    },
    async nominatePlayer(tournamentId: string, playerId: string, startingBid?: number) {
      await post(`/api/tournaments/${enc(tournamentId)}/auction/nominate`, {
        player_id: playerId,
        ...(startingBid ? { starting_bid: startingBid } : {}),
      });
    },
    async nominateRandomPlayer(tournamentId: string, startingBid?: number) {
      // The AuctionRoom draws the player (fair, server-side), so no client can steer the order.
      const r = await post<{ player_id?: string }>(`/api/tournaments/${enc(tournamentId)}/auction/nominate`, {
        random: true,
        ...(startingBid ? { starting_bid: startingBid } : {}),
      });
      return r?.player_id ?? null;
    },
    async updateAuctionStatus(tournamentId: string, status: 'pending' | 'active' | 'paused' | 'completed') {
      await post(`/api/tournaments/${enc(tournamentId)}/auction/status`, { status });
    },

    // 5. FIXTURES & MATCHES
    async getMatches(tournamentId: string) {
      return get<Match[]>(`/api/tournaments/${enc(tournamentId)}/matches`);
    },
    async createMatch(matchData: Partial<Match>) {
      return post<Match>('/api/matches', matchData);
    },
    async generateSequentialFixtures(tournamentId, format, startDateTimeStr, matchDurationMinutes = 20, breakMinutes = 10, venueName = 'Turf 1') {
      // The page passes a local wall-clock time without zone; resolve it in the browser's zone.
      const start = new Date(startDateTimeStr);
      return post<Match[]>(`/api/tournaments/${enc(tournamentId)}/fixtures/generate`, {
        format,
        start: Number.isNaN(start.getTime()) ? startDateTimeStr : start.toISOString(),
        match_duration_minutes: matchDurationMinutes,
        break_minutes: breakMinutes,
        venue: venueName,
      });
    },
    async updateMatchStatus(matchId: string, status: 'scheduled' | 'live' | 'completed' | 'postponed') {
      await patch(`/api/matches/${enc(matchId)}/status`, { status });
    },
    async updateMatchScore(matchId: string, homeScore: number, awayScore: number, currentMinute?: number) {
      await patch(`/api/matches/${enc(matchId)}/score`, {
        home_score: homeScore,
        away_score: awayScore,
        ...(currentMinute !== undefined ? { current_minute: currentMinute } : {}),
      });
    },
    async addMatchEvent(matchId: string, event: Omit<MatchEvent, 'id' | 'created_at'>) {
      return post<MatchEvent>(`/api/matches/${enc(matchId)}/events`, event);
    },
    async finalizeMatch(matchId: string, homeScore: number, awayScore: number, winnerTeamId?: string) {
      await post(`/api/matches/${enc(matchId)}/finalize`, {
        home_score: homeScore,
        away_score: awayScore,
        ...(winnerTeamId ? { winner_team_id: winnerTeamId } : {}),
      });
    },

    // 6. STANDINGS
    async getStandings(tournamentId: string) {
      return get<StandingsRow[]>(`/api/tournaments/${enc(tournamentId)}/standings`);
    },

    // 7. REALTIME (Durable Object WebSocket)
    subscribeAuction(tournamentId: string, onUpdate: () => void) {
      return subscribeTopic(tournamentId, 'auction', onUpdate);
    },
    subscribeLiveMatches(tournamentId: string, onUpdate: () => void) {
      return subscribeTopic(tournamentId, 'matches', onUpdate);
    },

    // 8. ACCOUNTS
    // Cloudflare captains sign in with an invite link (no password): see CaptainsInvitePage.
    async provisionCaptain(input: ProvisionCaptainInput): Promise<ProvisionCaptainResult> {
      const link = await post<{ captain_user_id: string; team_name: string; url: string }>('/api/admin/captains', {
        team_id: input.team_id,
        display_name: input.display_name || input.email,
        email: input.email,
      });
      return {
        success: true,
        captain_user_id: link.captain_user_id,
        email: input.email,
        team_name: link.team_name,
        message: `Invite link: ${link.url}`,
      };
    },

    // 9. CSV IMPORT: one request, one D1 batch (all-or-nothing). 422 -> ImportRejected.
    async importTeams(tournamentId: string, headers: string[], records: CsvRecord[]) {
      return importCall<TeamImportResult>('/api/admin/import/teams', tournamentId, headers, records);
    },
    async importPlayers(tournamentId: string, headers: string[], records: CsvRecord[]) {
      return importCall<PlayerImportResult>('/api/admin/import/players', tournamentId, headers, records);
    },

    // Only touches the browser's offline demo store; server data is never reset from the UI.
    resetDemoData() {
      resetLocalDemo();
    },
  };
}
