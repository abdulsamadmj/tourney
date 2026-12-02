import { supabase, isSupabaseConfigured } from './client';
import type {
  Tournament,
  TournamentSettings,
  Team,
  Player,
  TeamMember,
  Auction,
  AuctionPlayer,
  Bid,
  Match,
  MatchEvent,
  StandingsRow,
  TeamWallet,
  TokenTransaction,
  Profile,
  UserRole,
} from '@/types/database.types';
import type {
  AcceptedInvite,
  CreateTournamentInput,
  MemberInviteLink,
  MemberInvitePreview,
  MembersList,
  SlugCheck,
  TournamentBundle,
  TournamentSummary,
  TournamentViewer,
} from '@/types/tenancy';
import { getActiveSlug } from '@/lib/tournament/active';
import { NotSupported, TournamentNotFound } from '@/lib/tournament/errors';
import { slugProblem, suggestSlug } from '@/lib/tournament/slug';

import {
  DEFAULT_TOURNAMENT_ID,
  INITIAL_AUCTION,
  INITIAL_AUCTION_PLAYERS,
  INITIAL_MATCHES,
  INITIAL_MATCH_EVENTS,
  INITIAL_PLAYERS,
  INITIAL_SETTINGS,
  INITIAL_TEAMS,
  INITIAL_TEAM_MEMBERS,
  INITIAL_TOURNAMENT,
  INITIAL_WALLETS,
  clone,
} from '@/lib/demo/seed';
import { compressImageToWebp } from '@/lib/media/compress';
import { BACKEND } from '@/lib/backend';
import { fairPick } from '@/lib/fairRandom';
import type { CsvRecord } from '@/lib/import/csv';
import { checkPlayers, checkTeams } from '@/lib/import/rules';
import { ImportRejected, type PlayerImportResult, type TeamImportResult } from '@/lib/import/types';
import { createCloudflareDataService } from '@/lib/cloudflare/dataService';

// ============================================================================
// LOCAL DEMO STORE
// ============================================================================
/**
 * Bump whenever the local demo seed changes shape or content. A saved
 * localStorage snapshot with a different version is discarded and replaced
 * with the fresh seed on load.
 */
export const LOCAL_SEED_VERSION = 3;
const LOCAL_STORE_KEY = 'tinker_tournament_store';
/** Same-tab broadcast fired (coalesced, async) after every local store write. */
export const LOCAL_STORE_EVENT = 'tinker-store-update';

/** Fresh copy of the seed auction with "now" timestamps (player 1 in the ring, active). */
function freshAuction(): Auction {
  const now = new Date().toISOString();
  return { ...clone(INITIAL_AUCTION), timer_started_at: now, started_at: now, updated_at: now };
}

// In-memory / localStorage state container.
// Every field starts as a deep copy so runtime mutations never leak into the seed constants.
class LocalTournamentStore {
  tournament: Tournament = clone(INITIAL_TOURNAMENT);
  settings: TournamentSettings = clone(INITIAL_SETTINGS);
  teams: Team[] = clone(INITIAL_TEAMS);
  wallets: Record<string, TeamWallet> = clone(INITIAL_WALLETS);
  players: Player[] = clone(INITIAL_PLAYERS);
  teamMembers: TeamMember[] = clone(INITIAL_TEAM_MEMBERS);
  auction: Auction = freshAuction();
  auctionPlayers: AuctionPlayer[] = clone(INITIAL_AUCTION_PLAYERS);
  bids: Bid[] = [];
  matches: Match[] = clone(INITIAL_MATCHES);
  matchEvents: MatchEvent[] = clone(INITIAL_MATCH_EVENTS);
  transactions: TokenTransaction[] = [];

  private notifyScheduled = false;

  constructor() {
    this.loadFromStorage();
  }

  loadFromStorage() {
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        const saved = window.localStorage.getItem(LOCAL_STORE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed?.seedVersion !== LOCAL_SEED_VERSION) {
            // Stale snapshot from an older seed: replace it with the current seed.
            this.resetToDefault();
            return;
          }
          this.tournament = parsed.tournament || this.tournament;
          this.settings = parsed.settings || this.settings;
          this.teams = parsed.teams || this.teams;
          this.wallets = parsed.wallets || this.wallets;
          this.players = parsed.players || this.players;
          this.teamMembers = parsed.teamMembers || this.teamMembers;
          this.auction = parsed.auction || this.auction;
          this.auctionPlayers = parsed.auctionPlayers || this.auctionPlayers;
          this.bids = parsed.bids || this.bids;
          this.matches = parsed.matches || this.matches;
          this.matchEvents = parsed.matchEvents || this.matchEvents;
        }
      }
    } catch (e) {
      // ignore
    }
  }

  saveToStorage() {
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem(
          LOCAL_STORE_KEY,
          JSON.stringify({
            seedVersion: LOCAL_SEED_VERSION,
            tournament: this.tournament,
            settings: this.settings,
            teams: this.teams,
            wallets: this.wallets,
            players: this.players,
            teamMembers: this.teamMembers,
            auction: this.auction,
            auctionPlayers: this.auctionPlayers,
            bids: this.bids,
            matches: this.matches,
            matchEvents: this.matchEvents,
          })
        );
      }
    } catch (e) {
      // ignore
    }
    this.notifySameTab();
  }

  /**
   * `storage` events only reach OTHER tabs, so broadcast writes to this tab too.
   * Coalesced into one async dispatch per microtask: several writes in a row
   * produce one event, and a listener that writes again cannot recurse synchronously.
   */
  private notifySameTab() {
    if (typeof window === 'undefined' || this.notifyScheduled) return;
    this.notifyScheduled = true;
    queueMicrotask(() => {
      this.notifyScheduled = false;
      try {
        window.dispatchEvent(new CustomEvent(LOCAL_STORE_EVENT));
      } catch (e) {
        // ignore
      }
    });
  }

  resetToDefault() {
    this.tournament = clone(INITIAL_TOURNAMENT);
    this.settings = clone(INITIAL_SETTINGS);
    this.teams = clone(INITIAL_TEAMS);
    this.wallets = clone(INITIAL_WALLETS);
    this.players = clone(INITIAL_PLAYERS);
    this.teamMembers = clone(INITIAL_TEAM_MEMBERS);
    this.auction = freshAuction();
    this.auctionPlayers = clone(INITIAL_AUCTION_PLAYERS);
    this.bids = [];
    this.matches = clone(INITIAL_MATCHES);
    this.matchEvents = clone(INITIAL_MATCH_EVENTS);
    this.saveToStorage();
  }
}

