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
  RandomiserPick,
  RandomiserRoundState,
  SquadRevealState,
} from '@/types/database.types';
import type {
  AcceptedInvite,
  CreateTournamentInput,
  DuplicateTournamentInput,
  MemberInviteLink,
  MemberInvitePreview,
  MembersList,
  SlugCheck,
  TournamentBundle,
  TournamentSummary,
  TournamentViewer,
} from '@/types/tenancy';
import type { WrappedStats } from '@/features/auction/wrapped/contract';
import type { ReplayTimeline } from '@/lib/auction/replay';
import type { DataService, MakeCaptainResult, PlayerUpdate, ProvisionCaptainInput, RandomiseResult, ProvisionCaptainResult, SettingsUpdate } from '@/lib/supabase/dataService';
import { getActiveSlug } from '@/lib/tournament/active';
import { TournamentNotFound } from '@/lib/tournament/errors';
import { compressImage, type ImageKind } from '@/lib/media/compress';
import type { UploadProgressFn } from '@/lib/media/upload';
import { ApiError, api, del, get, patch, post, postFile } from './api';
import type { CsvRecord } from '@/lib/import/csv';
import type { RowIssue } from '@/lib/import/rules';
import { ImportRejected, type PlayerImportResult, type TeamImportResult } from '@/lib/import/types';
import { subscribeTopic } from './realtime';
import { anyLiveSnapshot, getLiveSnapshot, liveSnapshotForAuction } from './liveCache';
import type { CelebrateAction, DrawOp, StoredFormat } from '@/lib/tournament/format/contract';
import type { TournamentLiveData } from '@/lib/tournament/format/live';

const enc = encodeURIComponent;

/**
 * Viewer role per tournament slug, from the last GET /api/tournament (or POST /api/tournaments).
 * Pushed live snapshots carry no viewer, so a snapshot answers getTournament() only once the
 * viewer is known. Sign-in / sign-out / sign-up / invite clear it (auth.ts), so the next call
 * refetches the viewer of the new session even if a snapshot arrived in between.
 */
const viewers = new Map<string, TournamentViewer>();

/** Forget every cached viewer role (the session changed). */
export function clearTournamentViewers(): void {
  viewers.clear();
}

/**
 * Resize and re-encode in the browser (src/lib/media/compress.ts: 1600 px photos, 1024 px logos,
 * at most 1 MB), then POST /api/media/:bucket with upload progress. Returns the stored URL.
 */