const localStore = new LocalTournamentStore();

/**
 * Local-mode realtime: re-read the shared localStorage snapshot when another tab
 * writes it (`storage`), and react to same-tab writes (LOCAL_STORE_EVENT, where the
 * in-memory store is already current). Returns an unsubscribe function.
 */
function subscribeLocalStore(onUpdate: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== LOCAL_STORE_KEY) return;
    localStore.loadFromStorage();
    onUpdate();
  };
  const onLocal = () => onUpdate();
  window.addEventListener('storage', onStorage);
  window.addEventListener(LOCAL_STORE_EVENT, onLocal);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(LOCAL_STORE_EVENT, onLocal);
  };
}

// ============================================================================
// SESSION ACCOUNT (demo and Supabase backends)
// ============================================================================
/**
 * The signed-in account, set by AuthContext on every render for the demo and Supabase backends
 * (the Cloudflare backend gets the viewer from the Worker). Used to answer
 * `getTournament().viewer` and `listMyTournaments()`.
 * WP3: move into the demo store refactor if a better home appears.
 */
export interface LegacyAccount {
  userId: string;
  role: UserRole;
  displayName?: string;
  email?: string | null;
}

let legacyAccount: LegacyAccount | null = null;

export function setLegacySessionAccount(account: LegacyAccount | null): void {
  legacyAccount = account;
}

/** Viewer of `tournamentId` for the current demo / Supabase account. Organisers own everything here. */
async function legacyViewer(tournamentId: string): Promise<TournamentViewer> {
  if (!legacyAccount) return { role: null, team_id: null };
  if (legacyAccount.role === 'admin') return { role: 'owner', team_id: null };
  if (isSupabaseConfigured()) {
    const { data } = await supabase
      .from('teams')
      .select('id')
      .eq('tournament_id', tournamentId)
      .eq('captain_user_id', legacyAccount.userId)
      .limit(1);
    const teamId = (data?.[0] as { id?: string } | undefined)?.id ?? null;
    return { role: 'captain', team_id: teamId };
  }
  // Demo: the demo captain captains the seeded tournament only (section 5).
  if (tournamentId !== DEFAULT_TOURNAMENT_ID) return { role: null, team_id: null };
  const team = localStore.teams.find(t => t.captain_user_id === legacyAccount!.userId) ?? null;
  return { role: 'captain', team_id: team?.id ?? null };
}

const notSupported = (what: string) => new NotSupported(what);
const CO_ADMINS_LIVE_ONLY = 'Co-admins need the live site.';

/** updateTournamentSettings payload: settings columns plus the auction bid clock. */
export type SettingsUpdate = Partial<TournamentSettings> & { timer_seconds?: number };

// ============================================================================
// DATA SERVICE IMPLEMENTATION (Supabase when configured, else the offline demo store)
// ============================================================================

export interface ProvisionCaptainInput {
  email: string;
  display_name?: string;
  team_id: string;
  temporary_password?: string;
}

/** Response of captain provisioning (Supabase edge function or Worker endpoint). */
export interface ProvisionCaptainResult {
  success: boolean;
  captain_user_id?: string;
  email?: string;
  team_name?: string;
  temporary_password?: string;
  message?: string;
  error?: string;
}

const legacyDataService = {
  // 1. TOURNAMENT & SETTINGS
  /** No slug: the tournament in the URL (active slug), else the first / only one. */
  async getTournament(slug?: string): Promise<TournamentBundle> {
    slug = slug ?? getActiveSlug() ?? undefined;
    if (isSupabaseConfigured()) {
      // Live mode: errors must surface — never fall back to demo data
      const query = supabase.from('tournaments').select('*');
      if (slug) {
        query.eq('slug', slug);
      } else {
        query.limit(1);
      }
      const { data: tourData, error: tourError } = await query.single();
      if (tourError) throw tourError;
      if (!tourData) throw new Error('No tournament found in database.');

      const { data: setData, error: setError } = await supabase
        .from('tournament_settings')
        .select('*')
        .eq('tournament_id', tourData.id)
        .single();
      if (setError) throw setError;
      if (!setData) throw new Error('No tournament settings found in database.');

      const tournament = tourData as Tournament;
      return { tournament, settings: setData as TournamentSettings, viewer: await legacyViewer(tournament.id) };
    }
    // Demo / offline mode only. WP3: select the slice by slug (section 5).
    if (slug && slug !== localStore.tournament.slug) throw new TournamentNotFound();
    return { tournament: localStore.tournament, settings: localStore.settings, viewer: await legacyViewer(localStore.tournament.id) };
  },

  async updateTournament(id: string, updates: Partial<Tournament>): Promise<Tournament> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournaments')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return data as Tournament;
    }
    localStore.tournament = { ...localStore.tournament, ...updates, updated_at: new Date().toISOString() };
    localStore.saveToStorage();
    return localStore.tournament;
  },

  /** `timer_seconds` is the auction bid clock: written to auction.timer_seconds offline, ignored on Supabase. */
  async updateTournamentSettings(tournamentId: string, input: SettingsUpdate): Promise<TournamentSettings> {
    const { timer_seconds, ...updates } = input;
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournament_settings')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('tournament_id', tournamentId)
        .select()
        .single();
      if (error) throw error;
      return data as TournamentSettings;
    }
    localStore.settings = { ...localStore.settings, ...updates, updated_at: new Date().toISOString() };
    if (typeof timer_seconds === 'number') localStore.auction = { ...localStore.auction, timer_seconds };
    localStore.saveToStorage();
    return localStore.settings;
  },

  // 1b. TENANCY (docs/design/MULTI_TENANT.md sections 4.3 and 5)
  /** Tournaments the account manages. Demo: the seeded one for the demo admin. Supabase: the single tournament for admins. */
  async listMyTournaments(): Promise<TournamentSummary[]> {
    if (!legacyAccount || legacyAccount.role !== 'admin') return [];
    let tournament: Tournament;
    let teamCount: number;
    let playerCount: number;
    let auctionStatus: Auction['status'] | null;
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('tournaments').select('*').order('created_at').limit(1);
      if (error) throw error;
      if (!data?.[0]) return [];
      tournament = data[0] as Tournament;
      const [teams, players, auction] = await Promise.all([
        supabase.from('teams').select('id', { count: 'exact', head: true }).eq('tournament_id', tournament.id),
        supabase.from('players').select('id', { count: 'exact', head: true }).eq('tournament_id', tournament.id),
        supabase.from('auctions').select('status').eq('tournament_id', tournament.id).limit(1),
      ]);
      teamCount = teams.count ?? 0;
      playerCount = players.count ?? 0;
      auctionStatus = ((auction.data?.[0] as { status?: Auction['status'] } | undefined)?.status) ?? null;
    } else {
      // WP3: one summary per demo slice.
      tournament = localStore.tournament;
      teamCount = localStore.teams.length;
      playerCount = localStore.players.length;
      auctionStatus = localStore.auction.status;
    }
    return [
      {
        tournament_id: tournament.id,
        slug: tournament.slug,
        name: tournament.name,
        role: 'owner',
        status: tournament.status,
        tournament_date: tournament.tournament_date ?? null,
        logo_url: tournament.logo_url ?? null,
        is_public: tournament.is_public,
        team_count: teamCount,
        player_count: playerCount,
        auction_status: auctionStatus,
        created_at: tournament.created_at,
      },
    ];
  },

  /** Shared slug rules plus the slugs already in use offline. */
  async checkSlug(slug: string): Promise<SlugCheck> {
    if (isSupabaseConfigured()) throw notSupported('Creating tournaments needs the live site.');
    const taken = [localStore.tournament.slug]; // WP3: every slice's slug
    const problem = slugProblem(slug);
    if (problem) return { slug, available: false, reason: problem, suggestion: suggestSlug(slug, taken) };
    if (taken.includes(slug)) return { slug, available: false, reason: 'taken', suggestion: suggestSlug(slug, taken) };
    return { slug, available: true };
  },

  async createTournament(_input: CreateTournamentInput): Promise<TournamentBundle> {
    // WP3: demo creates an empty slice (cap 3, section 5).
    throw notSupported('Creating tournaments needs the live site.');
  },

  async deleteTournament(_id: string, _confirmName: string): Promise<void> {
    // WP3: demo removes a created slice; the seeded one cannot be deleted.
    throw notSupported('Deleting tournaments needs the live site.');
  },

  async listMembers(tournamentId: string): Promise<MembersList> {
    if (isSupabaseConfigured()) throw notSupported(CO_ADMINS_LIVE_ONLY);
    const owner = legacyAccount?.role === 'admin' ? legacyAccount : null;
    return {
      members: owner
        ? [
            {
              user_id: owner.userId,
              display_name: owner.displayName ?? 'Demo Admin',
              email: owner.email ?? null,
              role: 'owner',
              created_at: localStore.tournament.id === tournamentId ? localStore.tournament.created_at : new Date().toISOString(),
              is_you: true,
            },
          ]
        : [],
      invites: [],
    };
  },

  async createMemberInvite(_tournamentId: string, _label?: string): Promise<MemberInviteLink> {
    throw notSupported(CO_ADMINS_LIVE_ONLY);
  },
  async revokeMemberInvite(_tournamentId: string, _inviteId: string): Promise<void> {
    throw notSupported(CO_ADMINS_LIVE_ONLY);
  },
  async removeMember(_tournamentId: string, _userId: string): Promise<void> {
    throw notSupported(CO_ADMINS_LIVE_ONLY);
  },
  async transferOwnership(_tournamentId: string, _userId: string): Promise<void> {
    throw notSupported(CO_ADMINS_LIVE_ONLY);
  },
  async previewMemberInvite(_token: string): Promise<MemberInvitePreview> {
    throw notSupported(CO_ADMINS_LIVE_ONLY);
  },
  async acceptMemberInvite(_token: string): Promise<AcceptedInvite> {
    throw notSupported(CO_ADMINS_LIVE_ONLY);
  },

  // 2. TEAMS
  async getTeams(tournamentId: string): Promise<Team[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .select(`
          *,
          wallet:team_wallets(*),
          members:team_members(*, player:players(*))
        `)
        .eq('tournament_id', tournamentId)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Team[];
    }
    return localStore.teams.map(t => ({
      ...t,
      wallet: localStore.wallets[t.id],
      members: localStore.teamMembers.filter(m => m.team_id === t.id),
    }));
  },

  async getTeam(teamId: string): Promise<Team | null> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .select(`
          *,
          wallet:team_wallets(*),
          members:team_members(*, player:players(*))
        `)
        .eq('id', teamId)
        .single();
      if (error) throw error;
      return data as Team;
    }
    const t = localStore.teams.find(item => item.id === teamId);
    if (!t) return null;
    return {
      ...t,
      wallet: localStore.wallets[t.id],
      members: localStore.teamMembers.filter(m => m.team_id === t.id),
    };
  },

  /** Captain profiles (one tournament on these backends, so the id does not filter). */
  async getCaptains(_tournamentId?: string): Promise<Profile[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('role', 'captain')
        .order('display_name');
      if (error) throw error;
      return (data ?? []) as Profile[];
    }
    return [];
  },

  async createTeam(teamData: { tournament_id: string; name: string; primary_color?: string; logo_url?: string; captain_user_id?: string | null }): Promise<Team> {
    const slug = teamData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .insert({ ...teamData, slug })
        .select()
        .single();
      if (error) throw error;
      // create wallet
      await supabase.from('team_wallets').insert({
        tournament_id: teamData.tournament_id,
        team_id: data.id,
        allocated_tokens: 1000,
        spent_tokens: 0,
      });
      return data as Team;
    }
    const newTeam: Team = {
      id: `team-${Date.now()}`,
      tournament_id: teamData.tournament_id,
      name: teamData.name,
      slug,
      logo_url: teamData.logo_url || null,
      primary_color: teamData.primary_color || '#10b981',
      secondary_color: '#064e3b',
      captain_user_id: null,
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localStore.teams.push(newTeam);
    localStore.wallets[newTeam.id] = {
      id: `w-${newTeam.id}`,
      tournament_id: teamData.tournament_id,
      team_id: newTeam.id,
      allocated_tokens: localStore.settings.token_budget_per_team,
      spent_tokens: 0,
      updated_at: new Date().toISOString(),
    };
    localStore.saveToStorage();
    return newTeam;
  },

  async updateTeam(teamId: string, updates: Partial<Team>): Promise<Team> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', teamId)
        .select()
        .single();
      if (error) throw error;
      return data as Team;
    }
    const idx = localStore.teams.findIndex(t => t.id === teamId);
    if (idx !== -1) {
      localStore.teams[idx] = { ...localStore.teams[idx], ...updates, updated_at: new Date().toISOString() };
      localStore.saveToStorage();
      return localStore.teams[idx];
    }
    throw new Error('Team not found');
  },

  async deleteTeam(teamId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('teams').delete().eq('id', teamId);
      if (error) throw error;
      return;
    }
    localStore.teams = localStore.teams.filter(t => t.id !== teamId);
    delete localStore.wallets[teamId];
    localStore.teamMembers = localStore.teamMembers.filter(m => m.team_id !== teamId);
    localStore.saveToStorage();
  },

  // 3. PLAYERS
  async getPlayers(tournamentId: string): Promise<Player[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('rating', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Player[];
    }
    return localStore.players;
  },

  async createPlayer(playerData: Omit<Player, 'id' | 'created_at' | 'updated_at'>): Promise<Player> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .insert(playerData)
        .select()
        .single();
      if (error) throw error;
      if (playerData.registration_status === 'auction_pool') {
        await supabase.from('auction_players').insert({
          tournament_id: playerData.tournament_id,
          player_id: data.id,
          order_index: 99,
          status: 'upcoming',
          starting_bid: 50,
        });
      }
      return data as Player;
    }
    const newPlayer: Player = {
      id: `p-${Date.now()}`,
      ...playerData,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localStore.players.push(newPlayer);
    if (playerData.registration_status === 'auction_pool') {
      localStore.auctionPlayers.push({
        id: `ap-${newPlayer.id}`,
        tournament_id: playerData.tournament_id,
        player_id: newPlayer.id,
        order_index: localStore.auctionPlayers.length + 1,
        status: 'upcoming',
        starting_bid: 50,
        final_price: null,
        winning_team_id: null,
        auctioned_at: null,
        player: newPlayer,
      });
    }
    localStore.saveToStorage();
    return newPlayer;
  },

  async updatePlayer(playerId: string, updates: Partial<Player>): Promise<Player> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', playerId)
        .select()
        .single();
      if (error) throw error;
      return data as Player;
    }
    const idx = localStore.players.findIndex(p => p.id === playerId);
    if (idx !== -1) {
      localStore.players[idx] = { ...localStore.players[idx], ...updates, updated_at: new Date().toISOString() };
      localStore.saveToStorage();
      return localStore.players[idx];
    }
    throw new Error('Player not found');
  },

  async deletePlayer(playerId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('players').delete().eq('id', playerId);
      if (error) throw error;
      return;
    }
    localStore.players = localStore.players.filter(p => p.id !== playerId);
    localStore.auctionPlayers = localStore.auctionPlayers.filter(ap => ap.player_id !== playerId);
    localStore.teamMembers = localStore.teamMembers.filter(tm => tm.player_id !== playerId);
    localStore.saveToStorage();
  },

  async uploadPlayerPhoto(file: File, tournamentId: string): Promise<string> {
    if (!isSupabaseConfigured()) {
      throw new Error('Supabase must be configured to upload player photos.');
    }
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      throw new Error('Only JPG, PNG, or WebP images are allowed.');
    }
    if (file.size > 20 * 1024 * 1024) {
      throw new Error('Original image must be smaller than 20 MB.');
    }

    // Auto-resize & compress in-browser (max 600px, WebP/JPEG) to save storage & load fast
    const compressedBlob = await compressImageToWebp(file, 600, 0.82);
    if (compressedBlob.size > 5 * 1024 * 1024) {
      throw new Error('Compressed image still exceeds 5 MB.');
    }

    const ext = compressedBlob.type === 'image/webp' ? 'webp' : 'jpg';
    const filePath = `${tournamentId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('player-photos')
      .upload(filePath, compressedBlob, {
        contentType: compressedBlob.type,
        cacheControl: '3600',
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from('player-photos').getPublicUrl(filePath);
    return data.publicUrl;
  },

  // 4. AUCTION SYSTEM
  async getAuctionSession(tournamentId: string): Promise<Auction | null> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('auctions')
        .select(`
          *,
          current_player:players(*),
          current_bidder_team:teams(*)
        `)
        .eq('tournament_id', tournamentId)
        .maybeSingle();
      if (error) throw error;
      return data as Auction | null;
    }
    const auc = localStore.auction;
    const player = localStore.players.find(p => p.id === auc.current_player_id);
    const team = localStore.teams.find(t => t.id === auc.current_bidder_team_id);
    return {
      ...auc,
      current_player: player,
      current_bidder_team: team,
    };
  },

  async getAuctionPlayers(tournamentId: string): Promise<AuctionPlayer[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('auction_players')
        .select(`
          *,
          player:players(*),
          winning_team:teams(*)
        `)
        .eq('tournament_id', tournamentId)
        .order('order_index');
      if (error) throw error;
      return (data ?? []) as AuctionPlayer[];
    }
    return localStore.auctionPlayers.map(ap => ({
      ...ap,
      player: localStore.players.find(p => p.id === ap.player_id),
      winning_team: localStore.teams.find(t => t.id === ap.winning_team_id),
    }));
  },

  async getBids(auctionId: string, limit = 20): Promise<Bid[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('bids')
        .select(`
          *,
          team:teams(*),
          captain:profiles(id, display_name, avatar_url)
        `)
        .eq('auction_id', auctionId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as Bid[];
    }
    return localStore.bids.slice(0, limit);
  },

  // TRANSACTIONAL BIDDING: place_bid
  async placeBid(tournamentId: string, playerId: string, teamId: string, amount: number): Promise<{ success: boolean; message?: string }> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.rpc('place_bid', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
        p_team_id: teamId,
        p_amount: amount,
      });
      if (error) throw error;
      return data;
    }

    // Local atomic validation
    const team = localStore.teams.find(t => t.id === teamId);
    if (!team) throw new Error('Team not found');

    const wallet = localStore.wallets[teamId];
    if (!wallet) throw new Error('Team wallet not found');

    const availableTokens = wallet.allocated_tokens - wallet.spent_tokens;
    if (availableTokens < amount) {
      throw new Error(`Insufficient tokens. Available: ${availableTokens}, Bid: ${amount}`);
    }

    const currentSquadCount = localStore.teamMembers.filter(m => m.team_id === teamId).length;
    if (currentSquadCount >= localStore.settings.max_squad_size) {
      throw new Error(`Squad is full (max ${localStore.settings.max_squad_size} players)`);
    }

    if (localStore.auction.current_bidder_team_id === teamId) {
      throw new Error('Your team already holds the highest bid');
    }

    // Update auction state
    localStore.auction.current_bid = amount;
    localStore.auction.current_bidder_team_id = teamId;
    localStore.auction.bid_count += 1;
    localStore.auction.timer_started_at = new Date().toISOString();
    localStore.auction.updated_at = new Date().toISOString();

    const newBid: Bid = {
      id: `bid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tournament_id: tournamentId,
      auction_id: localStore.auction.id,
      player_id: playerId,
      team_id: teamId,
      captain_user_id: team.captain_user_id,
      amount,
      created_at: new Date().toISOString(),
      team,
    };
    localStore.bids.unshift(newBid);
    localStore.saveToStorage();

    return { success: true };
  },

  // TRANSACTIONAL SALE: sell_player
  async sellPlayer(tournamentId: string, playerId: string): Promise<{ success: boolean; winning_team_name?: string }> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.rpc('sell_player', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
      });
      if (error) throw error;
      return data;
    }

    const auction = localStore.auction;
    if (!auction.current_bidder_team_id) {
      throw new Error('No bids have been placed for this player.');
    }

    const teamId = auction.current_bidder_team_id;
    const finalPrice = auction.current_bid;
    const team = localStore.teams.find(t => t.id === teamId);
    const player = localStore.players.find(p => p.id === playerId);

    // 1. Deduct tokens
    localStore.wallets[teamId].spent_tokens += finalPrice;
    localStore.wallets[teamId].updated_at = new Date().toISOString();

    // 2. Add squad member
    localStore.teamMembers.push({
      id: `tm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tournament_id: tournamentId,
      team_id: teamId,
      player_id: playerId,
      assignment_type: 'auction_acquired',
      acquisition_price: finalPrice,
      jersey_number: player?.player_number || null,
      assigned_at: new Date().toISOString(),
      player,
      team,
    });

    // 3. Update auction player status
    const ap = localStore.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'sold';
      ap.final_price = finalPrice;
      ap.winning_team_id = teamId;
      ap.auctioned_at = new Date().toISOString();
    }

    // 4. Clear ring
    localStore.auction.current_player_id = null;
    localStore.auction.current_bid = 0;
    localStore.auction.current_bidder_team_id = null;
    localStore.auction.bid_count = 0;
    localStore.auction.timer_started_at = null;
    localStore.auction.updated_at = new Date().toISOString();

    localStore.saveToStorage();
    return { success: true, winning_team_name: team?.name };
  },

  // TRANSACTIONAL UNSOLD
  async markPlayerUnsold(tournamentId: string, playerId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('mark_player_unsold', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
      });
      if (error) throw error;
      return;
    }
    const ap = localStore.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'unsold';
      ap.auctioned_at = new Date().toISOString();
    }
    localStore.auction.current_player_id = null;
    localStore.auction.current_bid = 0;
    localStore.auction.current_bidder_team_id = null;
    localStore.auction.bid_count = 0;
    localStore.auction.timer_started_at = null;
    localStore.auction.updated_at = new Date().toISOString();
    localStore.saveToStorage();
  },

  // NOMINATE PLAYER INTO RING
  async nominatePlayer(tournamentId: string, playerId: string, startingBid?: number): Promise<void> {
    const startBid = startingBid || localStore.settings.min_starting_bid || 50;
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('nominate_player', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
        p_starting_bid: startBid,
      });
      if (error) throw error;
      return;
    }

    const ap = localStore.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'in_ring';
      ap.starting_bid = startBid;
    }

    localStore.auction.status = 'active';
    localStore.auction.current_player_id = playerId;
    localStore.auction.current_bid = startBid;
    localStore.auction.current_bidder_team_id = null;
    localStore.auction.bid_count = 0;
    localStore.auction.timer_seconds = 30;
    localStore.auction.timer_started_at = new Date().toISOString();
    localStore.auction.updated_at = new Date().toISOString();

    localStore.saveToStorage();
  },

  /**
   * Draw the next player uniformly at random from the upcoming pool (`fairPick`: Web Crypto +
   * rejection sampling, no modulo bias) and nominate them at their own starting price unless one
   * is given. Returns the drawn player id, or null when the pool is empty.
   */
  async nominateRandomPlayer(tournamentId: string, startingBid?: number): Promise<string | null> {
    const pool = isSupabaseConfigured()
      ? (await this.getAuctionPlayers(tournamentId)).filter(ap => ap.status === 'upcoming')
      : localStore.auctionPlayers.filter(ap => ap.status === 'upcoming');
    const drawn = fairPick(pool);
    if (!drawn) return null;
    await this.nominatePlayer(tournamentId, drawn.player_id, startingBid ?? (drawn.starting_bid || undefined));
    return drawn.player_id;
  },

  async updateAuctionStatus(tournamentId: string, status: 'pending' | 'active' | 'paused' | 'completed'): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('auctions')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('tournament_id', tournamentId);
      if (error) throw error;
      return;
    }
    localStore.auction.status = status;
    localStore.auction.updated_at = new Date().toISOString();
    localStore.saveToStorage();
  },

  // 5. FIXTURES & MATCH MANAGEMENT
  async getMatches(tournamentId: string): Promise<Match[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('matches')
        .select(`
          *,
          home_team:teams!matches_home_team_id_fkey(*),
          away_team:teams!matches_away_team_id_fkey(*),
          winner_team:teams!matches_winner_team_id_fkey(*),
          events:match_events(*, player:players!match_events_player_id_fkey(*), team:teams(*))
        `)
        .eq('tournament_id', tournamentId)
        .order('match_number');
      if (error) throw error;
      return (data ?? []) as Match[];
    }
    return localStore.matches.map(m => ({
      ...m,
      home_team: localStore.teams.find(t => t.id === m.home_team_id),
      away_team: localStore.teams.find(t => t.id === m.away_team_id),
      winner_team: localStore.teams.find(t => t.id === m.winner_team_id),
      events: localStore.matchEvents.filter(e => e.match_id === m.id),
    }));
  },

  async createMatch(matchData: Partial<Match>): Promise<Match> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('matches').insert(matchData).select().single();
      if (error) throw error;
      return data as Match;
    }
    const newMatch: Match = {
      id: `match-${Date.now()}`,
      tournament_id: matchData.tournament_id || DEFAULT_TOURNAMENT_ID,
      group_id: matchData.group_id || null,
      home_team_id: matchData.home_team_id || null,
      away_team_id: matchData.away_team_id || null,
      stage: matchData.stage || 'group',
      match_number: matchData.match_number || localStore.matches.length + 1,
      scheduled_at: matchData.scheduled_at || new Date().toISOString(),
      status: matchData.status || 'scheduled',
      venue: matchData.venue || 'Turf 1',
      home_score: 0,
      away_score: 0,
      winner_team_id: null,
      is_knockout: matchData.is_knockout || false,
      next_match_id: matchData.next_match_id || null,
      next_match_slot: matchData.next_match_slot || null,
      current_minute: 0,
      started_at: null,
      completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localStore.matches.push(newMatch);
    localStore.saveToStorage();
    return newMatch;
  },

  // SEQUENTIAL SINGLE-TURF FIXTURE SCHEDULER
  async generateSequentialFixtures(
    tournamentId: string,
    format: 'round_robin' | 'group_knockout' | 'straight_knockout',
    startDateTimeStr: string,
    matchDurationMinutes: number = 20,
    breakMinutes: number = 10,
    venueName: string = 'Turf 1'
  ): Promise<Match[]> {
    // Always fetch teams from Supabase when configured
    let teams: Team[];
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('name');
      if (error) throw error;
      teams = (data ?? []) as Team[];
    } else {
      teams = localStore.teams;
    }
    if (teams.length < 2) throw new Error('Need at least 2 teams to generate fixtures');

    const fixtures: Match[] = [];
    let currentMatchNumber = 1;
    let matchTime = new Date(startDateTimeStr);
    const totalSlotMinutes = matchDurationMinutes + breakMinutes;

    if (format === 'round_robin') {
      // Round Robin pairs
      for (let i = 0; i < teams.length; i++) {
        for (let j = i + 1; j < teams.length; j++) {
          fixtures.push({
            id: `rr-${currentMatchNumber}-${Date.now()}`,
            tournament_id: tournamentId,
            group_id: null,
            home_team_id: teams[i].id,
            away_team_id: teams[j].id,
            stage: 'group',
            match_number: currentMatchNumber++,
            scheduled_at: matchTime.toISOString(),
            status: 'scheduled',
            venue: venueName,
            home_score: 0,
            away_score: 0,
            winner_team_id: null,
            is_knockout: false,
            next_match_id: null,
            next_match_slot: null,
            current_minute: 0,
            started_at: null,
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            home_team: teams[i],
            away_team: teams[j],
          });
          matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);
        }
      }
    } else if (format === 'group_knockout') {
      // 2 Groups: Group A (even indexed) and Group B (odd indexed)
      const groupA = teams.filter((_, idx) => idx % 2 === 0);
      const groupB = teams.filter((_, idx) => idx % 2 !== 0);

      // Group A fixtures
      for (let i = 0; i < groupA.length; i++) {
        for (let j = i + 1; j < groupA.length; j++) {
          fixtures.push({
            id: `ga-${currentMatchNumber}-${Date.now()}`,
            tournament_id: tournamentId,
            group_id: 'group-a',
            home_team_id: groupA[i].id,
            away_team_id: groupA[j].id,
            stage: 'group',
            match_number: currentMatchNumber++,
            scheduled_at: matchTime.toISOString(),
            status: 'scheduled',
            venue: venueName,
            home_score: 0,
            away_score: 0,
            winner_team_id: null,
            is_knockout: false,
            next_match_id: null,
            next_match_slot: null,
            current_minute: 0,
            started_at: null,
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            home_team: groupA[i],
            away_team: groupA[j],
          });
          matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);
        }
      }

      // Group B fixtures
      for (let i = 0; i < groupB.length; i++) {
        for (let j = i + 1; j < groupB.length; j++) {
          fixtures.push({
            id: `gb-${currentMatchNumber}-${Date.now()}`,
            tournament_id: tournamentId,
            group_id: 'group-b',
            home_team_id: groupB[i].id,
            away_team_id: groupB[j].id,
            stage: 'group',
            match_number: currentMatchNumber++,
            scheduled_at: matchTime.toISOString(),
            status: 'scheduled',
            venue: venueName,
            home_score: 0,
            away_score: 0,
            winner_team_id: null,
            is_knockout: false,
            next_match_id: null,
            next_match_slot: null,
            current_minute: 0,
            started_at: null,
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            home_team: groupB[i],
            away_team: groupB[j],
          });
          matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);
        }
      }

      // Knockout Final Match placeholder
      const finalMatchId = `final-${Date.now()}`;
      const finalMatch: Match = {
        id: finalMatchId,
        tournament_id: tournamentId,
        group_id: null,
        home_team_id: null,
        away_team_id: null,
        stage: 'final',
        match_number: currentMatchNumber + 2,
        scheduled_at: new Date(matchTime.getTime() + totalSlotMinutes * 2 * 60000).toISOString(),
        status: 'scheduled',
        venue: venueName,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        is_knockout: true,
        next_match_id: null,
        next_match_slot: null,
        current_minute: 0,
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      // Semi-Final 1 (Winner A vs Runner-up B)
      const semi1: Match = {
        id: `sf1-${Date.now()}`,
        tournament_id: tournamentId,
        group_id: null,
        home_team_id: groupA[0]?.id || null,
        away_team_id: groupB[1]?.id || null,
        stage: 'semi_final',
        match_number: currentMatchNumber++,
        scheduled_at: matchTime.toISOString(),
        status: 'scheduled',
        venue: venueName,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        is_knockout: true,
        next_match_id: finalMatchId,
        next_match_slot: 'home',
        current_minute: 0,
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        home_team: groupA[0],
        away_team: groupB[1],
      };
      matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);

      // Semi-Final 2 (Winner B vs Runner-up A)
      const semi2: Match = {
        id: `sf2-${Date.now()}`,
        tournament_id: tournamentId,
        group_id: null,
        home_team_id: groupB[0]?.id || null,
        away_team_id: groupA[1]?.id || null,
        stage: 'semi_final',
        match_number: currentMatchNumber++,
        scheduled_at: matchTime.toISOString(),
        status: 'scheduled',
        venue: venueName,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        is_knockout: true,
        next_match_id: finalMatchId,
        next_match_slot: 'away',
        current_minute: 0,
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        home_team: groupB[0],
        away_team: groupA[1],
      };

      fixtures.push(semi1, semi2, finalMatch);
    }

    localStore.matches = fixtures;
    localStore.saveToStorage();
    return fixtures;
  },

  async updateMatchStatus(matchId: string, status: 'scheduled' | 'live' | 'completed' | 'postponed'): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('matches')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', matchId);
      if (error) throw error;
      return;
    }
    const m = localStore.matches.find(item => item.id === matchId);
    if (m) {
      m.status = status;
      if (status === 'live' && !m.started_at) m.started_at = new Date().toISOString();
      m.updated_at = new Date().toISOString();
      localStore.saveToStorage();
    }
  },

  async updateMatchScore(matchId: string, homeScore: number, awayScore: number, currentMinute?: number): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('matches')
        .update({
          home_score: homeScore,
          away_score: awayScore,
          current_minute: currentMinute ?? 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', matchId);
      if (error) throw error;
      return;
    }
    const m = localStore.matches.find(item => item.id === matchId);
    if (m) {
      m.home_score = homeScore;
      m.away_score = awayScore;
      if (currentMinute !== undefined) m.current_minute = currentMinute;
      m.updated_at = new Date().toISOString();
      localStore.saveToStorage();
    }
  },

  async addMatchEvent(matchId: string, event: Omit<MatchEvent, 'id' | 'created_at'>): Promise<MatchEvent> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('match_events').insert(event).select().single();
      if (error) throw error;
      return data as MatchEvent;
    }
    const newEvent: MatchEvent = {
      id: `me-${Date.now()}`,
      ...event,
      created_at: new Date().toISOString(),
      player: localStore.players.find(p => p.id === event.player_id),
      team: localStore.teams.find(t => t.id === event.team_id),
    };
    localStore.matchEvents.push(newEvent);

    // If goal, auto-increment match score
    const m = localStore.matches.find(item => item.id === matchId);
    if (m && (event.event_type === 'goal' || event.event_type === 'penalty_goal')) {
      if (m.home_team_id === event.team_id) {
        m.home_score += 1;
      } else if (m.away_team_id === event.team_id) {
        m.away_score += 1;
      }
    }
    localStore.saveToStorage();
    return newEvent;
  },

  // TRANSACTIONAL MATCH FINALIZATION & KNOCKOUT PROGRESSION
  async finalizeMatch(matchId: string, homeScore: number, awayScore: number, winnerTeamId?: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('finalize_match', {
        p_match_id: matchId,
        p_home_score: homeScore,
        p_away_score: awayScore,
        p_winner_team_id: winnerTeamId || null,
      });
      if (error) throw error;
      return;
    }

    const m = localStore.matches.find(item => item.id === matchId);
    if (!m) throw new Error('Match not found');

    let winnerId = winnerTeamId;
    if (!winnerId) {
      if (homeScore > awayScore) winnerId = m.home_team_id || undefined;
      else if (awayScore > homeScore) winnerId = m.away_team_id || undefined;
    }

    m.home_score = homeScore;
    m.away_score = awayScore;
    m.winner_team_id = winnerId || null;
    m.status = 'completed';
    m.completed_at = new Date().toISOString();
    m.updated_at = new Date().toISOString();

    // Automatic Knockout advancement
    if (m.is_knockout && m.next_match_id && winnerId) {
      const nextMatch = localStore.matches.find(item => item.id === m.next_match_id);
      if (nextMatch) {
        if (m.next_match_slot === 'home') {
          nextMatch.home_team_id = winnerId;
          nextMatch.home_team = localStore.teams.find(t => t.id === winnerId);
        } else if (m.next_match_slot === 'away') {
          nextMatch.away_team_id = winnerId;
          nextMatch.away_team = localStore.teams.find(t => t.id === winnerId);
        }
        nextMatch.updated_at = new Date().toISOString();
      }
    }

    localStore.saveToStorage();
  },

  // 6. STANDINGS CALCULATION (CONFIGURABLE RULES: PTS, GD, GS)
  async getStandings(tournamentId: string): Promise<StandingsRow[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournament_standings_view')
        .select('*')
        .eq('tournament_id', tournamentId);
      if (error) throw error;
      return (data ?? []) as StandingsRow[];
    }

    // Dynamic calculation from completed group matches
    const completedMatches = localStore.matches.filter(
      m => m.tournament_id === tournamentId && m.status === 'completed' && m.stage === 'group'
    );

    const standingsMap = new Map<string, StandingsRow>();

    // Initialize map with all teams
    localStore.teams.forEach(team => {
      standingsMap.set(team.id, {
        tournament_id: tournamentId,
        group_id: null,
        group_name: null,
        team_id: team.id,
        team_name: team.name,
        team_logo: team.logo_url,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goals_for: 0,
        goals_against: 0,
        goal_difference: 0,
        points: 0,
      });
    });

    const ptsWin = localStore.settings.points_win ?? 3;
    const ptsDraw = localStore.settings.points_draw ?? 1;
    const ptsLoss = localStore.settings.points_loss ?? 0;

    completedMatches.forEach(match => {
      const home = match.home_team_id ? standingsMap.get(match.home_team_id) : null;
      const away = match.away_team_id ? standingsMap.get(match.away_team_id) : null;

      if (home) {
        home.played += 1;
        home.goals_for += match.home_score;
        home.goals_against += match.away_score;
        home.goal_difference = home.goals_for - home.goals_against;

        if (match.home_score > match.away_score) {
          home.won += 1;
          home.points += ptsWin;
        } else if (match.home_score === match.away_score) {
          home.drawn += 1;
          home.points += ptsDraw;
        } else {
          home.lost += 1;
          home.points += ptsLoss;
        }
      }

      if (away) {
        away.played += 1;
        away.goals_for += match.away_score;
        away.goals_against += match.home_score;
        away.goal_difference = away.goals_for - away.goals_against;

        if (match.away_score > match.home_score) {
          away.won += 1;
          away.points += ptsWin;
        } else if (match.away_score === match.home_score) {
          away.drawn += 1;
          away.points += ptsDraw;
        } else {
          away.lost += 1;
          away.points += ptsLoss;
        }
      }
    });

    return Array.from(standingsMap.values()).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.goal_difference !== a.goal_difference) return b.goal_difference - a.goal_difference;
      return b.goals_for - a.goals_for;
    });
  },

  // 7. REALTIME SUBSCRIPTION HELPERS
  subscribeAuction(tournamentId: string, onUpdate: () => void) {
    if (!isSupabaseConfigured()) {
      // Local mode: cross-tab `storage` events (reloads the store) + same-tab write events
      return subscribeLocalStore(onUpdate);
    }

    const channel = supabase
      .channel(`auction-${tournamentId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'auctions', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'bids', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'auction_players', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  subscribeLiveMatches(tournamentId: string, onUpdate: () => void) {
    if (!isSupabaseConfigured()) {
      // Local mode: cross-tab `storage` events (reloads the store) + same-tab write events
      return subscribeLocalStore(onUpdate);
    }

    const channel = supabase
      .channel(`matches-${tournamentId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_events' },
        () => onUpdate()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  // 8. ACCOUNTS: create a captain login and link it to a team (admin only).
  async provisionCaptain(input: ProvisionCaptainInput): Promise<ProvisionCaptainResult> {
    if (!isSupabaseConfigured()) {
      throw new Error('Captain provisioning needs a live backend (Supabase or Cloudflare).');
    }
    const { data, error } = await supabase.functions.invoke('provision-captain', { body: input });
    if (error) throw error;
    return data as ProvisionCaptainResult;
  },

  // 9. CSV IMPORT (offline demo store; the Cloudflare backend does this in one D1 batch).
  // Validated with the same rules as the Worker, then applied all at once.
  async importTeams(tournamentId: string, headers: string[], records: CsvRecord[]): Promise<TeamImportResult> {
    if (isSupabaseConfigured()) throw new Error('CSV import is available on the Cloudflare backend and in the offline demo.');
    const check = checkTeams(headers, records, { existing: localStore.teams, maxTeams: localStore.settings.max_teams });
    if (check.errors.length) throw new ImportRejected(`${check.errors.length} problem(s) in the file; nothing was imported.`, check.errors, check.warnings);
    const now = new Date().toISOString();
    const warnings = [...check.warnings];
    const created = check.rows.map((row, i) => {
      if (row.captain_name) warnings.push({ line: row.line, field: 'captain_name', message: 'Captain accounts and invite links need the live server; ignored in the demo.' });
      const team: Team = {
        id: `team-${Date.now()}-${i}`,
        tournament_id: tournamentId,
        name: row.name,
        slug: row.slug,
        logo_url: null,
        primary_color: row.primary_color,
        secondary_color: row.secondary_color,
        captain_user_id: null,
        status: 'active',
        created_at: now,
        updated_at: now,
      };
      localStore.wallets[team.id] = {
        id: `w-${team.id}`,
        tournament_id: tournamentId,
        team_id: team.id,
        allocated_tokens: localStore.settings.token_budget_per_team,
        spent_tokens: 0,
        updated_at: now,
      };
      return team;
    });
    localStore.teams.push(...created);
    localStore.saveToStorage();
    return { created: created.length, captains: 0, teams: created.map(t => ({ id: t.id, name: t.name, slug: t.slug })), invites: [], warnings };
  },

  async importPlayers(tournamentId: string, headers: string[], records: CsvRecord[]): Promise<PlayerImportResult> {
    if (isSupabaseConfigured()) throw new Error('CSV import is available on the Cloudflare backend and in the offline demo.');
    const check = checkPlayers(headers, records, {
      teams: localStore.teams.map(t => ({ id: t.id, name: t.name, slug: t.slug, members: localStore.teamMembers.filter(m => m.team_id === t.id).length })),
      existingNames: localStore.players.map(p => p.full_name),
      maxSquadSize: localStore.settings.max_squad_size,
    });
    if (check.errors.length) throw new ImportRejected(`${check.errors.length} problem(s) in the file; nothing was imported.`, check.errors, check.warnings);
    const now = new Date().toISOString();
    let order = localStore.auctionPlayers.reduce((m, ap) => Math.max(m, ap.order_index), 0);
    let pool = 0;
    check.rows.forEach((row, i) => {
      const player: Player = {
        id: `p-${Date.now()}-${i}`,
        tournament_id: tournamentId,
        full_name: row.full_name,
        nickname: row.nickname,
        photo_url: row.photo_url,
        position: row.position,
        player_number: row.player_number,
        rating: row.rating,
        stats: { pace: 70, shooting: 70, passing: 70, defense: 70, physical: 70 },
        notes: row.notes,
        registration_status: row.registration_status,
        created_at: now,
        updated_at: now,
      };
      localStore.players.push(player);
      if (row.registration_status === 'auction_pool') {
        pool++;
        localStore.auctionPlayers.push({
          id: `ap-${player.id}`,
          tournament_id: tournamentId,
          player_id: player.id,
          order_index: ++order,
          status: 'upcoming',
          starting_bid: row.starting_bid ?? localStore.settings.min_starting_bid,
          final_price: null,
          winning_team_id: null,
          auctioned_at: null,
          player,
        });
      } else if (row.team_id) {
        localStore.teamMembers.push({
          id: `tm-${player.id}`,
          tournament_id: tournamentId,
          team_id: row.team_id,
          player_id: player.id,
          assignment_type: 'pre_registered',
          acquisition_price: 0,
          jersey_number: row.player_number,
          assigned_at: now,
        });
      }
    });
    localStore.saveToStorage();
    return { created: check.rows.length, auction_pool: pool, pre_registered: check.rows.length - pool, warnings: check.warnings };
  },

  // Reset demo state helper
  resetDemoData() {
    localStore.resetToDefault();
  },
};

export type DataService = typeof legacyDataService;

/**
 * The app's data layer. VITE_BACKEND=cloudflare routes every call to the Worker API;
 * otherwise the Supabase/demo implementation above is used, exactly as before.
 */
export const dataService: DataService =
  BACKEND === 'cloudflare' ? createCloudflareDataService(() => localStore.resetToDefault()) : legacyDataService;