async function uploadImage(bucket: 'player-photos' | 'team-logos', kind: ImageKind, file: File, tournamentId: string, onProgress?: UploadProgressFn): Promise<string> {
  onProgress?.({ stage: 'preparing' });
  const image = await compressImage(file, kind);
  onProgress?.({ stage: 'uploading', loaded: 0, total: image.blob.size, image });
  const res = await postFile<{ url: string }>(`/api/media/${bucket}?tournament_id=${enc(tournamentId)}`, image.blob, (loaded, total) =>
    onProgress?.({ stage: 'uploading', loaded, total, image }),
  );
  onProgress?.({ stage: 'done', image });
  return res.url;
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

export function createCloudflareDataService(resetLocalDemo: (options?: { seededOnly?: boolean }) => void): DataService {
  return {
    // 1. TOURNAMENT & SETTINGS
    // Auction reads are answered from the pushed live snapshot when this tab has a fresh one
    // (see liveCache.ts); otherwise they go to the API.
    // No slug: the tournament in the URL (active slug), else the server's default tournament.
    async getTournament(slug?: string): Promise<TournamentBundle> {
      const s = slug ?? getActiveSlug() ?? undefined;
      const snap = s ? anyLiveSnapshot(s) : null;
      const viewer = s ? viewers.get(s) : undefined;
      if (snap && viewer) return { tournament: snap.tournament, settings: snap.settings, viewer };
      let bundle: TournamentBundle;
      try {
        bundle = await get<TournamentBundle>(`/api/tournament${s ? `?slug=${enc(s)}` : ''}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) throw new TournamentNotFound(e.message || undefined);
        throw e;
      }
      // A Worker from before multi-tenancy sends no viewer.
      const v: TournamentViewer = bundle.viewer ?? { role: null, team_id: null };
      viewers.set(bundle.tournament.slug, v);
      return { ...bundle, viewer: v };
    },
    async updateTournament(id: string, updates: Partial<Tournament>) {
      return patch<Tournament>(`/api/tournaments/${enc(id)}`, updates);
    },
    /** `timer_seconds` (10-120) is written to auctions.timer_seconds by the Worker (WP1). */
    async updateTournamentSettings(tournamentId: string, updates: SettingsUpdate) {
      return patch<TournamentSettings>(`/api/tournaments/${enc(tournamentId)}/settings`, updates);
    },

    // 1b. TENANCY (docs/design/MULTI_TENANT.md section 3.1)
    async listMyTournaments() {
      return get<TournamentSummary[]>('/api/tournaments');
    },
    async checkSlug(slug: string) {
      return get<SlugCheck>(`/api/slug-check?slug=${enc(slug)}`);
    },
    async createTournament(input: CreateTournamentInput) {
      const bundle = await post<TournamentBundle>('/api/tournaments', input);
      viewers.set(bundle.tournament.slug, bundle.viewer);
      return bundle;
    },
    async duplicateTournament(id: string, input: DuplicateTournamentInput) {
      const bundle = await post<TournamentBundle>(`/api/tournaments/${enc(id)}/duplicate`, input);
      viewers.set(bundle.tournament.slug, bundle.viewer);
      return bundle;
    },
    async deleteTournament(id: string, confirmName: string) {
      await api<{ success: boolean }>('DELETE', `/api/tournaments/${enc(id)}`, { confirm_name: confirmName });
      viewers.clear();
    },
    async listMembers(tournamentId: string) {
      return get<MembersList>(`/api/tournaments/${enc(tournamentId)}/members`);
    },
    async createMemberInvite(tournamentId: string, label?: string) {
      return post<MemberInviteLink>(`/api/tournaments/${enc(tournamentId)}/member-invites`, label ? { label } : {});
    },
    async revokeMemberInvite(tournamentId: string, inviteId: string) {
      await del(`/api/tournaments/${enc(tournamentId)}/member-invites/${enc(inviteId)}`);
    },
    async removeMember(tournamentId: string, userId: string) {
      await del(`/api/tournaments/${enc(tournamentId)}/members/${enc(userId)}`);
    },
    async transferOwnership(tournamentId: string, userId: string) {
      await post(`/api/tournaments/${enc(tournamentId)}/transfer`, { user_id: userId });
    },
    async previewMemberInvite(token: string) {
      return post<MemberInvitePreview>('/api/member-invites/preview', { token });
    },
    async acceptMemberInvite(token: string) {
      return post<AcceptedInvite>('/api/member-invites/accept', { token });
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
    /** Captains of one tournament (the Worker requires the id after WP1; WP5 passes it everywhere). */
    async getCaptains(tournamentId?: string) {
      return get<Profile[]>(`/api/captains${tournamentId ? `?tournament_id=${enc(tournamentId)}` : ''}`);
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
    async updatePlayer(playerId: string, updates: PlayerUpdate) {
      return patch<Player>(`/api/players/${enc(playerId)}`, updates);
    },
    async deletePlayer(playerId: string) {
      await del(`/api/players/${enc(playerId)}`);
    },
    /** The player becomes their team's captain (`teamId` for a player on no team). */
    async makeCaptain(playerId: string, teamId?: string | null) {
      return post<MakeCaptainResult>(`/api/players/${enc(playerId)}/captain`, teamId ? { team_id: teamId } : {});
    },
    async uploadPlayerPhoto(file: File, tournamentId: string, onProgress?: UploadProgressFn) {
      return uploadImage('player-photos', 'photo', file, tournamentId, onProgress);
    },
    async uploadTeamLogo(file: File, tournamentId: string, onProgress?: UploadProgressFn) {
      return uploadImage('team-logos', 'logo', file, tournamentId, onProgress);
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
      const snap = liveSnapshotForAuction(auctionId);
      if (snap && limit <= snap.bidLimit) return snap.bids.slice(0, limit);
      return get<Bid[]>(`/api/auctions/${enc(auctionId)}/bids?limit=${limit}`);
    },
    async getWrapped(tournamentId: string) {
      return get<WrappedStats>(`/api/tournaments/${enc(tournamentId)}/wrapped`);
    },
    async getReplay(tournamentId: string) {
      return get<ReplayTimeline>(`/api/tournaments/${enc(tournamentId)}/replay`);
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
    async setAuctionAutomation(tournamentId: string, flags: { auto_sell?: boolean; auto_draw?: boolean }) {
      return post<{ auto_sell: boolean; auto_draw: boolean }>(`/api/tournaments/${enc(tournamentId)}/auction/automation`, flags);
    },
    async requeueUnsoldPlayers(tournamentId: string) {
      return (await post<{ requeued: number }>(`/api/tournaments/${enc(tournamentId)}/auction/requeue`, {})).requeued;
    },
    // ROUNDS (docs/design/ROUNDS_AND_REVEAL.md): commands run in the AuctionRoom, which pushes the new snapshot.
    async startRandomiserRound(tournamentId: string): Promise<RandomiserRoundState> {
      return (await post<{ state: RandomiserRoundState }>(`/api/tournaments/${enc(tournamentId)}/auction/round_start`, {})).state;
    },
    async openPack(tournamentId: string, teamId: string): Promise<RandomiserPick> {
      return (await post<{ pick: RandomiserPick }>(`/api/tournaments/${enc(tournamentId)}/auction/open_pack`, { team_id: teamId })).pick;
    },
    async skipRandomiserTurn(tournamentId: string): Promise<RandomiserRoundState> {
      return (await post<{ state: RandomiserRoundState }>(`/api/tournaments/${enc(tournamentId)}/auction/round_skip`, {})).state;
    },
    async endRandomiserRound(tournamentId: string): Promise<void> {
      await post(`/api/tournaments/${enc(tournamentId)}/auction/round_end`, {});
    },
    async removeAuctionPlayer(tournamentId: string, playerId: string): Promise<void> {
      await post(`/api/tournaments/${enc(tournamentId)}/auction/remove_player`, { player_id: playerId });
    },
    async undoSale(tournamentId: string, playerId: string): Promise<{ refunded: number; team_id: string }> {
      return post<{ refunded: number; team_id: string }>(`/api/tournaments/${enc(tournamentId)}/auction/undo_sale`, { player_id: playerId });
    },
    /** The admin puts a player on a team directly, no auction (AuctionRoom assign_player). */
    async assignPlayer(tournamentId: string, playerId: string, teamId: string, price = 0): Promise<{ player_id: string; team_id: string; price: number }> {
      return post<{ player_id: string; team_id: string; price: number }>(`/api/tournaments/${enc(tournamentId)}/auction/assign_player`, {
        player_id: playerId,
        team_id: teamId,
        price,
      });
    },
    async startSquadReveal(tournamentId: string, order?: string[]): Promise<SquadRevealState> {
      return (await post<{ state: SquadRevealState }>(`/api/tournaments/${enc(tournamentId)}/auction/reveal_start`, order ? { order } : {})).state;
    },
    async gotoSquadReveal(tournamentId: string, index: number): Promise<SquadRevealState> {
      return (await post<{ state: SquadRevealState }>(`/api/tournaments/${enc(tournamentId)}/auction/reveal_goto`, { index })).state;
    },
    async endSquadReveal(tournamentId: string): Promise<void> {
      await post(`/api/tournaments/${enc(tournamentId)}/auction/reveal_end`, {});
    },
    async randomiseUnsoldPlayers(tournamentId: string) {
      return post<RandomiseResult>(`/api/tournaments/${enc(tournamentId)}/auction/randomise`, {});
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

    // 5b. TOURNAMENT FLOW (docs/design/TOURNAMENT_FORMAT.md)
    /** From the pushed live snapshot when this tab holds one, else GET /api/tournaments/:id/flow. */
    async getTournamentLive(tournamentId: string): Promise<TournamentLiveData> {
      const snap = getLiveSnapshot(tournamentId);
      if (snap && snap.format && snap.flow !== undefined && snap.groups && snap.standings && snap.matches) {
        return { flow: snap.flow, format: snap.format, groups: snap.groups, standings: snap.standings, matches: snap.matches, groupStageComplete: !!snap.groupStageComplete };
      }
      return get<TournamentLiveData>(`/api/tournaments/${enc(tournamentId)}/flow`);
    },
    async drawCommand(tournamentId: string, op: DrawOp, body: { kind?: 'group' | 'knockout' } = {}) {
      return post<Record<string, unknown>>(`/api/tournaments/${enc(tournamentId)}/auction/${op}`, op === 'draw_start' ? { kind: body.kind } : {});
    },
    async celebrateCommand(tournamentId: string, action: CelebrateAction) {
      return post<Record<string, unknown>>(`/api/tournaments/${enc(tournamentId)}/auction/celebrate`, { action });
    },
    async saveTournamentFormat(tournamentId: string, format: StoredFormat | null) {
      return patch<TournamentSettings>(`/api/tournaments/${enc(tournamentId)}/settings`, { extra_settings: { format } });
    },
    async finalizeMatchResult(matchId: string, result: { home_score: number; away_score: number; home_pens?: number | null; away_pens?: number | null }) {
      await post(`/api/matches/${enc(matchId)}/finalize`, {
        home_score: result.home_score,
        away_score: result.away_score,
        ...(result.home_pens !== undefined && result.home_pens !== null ? { home_pens: result.home_pens } : {}),
        ...(result.away_pens !== undefined && result.away_pens !== null ? { away_pens: result.away_pens } : {}),
      });
    },
    async updateMatchSchedule(matchId: string, changes: { scheduled_at?: string | null; venue?: string | null }) {
      return patch<Match>(`/api/matches/${enc(matchId)}/schedule`, changes);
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
    resetDemoData(options?: { seededOnly?: boolean }) {
      resetLocalDemo(options);
    },
  };
}
