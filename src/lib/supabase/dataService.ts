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
  AuctionPhase,
  RandomiserPick,
  RandomiserRoundState,
  SquadRevealState,
  TournamentGroup,
  GroupTeam,
} from '@/types/database.types';
import type { CelebrateAction, DrawOp, StoredFormat, TournamentFlow, TournamentStage } from '@/lib/tournament/format/contract';
import type { Lineup } from '@/lib/matchday/contract';
import { addDefaultLineups } from '@/lib/matchday/demoLineups';
import { celebrateOp, drawOp, finalizeOutcome, generateInstantly, presetKnockoutFill, stageAfterFinalize, typeOfLegacyFormat, type FlowChange, type FlowData, type FlowMatch } from '@/lib/tournament/format/flow';
import { buildLiveData, type TournamentLiveData } from '@/lib/tournament/format/live';
import { FORMAT_SETTINGS_KEY, planFormatSave, resolveFormat } from '@/lib/tournament/format/resolve';
import { cardPoints } from '@/lib/tournament/format/standings';
import { cryptoRng } from '@/lib/tournament/format/rng';
import type {
  AcceptedInvite,
  CreateTournamentInput,
  DuplicateTournamentInput,
  Member,
  Membership,
  MemberInviteLink,
  MemberInvitePreview,
  MembersList,
  SlugCheck,
  TournamentBundle,
  TournamentRole,
  TournamentSummary,
  TournamentViewer,
} from '@/types/tenancy';
import { getActiveSlug } from '@/lib/tournament/active';
import { NotSupported, TournamentNotFound } from '@/lib/tournament/errors';
import { slugFromName, slugProblem, suggestSlug } from '@/lib/tournament/slug';
import { duplicateData, duplicateStatus, type Row } from '@/lib/tournament/duplicate';
import { applyMergePatch, extraSettingsPatch } from '@/lib/tournament/theme';
import {
  APP_LIMITS,
  BID_RESET_SECONDS_DEFAULT,
  BID_RESET_SECONDS_MAX,
  BID_RESET_SECONDS_MIN,
  TIMER_SECONDS_DEFAULT,
  TIMER_SECONDS_MAX,
  TIMER_SECONDS_MIN,
} from '@/lib/tournament/limits';
import { allocateRandomly, fairShuffle } from '@/lib/auction/randomiser';
import { createDemoMatchday } from '@/lib/matchday/demoReferee';
import { clockConfig } from '@/lib/matchday/clock';
import { buildWrapped } from '@/lib/auction/wrapped';
import { WRAPPED_SETTINGS_KEY, parseWrappedSettings } from '@/lib/tournament/wrappedSettings';
import { buildReplayTimeline, type ReplayTimeline } from '@/lib/auction/replay';
import type { WrappedStats } from '@/features/auction/wrapped/contract';
import {
  REMOVABLE_STATUSES,
  UNSOLD_STATUSES,
  advanceRound,
  applyPick,
  canStartReveal,
  revealOrderProblem,
  roundOrder,
  startReveal,
  startRound,
} from '@/lib/auction/rounds';

import {
  DEFAULT_TOURNAMENT_ID,
  INITIAL_GROUPS,
  INITIAL_GROUP_TEAMS,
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
import { compressImage, type ImageKind } from '@/lib/media/compress';
import { demoImageUrl, type UploadProgressFn } from '@/lib/media/upload';
import { BACKEND } from '@/lib/backend';
import { fairPick } from '@/lib/fairRandom';
import type { CsvRecord } from '@/lib/import/csv';
import { checkPlayers, checkTeams, type RowIssue } from '@/lib/import/rules';
import { normalizePhone } from '@/lib/phone';
import { ImportRejected, type PlayerImportResult, type TeamImportResult } from '@/lib/import/types';
import { createCloudflareDataService } from '@/lib/cloudflare/dataService';
import { isSport, sportOf } from '@/lib/sport/sport';
import { badmintonSettings } from '@/lib/sport/badminton';
import { parseSfxMessage } from '@/lib/cloudflare/realtime';
import type { SfxMessage, SoundSearchHit, SoundSearchResult, SoundboardConfig } from '@/lib/soundboard/types';
import { normalizeSoundboard, padVolume, soundboardOf, soundboardProblem } from '@/features/soundboard/config';

// ============================================================================
// LOCAL DEMO STORE (docs/design/MULTI_TENANT.md section 5)
// ============================================================================
/**
 * Bump whenever the local demo seed changes shape or content. A saved
 * localStorage snapshot with a different version is discarded and replaced
 * with the fresh seed on load.
 *
 * 4: one slice per tournament (`{ seedVersion, slices }`); version 3 held one tournament's fields
 *    at the top level and is replaced by the seed.
 * 5: 8 teams, no seeded fixtures, groups / group teams / tournament flow in the slice
 *    (docs/design/TOURNAMENT_FORMAT.md).
 * 6: a captain is only a player (0021): the seed flags the demo captain's player; teams hold no
 *    captain field of their own.
 */
export const LOCAL_SEED_VERSION = 6;
export const LOCAL_STORE_KEY = 'tinker_tournament_store';
/** Same-tab broadcast fired (coalesced, async) after every local store write. */
export const LOCAL_STORE_EVENT = 'tinker-store-update';

/** One tournament's data in the offline demo store (the fields of the single-tournament store). */
export interface LocalSlice {
  tournament: Tournament;
  settings: TournamentSettings;
  teams: Team[];
  wallets: Record<string, TeamWallet>;
  players: Player[];
  teamMembers: TeamMember[];
  auction: Auction;
  auctionPlayers: AuctionPlayer[];
  bids: Bid[];
  matches: Match[];
  matchEvents: MatchEvent[];
  transactions: TokenTransaction[];
  /** Tournament flow (docs/design/TOURNAMENT_FORMAT.md): groups from the live draw, positions, stage. */
  groups: TournamentGroup[];
  groupTeams: GroupTeam[];
  flow: TournamentFlow | null;
  /** Captain lineups, one per team per match (src/lib/matchday/lineupDemo.ts). */
  lineups?: Lineup[];
}

/** Fresh copy of the seed auction with "now" timestamps (player 1 in the ring, active). */
function freshAuction(): Auction {
  const now = new Date().toISOString();
  return { ...clone(INITIAL_AUCTION), timer_started_at: now, started_at: now, updated_at: now };
}

/**
 * "A captain is a player, and only a player" (migration 0021, docs/design/CAPTAIN_AS_PLAYER.md) in
 * the demo store: players.is_captain is the only record of captaincy, as on D1. The rules the D1
 * triggers keep are applied here: a captain is on a squad (leaving it ends the captaincy) and a
 * squad has one captain. A team's captain_player_id / captain_user_id are DERIVED from the flags
 * here (every team answer reads them), never set anywhere else. Called on every load and save.
 */
function demoSyncCaptains(s: LocalSlice): LocalSlice {
  const teamOf = new Map(s.teamMembers.map(m => [m.player_id, m.team_id]));
  const captainOf = new Map<string, Player>();
  for (const p of s.players) {
    if (!p.is_captain) continue;
    const team = teamOf.get(p.id);
    if (!team || captainOf.has(team)) p.is_captain = false;
    else captainOf.set(team, p);
  }
  for (const t of s.teams) {
    const c = captainOf.get(t.id);
    t.captain_player_id = c?.id ?? null;
    t.captain_user_id = c?.user_id ?? null;
  }
  return s;
}

/** The seeded tournament. Every field is a deep copy so runtime mutations never leak into the seed constants. */
function seedSlice(): LocalSlice {
  return demoSyncCaptains({
    tournament: clone(INITIAL_TOURNAMENT),
    settings: clone(INITIAL_SETTINGS),
    teams: clone(INITIAL_TEAMS),
    wallets: clone(INITIAL_WALLETS),
    players: clone(INITIAL_PLAYERS),
    teamMembers: clone(INITIAL_TEAM_MEMBERS),
    auction: freshAuction(),
    auctionPlayers: clone(INITIAL_AUCTION_PLAYERS),
    bids: [],
    matches: clone(INITIAL_MATCHES),
    matchEvents: clone(INITIAL_MATCH_EVENTS),
    transactions: [],
    groups: clone(INITIAL_GROUPS),
    groupTeams: clone(INITIAL_GROUP_TEAMS),
    flow: null,
  });
}

/** A saved slice, with the list fields defaulted. Null when it is not a slice at all. */
function readSlice(v: unknown): LocalSlice | null {
  const s = v as Partial<LocalSlice> | null;
  if (!s || typeof s !== 'object') return null;
  if (!s.tournament || typeof s.tournament.id !== 'string' || typeof s.tournament.slug !== 'string') return null;
  if (!s.settings || !s.auction) return null;
  return demoSyncCaptains({
    tournament: s.tournament,
    settings: s.settings,
    teams: Array.isArray(s.teams) ? s.teams : [],
    wallets: s.wallets && typeof s.wallets === 'object' ? s.wallets : {},
    players: Array.isArray(s.players) ? s.players : [],
    teamMembers: Array.isArray(s.teamMembers) ? s.teamMembers : [],
    auction: s.auction,
    auctionPlayers: Array.isArray(s.auctionPlayers) ? s.auctionPlayers : [],
    bids: Array.isArray(s.bids) ? s.bids : [],
    matches: Array.isArray(s.matches) ? s.matches : [],
    matchEvents: Array.isArray(s.matchEvents) ? s.matchEvents : [],
    transactions: Array.isArray(s.transactions) ? s.transactions : [],
    groups: Array.isArray(s.groups) ? s.groups : [],
    groupTeams: Array.isArray(s.groupTeams) ? s.groupTeams : [],
    flow: s.flow && typeof s.flow === 'object' ? s.flow : null,
    lineups: Array.isArray(s.lineups) ? s.lineups : [],
  });
}

/** `window.localStorage`, or null (Node, private mode, blocked storage). */
function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * In-memory / localStorage state container: one slice per tournament, keyed by tournament id.
 * The seeded tournament (DEFAULT_TOURNAMENT_ID) always exists. The active slice is the one of
 * the tab's active slug (the `/t/:slug` in the URL, module state in active.ts, so it is per tab
 * and never persisted); outside a tournament it is the seeded one. Methods that receive a
 * tournament id (or a row id) work on that tournament's slice whatever the active one is, so
 * the demo autopilot can drive the seeded auction from a tab that shows another tournament.
 *
 * Exported for tests only (demoTenancy.test.ts); the app uses the module instance below.
 */
export class LocalTournamentStore {
  slices: Record<string, LocalSlice> = { [DEFAULT_TOURNAMENT_ID]: seedSlice() };

  private notifyScheduled = false;

  constructor() {
    this.loadFromStorage();
  }

  /** The seeded tournament's slice (recreated if it is somehow missing). */
  get seeded(): LocalSlice {
    return (this.slices[DEFAULT_TOURNAMENT_ID] ??= seedSlice());
  }

  /** The slice of this tab's active slug, else the seeded one. */
  get active(): LocalSlice {
    const slug = getActiveSlug();
    return (slug ? this.bySlug(slug) : null) ?? this.seeded;
  }

  /** A tournament's slice; an unknown or missing id falls back to the active slice. */
  slice(tournamentId?: string | null): LocalSlice {
    return (tournamentId ? this.slices[tournamentId] : undefined) ?? this.active;
  }

  bySlug(slug: string): LocalSlice | null {
    for (const s of Object.values(this.slices)) if (s.tournament.slug === slug) return s;
    return null;
  }

  /** The slice holding a row (team, player, match, auction): the active one is tried first. */
  sliceWith(has: (s: LocalSlice) => boolean): LocalSlice {
    const active = this.active;
    if (has(active)) return active;
    for (const s of Object.values(this.slices)) if (has(s)) return s;
    return active;
  }

  list(): LocalSlice[] {
    return Object.values(this.slices);
  }

  /**
   * Read the saved snapshot. On first load a snapshot of another seed version is replaced by
   * the seed. When another tab wrote it (`fromOtherTab`) a different version is ignored instead:
   * an old tab still running the previous build must not start a reset ping-pong with this one.
   */
  loadFromStorage(fromOtherTab = false) {
    const ls = storage();
    if (!ls) return;
    try {
      const saved = ls.getItem(LOCAL_STORE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as { seedVersion?: unknown; slices?: Record<string, unknown> } | null;
      if (parsed?.seedVersion !== LOCAL_SEED_VERSION || !parsed.slices || typeof parsed.slices !== 'object') {
        // Stale snapshot from an older seed: replace it with the current seed.
        if (!fromOtherTab) this.resetToDefault();
        return;
      }
      const next: Record<string, LocalSlice> = {};
      for (const [id, raw] of Object.entries(parsed.slices)) {
        const s = readSlice(raw);
        if (s && s.tournament.id === id) next[id] = s;
      }
      if (!next[DEFAULT_TOURNAMENT_ID]) next[DEFAULT_TOURNAMENT_ID] = seedSlice();
      this.slices = next;
    } catch (e) {
      // ignore
    }
  }

  /**
   * Persist after a write to `changed` (one tournament's slice). The other tournaments are taken
   * from the saved snapshot, not from this tab's memory: another tab may have created, deleted or
   * written a tournament a moment ago and its `storage` event may not have reached this tab yet,
   * so writing the whole in-memory store back would undo that (e.g. the autopilot's next bid
   * would delete a tournament just created in another tab). Last writer wins per tournament.
   * Without `changed` the whole in-memory store is written (reset).
   */
  saveToStorage(changed?: LocalSlice) {
    // Captaincy rules and the derived team captain fields, after every write.
    if (changed) demoSyncCaptains(changed);
    else Object.values(this.slices).forEach(demoSyncCaptains);
    this.write(changed ? this.mergeStored(changed, null) : this.slices);
  }

  /** Saved slices (current version only) with `changed` put in and `removedId` taken out. */
  private mergeStored(changed: LocalSlice | null, removedId: string | null): Record<string, LocalSlice> {
    let base: Record<string, LocalSlice> = this.slices;
    try {
      const raw = storage()?.getItem(LOCAL_STORE_KEY);
      const parsed = raw ? (JSON.parse(raw) as { seedVersion?: unknown; slices?: Record<string, unknown> } | null) : null;
      if (parsed?.seedVersion === LOCAL_SEED_VERSION && parsed.slices && typeof parsed.slices === 'object') {
        base = {};
        for (const [id, v] of Object.entries(parsed.slices)) {
          // The saved copy is the newest one: this tab saves on every write, other tabs too.
          const s = readSlice(v);
          if (s && s.tournament.id === id) base[id] = s;
        }
      }
    } catch {
      base = this.slices;
    }
    const next: Record<string, LocalSlice> = { ...base };
    if (changed) next[changed.tournament.id] = changed;
    if (removedId) delete next[removedId];
    if (!next[DEFAULT_TOURNAMENT_ID]) next[DEFAULT_TOURNAMENT_ID] = this.slices[DEFAULT_TOURNAMENT_ID] ?? seedSlice();
    return next;
  }

  private write(slices: Record<string, LocalSlice>) {
    this.slices = slices;
    try {
      storage()?.setItem(LOCAL_STORE_KEY, JSON.stringify({ seedVersion: LOCAL_SEED_VERSION, slices }));
    } catch (e) {
      // ignore (quota, private mode)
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

  /** Restore the seed and remove every created tournament. */
  resetToDefault() {
    this.slices = { [DEFAULT_TOURNAMENT_ID]: seedSlice() };
    this.saveToStorage();
  }

  /** Restore the seeded tournament only; created tournaments are kept (the autopilot's reseed). */
  resetSeeded() {
    const s = seedSlice();
    this.slices[DEFAULT_TOURNAMENT_ID] = s;
    this.saveToStorage(s);
  }

  /** Remove a tournament (other tabs' tournaments are kept, see saveToStorage). */
  removeSlice(tournamentId: string) {
    delete this.slices[tournamentId];
    this.write(this.mergeStored(null, tournamentId));
  }
}

const localStore = new LocalTournamentStore();

/**
 * Local-mode realtime: re-read the shared localStorage snapshot when another tab
 * writes it (`storage`), and react to same-tab writes (LOCAL_STORE_EVENT, where the
 * in-memory store is already current). Returns an unsubscribe function.
 */
export function subscribeLocalStore(onUpdate: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== LOCAL_STORE_KEY) return;
    localStore.loadFromStorage(true);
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

/**
 * The demo autopilot, simulator and DemoDock always drive the seeded tournament, whichever
 * tournament the tab shows (section 5). Demo backend only.
 */
export function seededDemoTournament(): { tournament: Tournament; settings: TournamentSettings; stage: TournamentStage } {
  const s = localStore.seeded;
  return { tournament: s.tournament, settings: s.settings, stage: s.flow?.stage ?? 'setup' };
}

/** Error of the offline demo store, shaped like the Worker's ApiError (`status`, `code`). */
export class LocalDemoError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'LocalDemoError';
    this.status = status;
    this.code = code;
  }
}

/** Dashboard summary of one slice (the demo organiser has the same role in every tournament here). */
function sliceSummary(s: LocalSlice, role: TournamentRole): TournamentSummary {
  const t = s.tournament;
  return {
    tournament_id: t.id,
    slug: t.slug,
    name: t.name,
    role,
    status: t.status,
    tournament_date: t.tournament_date || null,
    logo_url: t.logo_url ?? null,
    is_public: t.is_public,
    team_count: s.teams.length,
    player_count: s.players.length,
    auction_status: s.auction?.status ?? null,
    sold_count: s.auctionPlayers.filter(ap => ap.status === 'sold' && ap.allocation !== 'random').length,
    sport: sportOf(t),
    created_at: t.created_at,
  };
}

/** Owner first, then newest (the order of GET /api/tournaments). */
const byOwnerThenNewest = (a: TournamentSummary, b: TournamentSummary) =>
  (a.role === 'owner' ? 0 : 1) - (b.role === 'owner' ? 0 : 1) || b.created_at.localeCompare(a.created_at);

/**
 * Demo memberships for AuthContext: every slice of the offline store, with `role` (owner for the
 * demo admin, admin for the demo co-admin). Synchronous, so the auth context can render them
 * without waiting.
 */
export function localDemoMemberships(role: TournamentRole = 'owner'): Membership[] {
  return localStore
    .list()
    .map(s => sliceSummary(s, role))
    .sort(byOwnerThenNewest)
    .map(({ tournament_id, slug, name, role, status, tournament_date, logo_url }) => ({
      tournament_id, slug, name, role, status, tournament_date, logo_url,
    }));
}

/** Demo row id: unique even for several rows created in the same millisecond. */
const rowId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function newLocalId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // fall through
  }
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

/** The wizard's settings keys (CreateTournamentInput.settings). */
const CREATE_SETTING_KEYS = [
  'max_teams', 'token_budget_per_team', 'min_squad_size', 'max_squad_size',
  'min_starting_bid', 'bid_increment', 'max_players_per_team_auction', 'format',
] as const;

/** An empty tournament (status `registration`, auction `pending`), the offline twin of POST /api/tournaments. */
function newSlice(input: CreateTournamentInput, name: string): LocalSlice {
  const id = newLocalId();
  const now = new Date().toISOString();
  const picked: Partial<TournamentSettings> = {};
  for (const k of CREATE_SETTING_KEYS) {
    const v = input.settings?.[k];
    if (v !== undefined && v !== null) (picked as Record<string, unknown>)[k] = v;
  }
  const sport = isSport(input.sport) ? input.sport : 'football';
  const settings: TournamentSettings = {
    ...clone(INITIAL_SETTINGS),
    ...picked,
    // Badminton: categories and courts (src/lib/sport/badminton.ts), as POST /api/tournaments seeds them.
    ...(sport === 'badminton' ? { extra_settings: { badminton: badmintonSettings({ badminton: input.badminton ?? {} }) } } : {}),
    id: `s-${id}`,
    tournament_id: id,
    created_at: now,
    updated_at: now,
  };
  settings.max_teams = clampInt(settings.max_teams, 2, APP_LIMITS.teams_per_tournament, INITIAL_SETTINGS.max_teams);
  if (settings.max_squad_size < settings.min_squad_size) settings.max_squad_size = settings.min_squad_size;
  return {
    tournament: {
      id,
      name,
      slug: input.slug,
      description: null,
      logo_url: null,
      banner_url: null,
      venue_name: input.venue_name?.trim() || '',
      venue_address: '',
      tournament_date: input.tournament_date || '',
      start_time: '09:00:00',
      end_time: '20:00:00',
      status: 'registration',
      is_public: input.is_public ?? true,
      sport,
      created_at: now,
      updated_at: now,
    },
    settings,
    teams: [],
    wallets: {},
    players: [],
    teamMembers: [],
    auction: {
      id: `auc-${id}`,
      tournament_id: id,
      status: 'pending',
      current_player_id: null,
      current_bid: 0,
      current_bidder_team_id: null,
      bid_count: 0,
      timer_seconds: clampInt(input.timer_seconds, TIMER_SECONDS_MIN, TIMER_SECONDS_MAX, TIMER_SECONDS_DEFAULT),
      timer_started_at: null,
      started_at: null,
      ended_at: null,
      updated_at: now,
    },
    auctionPlayers: [],
    bids: [],
    matches: [],
    matchEvents: [],
    transactions: [],
    groups: [],
    groupTeams: [],
    flow: null,
  };
}

/**
 * A copy of a demo tournament (the offline twin of POST /api/tournaments/:id/duplicate): new ids,
 * references remapped and, with `resetPool`, only the registered base squads kept
 * (src/lib/tournament/duplicate.ts). The auction starts fresh; bids and the token history are not
 * copied. Captains who stay on their copied squad stay captain (players.is_captain), without a
 * sign-in account (accounts are never copied). Group ids are shared labels and stay as they are,
 * and so do soundboard pads (demo sounds are not stored per tournament).
 */
function duplicateSlice(s: LocalSlice, name: string, slug: string, resetPool: boolean): LocalSlice {
  const id = newLocalId();
  const now = new Date().toISOString();
  const groupIds = [...new Set(s.matches.map(m => m.group_id).filter((g): g is string => !!g))];
  const rows = <T,>(list: T[]) => list as unknown as Row[];
  const data = duplicateData(
    {
      teams: rows(s.teams),
      wallets: rows(Object.values(s.wallets)),
      players: rows(s.players),
      members: rows(s.teamMembers),
      catalogue: rows(s.auctionPlayers),
      groups: groupIds.map(g => ({ id: g })),
      groupTeams: [],
      matches: rows(s.matches),
      events: rows(s.matchEvents),
    },
    { tournamentId: id, resetPool, budget: s.settings.token_budget_per_team, minStartingBid: s.settings.min_starting_bid, now, newId: newLocalId },
  );
  const wallets: Record<string, TeamWallet> = {};
  for (const w of data.wallets as unknown as TeamWallet[]) wallets[w.team_id] = w;
  const captains = new Set(data.captains);
  for (const p of data.players) if (captains.has(String(p.id))) p.is_captain = true;
  return demoSyncCaptains({
    tournament: {
      ...clone(s.tournament),
      id,
      name,
      slug,
      status: duplicateStatus(s.tournament.status, resetPool) as Tournament['status'],
      created_at: now,
      updated_at: now,
    },
    settings: { ...clone(s.settings), id: `s-${id}`, tournament_id: id, created_at: now, updated_at: now },
    teams: data.teams as unknown as Team[],
    wallets,
    players: data.players as unknown as Player[],
    teamMembers: data.members as unknown as TeamMember[],
    auction: {
      id: `auc-${id}`,
      tournament_id: id,
      status: 'pending',
      current_player_id: null,
      current_bid: 0,
      current_bidder_team_id: null,
      bid_count: 0,
      timer_seconds: s.auction.timer_seconds,
      bid_reset_seconds: s.auction.bid_reset_seconds,
      auto_sell: s.auction.auto_sell,
      auto_draw: s.auction.auto_draw,
      phase: 'auction',
      phase_state: null,
      timer_started_at: null,
      started_at: null,
      ended_at: null,
      updated_at: now,
    },
    auctionPlayers: data.catalogue as unknown as AuctionPlayer[],
    bids: [],
    matches: (data.matches as unknown as Match[]).map((m, i) => ({ ...m, group_id: s.matches[i]?.group_id ?? null })),
    matchEvents: data.events as unknown as MatchEvent[],
    transactions: data.ledger as unknown as TokenTransaction[],
    // The copy starts before the draws (stage setup).
    groups: [],
    groupTeams: [],
    flow: null,
  });
}

// ============================================================================
// SESSION ACCOUNT (demo and Supabase backends)
// ============================================================================
/**
 * The signed-in account, set by AuthContext on every render for the demo and Supabase backends
 * (the Cloudflare backend gets the viewer from the Worker). Used to answer
 * `getTournament().viewer`, `listMyTournaments()` and the demo create / delete checks.
 */
export interface LegacyAccount {
  userId: string;
  role: UserRole;
  displayName?: string;
  email?: string | null;
  /**
   * Demo only: the organiser's role in every tournament of the offline store. Default `owner`
   * (the demo admin); `admin` is the demo co-admin (`?as=coadmin`), who runs tournaments but
   * cannot change the link or visibility, delete, or create.
   */
  tournamentRole?: TournamentRole;
  /** Demo referee (`?as=referee`): referees the seeded tournament only (docs/design/MATCHDAY.md). */
  referee?: boolean;
}

let legacyAccount: LegacyAccount | null = null;

export function setLegacySessionAccount(account: LegacyAccount | null): void {
  legacyAccount = account;
}

/** Role of the demo / Supabase organiser in every tournament (null: not an organiser). */
function demoTournamentRole(): TournamentRole | null {
  if (legacyAccount?.role !== 'admin') return null;
  return isSupabaseConfigured() ? 'owner' : (legacyAccount.tournamentRole ?? 'owner');
}

/** Viewer of `tournamentId` for the current demo / Supabase account. Organisers own everything here (demo co-admin: admin). */
async function legacyViewer(tournamentId: string): Promise<TournamentViewer> {
  if (!legacyAccount) return { role: null, team_id: null };
  const organiserRole = demoTournamentRole();
  if (organiserRole) return { role: organiserRole, team_id: null };
  if (legacyAccount.referee) return tournamentId === DEFAULT_TOURNAMENT_ID ? { role: null, team_id: null, referee: true } : { role: null, team_id: null };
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
  // The demo captain's player (players.user_id) is flagged on their squad.
  const s = localStore.seeded;
  const me = s.players.find(p => p.user_id === legacyAccount!.userId && p.is_captain);
  const team = me ? (s.teamMembers.find(m => m.player_id === me.id)?.team_id ?? null) : null;
  return { role: 'captain', team_id: team };
}

/**
 * The demo store for the match-day modules (src/lib/matchday/lineupDemo.ts): the slice holding a
 * match, saving it, and who the demo account is (organiser of every demo tournament, or a captain).
 */
export const demoMatchdayStore = {
  sliceOfMatch(matchId: string): LocalSlice | null {
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
    return s.matches.some(m => m.id === matchId) ? s : null;
  },
  save(s: LocalSlice): void {
    localStore.saveToStorage(s);
  },
  account(): { userId: string; organiser: boolean } | null {
    return legacyAccount ? { userId: legacyAccount.userId, organiser: demoTournamentRole() !== null } : null;
  },
  /** Every stored lineup of a tournament (player stats: appearances). */
  lineupsOf(tournamentId: string): Lineup[] {
    const s = localStore.sliceWith(x => x.tournament.id === tournamentId);
    return s.tournament.id === tournamentId ? structuredClone(s.lineups ?? []) : [];
  },
};

/** The demo admin as seen by the demo co-admin on the Members page. */
/** Badminton in the offline demo (src/lib/sport/badmintonApi.ts): a tournament's slice, and saving it. */
export const demoBadmintonStore = {
  slice(tournamentId: string): LocalSlice | null {
    return localStore.slices[tournamentId] ?? null;
  },
  save(s: LocalSlice): void {
    localStore.saveToStorage(s);
  },
};

const DEMO_OWNER_MEMBER: Member = {
  user_id: '00000000-0000-0000-0000-000000000099',
  display_name: 'Demo Admin',
  email: 'demo-admin@tourney.dev',
  role: 'owner',
  created_at: '',
  is_you: false,
};

const notSupported = (what: string) => new NotSupported(what);
const CO_ADMINS_LIVE_ONLY = 'Co-admins need the live site.';

/** Demo create / delete / link and visibility changes: only the demo admin (owner of every demo tournament). */
function requireDemoOwner(what: string): void {
  const role = demoTournamentRole();
  if (role === 'owner') return;
  throw new LocalDemoError(
    403,
    'forbidden',
    role === 'admin' ? `Only the owner can ${what}. Switch to the demo admin.` : `Sign in as an organiser to ${what}.`,
  );
}

/**
 * updateTournamentSettings payload: settings columns plus the auction bid clock, and `theme` (the
 * tournament's stage theme, stored as `extra_settings.theme`; null resets it to the default).
 * `extra_settings` is merged into the stored object, not replaced (src/lib/tournament/theme.ts).
 */
export type SettingsUpdate = Partial<TournamentSettings> & { timer_seconds?: number; bid_reset_seconds?: number; theme?: string | null };

/** Result of the unsold-player randomiser. */
export interface RandomiseResult {
  allocated: { player_id: string; team_id: string }[];
  left_unsold: number;
}

// ---- Offline demo store: auction phases (mirrors worker/auction/room.ts, docs/design/ROUNDS_AND_REVEAL.md) ----

const PHASE_LABEL: Record<AuctionPhase, string> = {
  auction: 'the live auction',
  randomiser: 'the randomiser round',
  squad_reveal: 'the squad reveal',
  done: 'the end of the auction',
};

const demoPhase = (s: LocalSlice): AuctionPhase => s.auction.phase ?? 'auction';

/** 409 wrong_phase unless the demo auction is in `expected` (auction commands: the live auction). */
function demoRequirePhase(s: LocalSlice, expected: AuctionPhase = 'auction'): void {
  const phase = demoPhase(s);
  if (phase !== expected) throw new LocalDemoError(409, 'wrong_phase', `Not available during ${PHASE_LABEL[phase]}.`);
}

/** The demo captain may not run admin-only auction commands (no account: the demo tools act as admin). */
function demoRequireAdmin(what: string): void {
  if (legacyAccount?.role === 'captain') throw new LocalDemoError(403, 'admin_only', `Only admins can ${what}.`);
}

const demoSquadCounts = (s: LocalSlice): Record<string, number> =>
  Object.fromEntries(s.teams.map(t => [t.id, s.teamMembers.filter(m => m.team_id === t.id).length]));

const demoUnsold = (s: LocalSlice): string[] =>
  s.auctionPlayers.filter(ap => (UNSOLD_STATUSES as readonly string[]).includes(ap.status)).map(ap => ap.player_id);

const demoRoundState = (s: LocalSlice): RandomiserRoundState | null =>
  demoPhase(s) === 'randomiser' && s.auction.phase_state?.kind === 'randomiser' ? s.auction.phase_state : null;

const demoRevealState = (s: LocalSlice): SquadRevealState | null =>
  demoPhase(s) === 'squad_reveal' && s.auction.phase_state?.kind === 'squad_reveal' ? s.auction.phase_state : null;

function demoSetPhase(s: LocalSlice, phase: AuctionPhase, state: RandomiserRoundState | SquadRevealState | null, now: string): void {
  s.auction = { ...s.auction, phase, phase_state: state, updated_at: now };
}

/** A free, random placement (randomiser): sold at 0, marked 'random', the player joins the squad. */
function demoAssignFree(s: LocalSlice, tournamentId: string, playerId: string, teamId: string, at: string, memberId: string): void {
  const team = s.teams.find(t => t.id === teamId);
  const player = s.players.find(p => p.id === playerId);
  s.auctionPlayers = s.auctionPlayers.map(ap =>
    ap.player_id === playerId
      ? { ...ap, status: 'sold', final_price: 0, winning_team_id: teamId, auctioned_at: at, allocation: 'random', winning_team: team }
      : ap,
  );
  s.teamMembers = s.teamMembers.filter(m => m.player_id !== playerId);
  s.teamMembers.push({
    id: memberId,
    tournament_id: tournamentId,
    team_id: teamId,
    player_id: playerId,
    assignment_type: 'auction_acquired',
    acquisition_price: 0,
    jersey_number: player?.player_number ?? null,
    assigned_at: at,
    player,
    team,
  });
}
// ============================================================================
// SOUNDBOARD (offline demo store; the Worker side is worker/routes/soundboard.ts)
// ============================================================================
/**
 * Demo stand-ins for the myinstants search: free (CC0) clips already shipped in public/assets/sfx,
 * so "import" just keeps the URL and every tab can play it (same origin, no network).
 */
export const DEMO_SOUNDS: readonly (SoundSearchHit & { tags: string })[] = [
  { title: 'Air horn', slug: 'demo-air-horn', url: '/assets/sfx/home-colours/horn.mp3', tags: 'meme horn airhorn stadium' },
  { title: 'Crowd roar', slug: 'demo-crowd-roar', url: '/assets/sfx/deadline-day/roar.mp3', tags: 'meme crowd roar goal' },
  { title: 'Big cheer', slug: 'demo-big-cheer', url: '/assets/sfx/hammer/cheer.mp3', tags: 'meme cheer crowd win' },
  { title: 'Victory fanfare', slug: 'demo-fanfare', url: '/assets/sfx/hammer/fanfare.mp3', tags: 'meme fanfare trumpet win' },
  { title: 'Gavel bang', slug: 'demo-gavel', url: '/assets/sfx/hammer/gavel.mp3', tags: 'meme gavel sold hammer' },
  { title: 'Drum hit', slug: 'demo-drum', url: '/assets/sfx/home-colours/drum.mp3', tags: 'meme drum ba dum tss' },
  { title: 'Dramatic sting', slug: 'demo-sting', url: '/assets/sfx/deadline-day/sting.mp3', tags: 'meme dramatic sting suspense' },
  { title: 'Applause', slug: 'demo-applause', url: '/assets/sfx/solari/applause.mp3', tags: 'meme applause clap' },
  { title: 'Party popper', slug: 'demo-popper', url: '/assets/sfx/tinker/popper.mp3', tags: 'meme party popper pop' },
  { title: 'Whoosh fly-by', slug: 'demo-flyby', url: '/assets/sfx/pit-wall/flyby.mp3', tags: 'meme whoosh flyby fast' },
  { title: 'Bass drop', slug: 'demo-bass-drop', url: '/assets/sfx/kit-launch/bass.mp3', tags: 'meme bass drop' },
  { title: 'Riser', slug: 'demo-riser', url: '/assets/sfx/kit-launch/riser.mp3', tags: 'meme riser build up' },
  { title: 'Chime', slug: 'demo-chime', url: '/assets/sfx/solari/chime.mp3', tags: 'meme chime ding' },
  { title: 'Rubber stamp', slug: 'demo-stamp', url: '/assets/sfx/matchday-press/stamp.mp3', tags: 'meme stamp approved' },
];
const DEMO_SOUND_PAGE = 8;
/** Uploads are kept in the demo store as data URLs, so they are capped well below the live 1 MB. */
export const DEMO_UPLOAD_MAX_BYTES = 256_000;
/** Same-origin tabs hear soundboard presses on this BroadcastChannel (the demo "AuctionRoom"). */
export const DEMO_SFX_CHANNEL = 'tinker-soundboard';

/** A pad URL the demo accepts: a shipped clip or a data URL from an upload. */
export function isDemoSoundUrl(url: string): boolean {
  return /^\/assets\/sfx\/[a-z0-9-]+\/[a-z0-9_-]+\.(mp3|ogg|wav)$/.test(url) || /^data:audio\/(mpeg|ogg|wav);base64,/.test(url);
}

function requireDemoOrganiser(what: string): void {
  if (isSupabaseConfigured()) throw new NotSupported('The soundboard needs the Cloudflare backend or the offline demo.');
  if (!demoTournamentRole()) throw new LocalDemoError(403, 'forbidden', `Only the tournament admins can ${what}.`);
}

function blobToDataUrl(blob: Blob, type: string): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^;,]*/, `data:${type}`));
      r.onerror = () => reject(new LocalDemoError(400, 'bad_request', 'Could not read that file.'));
      r.readAsDataURL(blob);
    });
  }
  return blob.arrayBuffer().then(buf => {
    let bin = '';
    new Uint8Array(buf).forEach(b => (bin += String.fromCharCode(b)));
    return `data:${type};base64,${btoa(bin)}`;
  });
}

/** The offline demo's soundboard API (same shapes and checks as the Worker's). */
export const demoSoundboard = {
  /** Built-in sample list filtered by every word of `q` ("meme" / empty: all of them). */
  search(q: string, page = 1): SoundSearchResult {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const all = DEMO_SOUNDS.filter(s => words.every(w => `${s.title} ${s.tags}`.toLowerCase().includes(w)));
    const p = Math.max(1, Math.floor(page) || 1);
    const results = all.slice((p - 1) * DEMO_SOUND_PAGE, p * DEMO_SOUND_PAGE).map(({ title, url, slug }) => ({ title, url, slug }));
    return { results, page: p, hasMore: all.length > p * DEMO_SOUND_PAGE };
  },

  /** "Import" a sample: the demo keeps its URL. */
  importSound(tournamentId: string, url: string): { url: string; bytes: number } {
    requireDemoOrganiser('add sounds');
    localStore.slice(tournamentId);
    const hit = DEMO_SOUNDS.find(s => s.url === url);
    if (!hit) throw new LocalDemoError(400, 'bad_request', 'The offline demo can only add its sample sounds.');
    return { url: hit.url, bytes: 0 };
  },

  /** Keep an uploaded clip as a data URL (mp3 / ogg / wav, at most DEMO_UPLOAD_MAX_BYTES). */
  async uploadSound(tournamentId: string, file: Blob, type: string): Promise<{ url: string; bytes: number }> {
    requireDemoOrganiser('upload sounds');
    localStore.slice(tournamentId);
    if (!['audio/mpeg', 'audio/ogg', 'audio/wav'].includes(type)) throw new LocalDemoError(415, 'unsupported_media_type', 'Upload an mp3, ogg or wav file.');
    if (file.size === 0) throw new LocalDemoError(400, 'bad_request', 'That file is empty.');
    if (file.size > DEMO_UPLOAD_MAX_BYTES) {
      throw new LocalDemoError(413, 'too_large', `The offline demo keeps uploads up to ${Math.round(DEMO_UPLOAD_MAX_BYTES / 1000)} KB (the live server takes up to 1 MB).`);
    }
    return { url: await blobToDataUrl(file, type), bytes: file.size };
  },

  /** Save the board into the demo tournament's settings (extra_settings.soundboard). */
  save(tournamentId: string, config: SoundboardConfig): TournamentSettings {
    requireDemoOrganiser('change the soundboard');
    const problem = soundboardProblem(config, isDemoSoundUrl);
    if (problem) throw new LocalDemoError(400, 'bad_request', problem);
    const s = localStore.slice(tournamentId);
    const extra = s.settings.extra_settings && typeof s.settings.extra_settings === 'object' ? s.settings.extra_settings : {};
    s.settings = { ...s.settings, extra_settings: { ...extra, soundboard: normalizeSoundboard(config) }, updated_at: new Date().toISOString() };
    localStore.saveToStorage(s);
    return s.settings;
  },

  /** A pad press: unless the target is 'console', every other tab of this tournament hears it. */
  play(tournamentId: string, padId: string, now = new Date()): { ok: true; broadcast: boolean; sent: number } {
    requireDemoOrganiser('play the soundboard');
    const s = localStore.slice(tournamentId);
    const board = soundboardOf(s.settings);
    const pad = board.pads.find(p => p.id === padId);
    if (!pad) throw new LocalDemoError(404, 'not_found', 'That pad is not on the saved soundboard. Save first.');
    if (board.target === 'console') return { ok: true, broadcast: false, sent: 0 };
    const msg: SfxMessage = { type: 'sfx', topic: 'auction', url: pad.url, volume: padVolume(board, pad), padId: pad.id, label: pad.label, at: now.toISOString() };
    let sent = 0;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel(DEMO_SFX_CHANNEL);
        ch.postMessage({ tournamentId: s.tournament.id, msg });
        ch.close();
        sent = 1;
      }
    } catch {
      // no BroadcastChannel (old browser, Node): nothing to deliver
    }
    return { ok: true, broadcast: true, sent };
  },
};

/** Demo soundboard presses for a tournament, from other tabs (the demo's realtime "sfx" frames). */
export function subscribeDemoSfx(tournamentId: string, onSfx: (msg: SfxMessage) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(DEMO_SFX_CHANNEL);
  ch.onmessage = (ev: MessageEvent) => {
    const data = ev.data as { tournamentId?: unknown; msg?: unknown } | null;
    if (!data || data.tournamentId !== tournamentId) return;
    const msg = parseSfxMessage(data.msg);
    if (msg) onSfx(msg);
  };
  return () => ch.close();
}

/**
 * Make a player their team's captain in the demo store (the offline twin of
 * POST /api/players/:id/captain and worker/routes/captains.ts captainPlan): on that team's squad, or
 * on no team (then they join it, leaving the auction pool); the player's account is reused or made;
 * the team's previous captain is unflagged (a player again, account kept). Does not save.
 */
function demoMakeCaptain(s: LocalSlice, playerId: string, teamId?: string | null): MakeCaptainResult {
  const player = s.players.find(p => p.id === playerId);
  if (!player) throw new LocalDemoError(404, 'not_found', 'Player not found');
  const member = s.teamMembers.find(m => m.player_id === playerId) ?? null;
  const target = teamId || member?.team_id;
  if (!target) throw new LocalDemoError(400, 'bad_request', `${player.full_name} is on no team: pick a team.`);
  const team = s.teams.find(t => t.id === target);
  if (!team) throw new LocalDemoError(400, 'bad_request', 'That team is not in this tournament.');
  if (member && member.team_id !== team.id) {
    const other = s.teams.find(t => t.id === member.team_id);
    throw new LocalDemoError(409, 'conflict', `${player.full_name} plays for ${other?.name ?? 'another team'}. A captain captains their own team.`);
  }
  if (member && player.is_captain && player.user_id) {
    return { captain_user_id: player.user_id, player_id: player.id, team_id: team.id, team_name: team.name, created_account: false, converted_player_login: false, previous_captain_user_id: null, previous_captain_player_id: null };
  }
  const now = new Date().toISOString();
  if (!member) {
    if (player.registration_status === 'withdrawn') throw new LocalDemoError(409, 'conflict', `${player.full_name} is withdrawn. Set them back to pre-registered first.`);
    if (s.auction.current_player_id === playerId) throw new LocalDemoError(409, 'conflict', `${player.full_name} is in the auction ring. Sell or mark unsold first.`);
    const n = s.teamMembers.filter(m => m.team_id === team.id).length;
    const cap = s.settings.max_squad_size;
    if (cap && n + 1 > cap) throw new LocalDemoError(409, 'conflict', `${team.name} already has ${n} players (max_squad_size is ${cap}).`);
    if (player.registration_status === 'auction_pool') {
      s.auctionPlayers = s.auctionPlayers.filter(ap => ap.player_id !== playerId || ap.status === 'sold');
      player.registration_status = 'pre_registered';
    }
    s.teamMembers.push({
      id: rowId('tm'),
      tournament_id: player.tournament_id,
      team_id: team.id,
      player_id: player.id,
      assignment_type: 'captain',
      acquisition_price: 0,
      jersey_number: player.player_number,
      assigned_at: now,
      player,
    });
  }
  const createdAccount = !player.user_id;
  if (!player.user_id) player.user_id = `demo-account-${player.id}`;
  // The previous captain of the squad is a player again.
  let previous: Player | null = null;
  for (const m of s.teamMembers.filter(x => x.team_id === team.id)) {
    const p = s.players.find(x => x.id === m.player_id);
    if (p && p.id !== player.id && p.is_captain) {
      p.is_captain = false;
      p.updated_at = now;
      previous = p;
    }
  }
  player.is_captain = true;
  player.updated_at = now;
  demoSyncCaptains(s);
  return {
    captain_user_id: player.user_id,
    player_id: player.id,
    team_id: team.id,
    team_name: team.name,
    created_account: createdAccount,
    converted_player_login: false,
    previous_captain_user_id: previous?.user_id ?? null,
    previous_captain_player_id: previous?.id ?? null,
  };
}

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

/** Answer of "make captain" (POST /api/players/:id/captain, or the demo store). */
export interface MakeCaptainResult {
  captain_user_id: string;
  player_id: string;
  team_id: string;
  team_name: string;
  /** A sign-in account was created for the player (else their existing one was reused). */
  created_account: boolean;
  /** Always false since 0021 (a player has one account); older Workers may send true. */
  converted_player_login?: boolean;
  /** The team's captain before (a player again; their account and links are kept). */
  previous_captain_user_id: string | null;
  previous_captain_player_id?: string | null;
}

/**
 * Supabase Storage upload (bucket player-photos / team-logos), after the same in-browser resize as
 * the Cloudflare backend. Without Supabase (the demo) the image is kept as a small data URL.
 */
async function uploadLegacyImage(bucket: 'player-photos' | 'team-logos', kind: ImageKind, file: File, tournamentId: string, onProgress?: UploadProgressFn): Promise<string> {
  if (!isSupabaseConfigured()) return demoImageUrl(file, kind, onProgress);
  onProgress?.({ stage: 'preparing' });
  const image = await compressImage(file, kind);
  onProgress?.({ stage: 'uploading', loaded: 0, total: image.blob.size, image });
  const ext = image.type === 'image/webp' ? 'webp' : image.type === 'image/png' ? 'png' : 'jpg';
  const filePath = `${tournamentId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error: uploadError } = await supabase.storage.from(bucket).upload(filePath, image.blob, {
    contentType: image.type,
    cacheControl: '31536000',
    upsert: false,
  });
  if (uploadError) throw uploadError;
  onProgress?.({ stage: 'done', image });
  return supabase.storage.from(bucket).getPublicUrl(filePath).data.publicUrl;
}

/**
 * `phone` of a player write normalised like the Worker does (src/lib/phone.ts); throws on a bad
 * number. The legacy Supabase project has no phone column, so it is dropped there.
 */
function localPhone<T extends { phone?: string | null }>(data: T): T {
  if (!('phone' in data) || data.phone === undefined) return data;
  if (isSupabaseConfigured()) {
    const { phone: _phone, ...rest } = data;
    return rest as T;
  }
  const r = normalizePhone(data.phone);
  if (!r.ok) throw new Error(`Phone ${r.error}`);
  return { ...data, phone: r.value };
}

/** createPlayer / updatePlayer input: `team_id` puts a pre-registered player in a squad (null = none). */
export type PlayerInput = Omit<Player, 'id' | 'created_at' | 'updated_at'> & { team_id?: string | null };
export type PlayerUpdate = Partial<Player> & { team_id?: string | null };

interface LocalPlacement {
  status: Player['registration_status'];
  member: TeamMember | null;
  /** Already in the auction catalogue (createPlayer adds its own row, so it passes true). */
  pool: boolean;
}

/** Tokens a team has left in the offline store (allocated - spent; 0 without a wallet). */
function localPurseLeft(s: LocalSlice, teamId: string): number {
  const w = s.wallets[teamId];
  return w ? w.allocated_tokens - w.spent_tokens : 0;
}

/** Charge (amount > 0, an 'adjustment') or refund (amount < 0, a 'refund') a team's purse in the offline store. */
function localPurseChange(s: LocalSlice, teamId: string, playerId: string, amount: number, description: string): void {
  const now = new Date().toISOString();
  const w = s.wallets[teamId];
  if (w) {
    w.spent_tokens = Math.max(0, w.spent_tokens + amount);
    w.updated_at = now;
  }
  s.transactions.push({
    id: rowId('tx'),
    tournament_id: s.tournament.id,
    team_id: teamId,
    transaction_type: amount > 0 ? 'adjustment' : 'refund',
    amount: Math.abs(amount),
    reference_id: playerId,
    description,
    created_at: now,
  });
}

/**
 * Offline-store twin of the Worker's placementPlan (worker/routes/tournaments.ts): squad moves
 * for pre-registered players and the auction catalogue following the registration status.
 * Throws before changing anything.
 */
function placeLocally(
  s: ReturnType<typeof localStore.slice>,
  player: Player,
  before: LocalPlacement,
  teamId: string | null | undefined,
  jerseyChanged = false,
) {
  const ap = s.auctionPlayers.find(a => a.player_id === player.id);
  const sold = before.member?.assignment_type === 'auction_acquired' || ap?.status === 'sold';
  const statusChanged = player.registration_status !== before.status;
  if (ap?.status === 'in_ring' && statusChanged) throw new Error('This player is in the auction ring. Sell or mark unsold first.');
  if (sold && statusChanged) throw new Error('This player was bought at auction; use Undo sale (Players page or the Sold list on the auction console) first.');
  if (sold && teamId !== undefined && teamId !== before.member?.team_id) {
    throw new Error('This player was bought at auction; use Undo sale (Players page or the Sold list on the auction console) to change the team.');
  }
  if (player.registration_status === 'auction_pool' && teamId) {
    throw new Error('Auction pool players get their team when they are sold. Set the player to pre-registered to choose a team.');
  }
  let target = teamId;
  if (player.registration_status === 'auction_pool' && before.member && !sold) target = null;
  // What the admin charged for this placement (assignPlayer): refunded, or moved with the player.
  const charged = !sold && before.member ? Math.max(0, before.member.acquisition_price ?? 0) : 0;
  if (target !== undefined && !sold && target !== (before.member?.team_id ?? null)) {
    if (target === null) {
      if (charged > 0 && before.member) localPurseChange(s, before.member.team_id, player.id, -charged, `${player.full_name} taken off the team: placement refunded`);
      s.teamMembers = s.teamMembers.filter(m => m.player_id !== player.id || m.assignment_type === 'auction_acquired');
    } else {
      const team = s.teams.find(t => t.id === target);
      if (!team) throw new Error('That team is not in this tournament.');
      const n = s.teamMembers.filter(m => m.team_id === target).length;
      const cap = s.settings?.max_squad_size;
      if (cap && n + 1 > cap) throw new Error(`${team.name} already has ${n} players (max_squad_size is ${cap}).`);
      if (charged > 0 && before.member) {
        const purse = localPurseLeft(s, team.id);
        if (purse < charged) throw new Error(`${team.name} has ${purse} TKN left; this placement was charged ${charged}. Set No team first (refunds it), then assign again.`);
        localPurseChange(s, before.member.team_id, player.id, -charged, `${player.full_name} moved to another team: placement refunded`);
        localPurseChange(s, team.id, player.id, charged, `Assigned by the admin: ${player.full_name} (moved from another team)`);
      }
      const at = new Date().toISOString();
      if (before.member) {
        s.teamMembers = s.teamMembers.map(m => (m.player_id === player.id ? { ...m, team_id: team.id, team, assigned_at: at } : m));
      } else {
        s.teamMembers.push({
          id: `tm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          tournament_id: player.tournament_id,
          team_id: team.id,
          player_id: player.id,
          assignment_type: 'pre_registered',
          acquisition_price: 0,
          jersey_number: player.player_number,
          assigned_at: at,
          player,
          team,
        });
      }
    }
  }
  s.teamMembers = s.teamMembers.map(m =>
    m.player_id === player.id ? { ...m, player, jersey_number: jerseyChanged ? player.player_number : m.jersey_number } : m,
  );
  if (statusChanged && player.registration_status === 'pre_registered') {
    s.auctionPlayers = s.auctionPlayers.filter(a => a.player_id !== player.id || a.status === 'sold');
  }
  if (statusChanged && player.registration_status === 'auction_pool' && !before.pool) {
    s.auctionPlayers.push({
      id: `ap-${player.id}`,
      tournament_id: player.tournament_id,
      player_id: player.id,
      order_index: s.auctionPlayers.length + 1,
      status: 'upcoming',
      starting_bid: s.settings?.min_starting_bid ?? 50,
      final_price: null,
      winning_team_id: null,
      auctioned_at: null,
      player,
    });
  }
}

// ============================================================================
// TOURNAMENT FLOW IN THE DEMO STORE (docs/design/TOURNAMENT_FORMAT.md)
// Same pure rules as the AuctionRoom (src/lib/tournament/format/flow.ts): the store builds the
// same FlowData, runs the same command and applies the same change list to its slice.
// ============================================================================

/**
 * The effective format of a demo tournament (extra_settings.format over OWNER_FORMAT). The demo runs
 * at the venue: times without an offset are this browser's local time.
 */
function demoFormat(s: LocalSlice) {
  const f = resolveFormat((s.settings.extra_settings?.[FORMAT_SETTINGS_KEY] as StoredFormat | undefined) ?? null, s.settings);
  return f.schedule.utcOffsetMinutes === undefined ? { ...f, schedule: { ...f.schedule, utcOffsetMinutes: -new Date().getTimezoneOffset() } } : f;
}

const demoFlowMatches = (s: LocalSlice): (FlowMatch & Match)[] => s.matches.map(m => ({ ...m, code: m.code ?? null }));

function demoCards(s: LocalSlice): Record<string, number> | null {
  const group = new Set(s.matches.filter(m => m.stage === 'group').map(m => m.id));
  const cards = s.matchEvents.filter(e => group.has(e.match_id) && (e.event_type === 'yellow_card' || e.event_type === 'red_card'));
  return cards.length ? cardPoints(cards) : null;
}

function demoFlowData(s: LocalSlice): FlowData {
  return {
    tournamentId: s.tournament.id,
    format: demoFormat(s),
    flow: s.flow,
    tournament: s.tournament,
    teams: [...s.teams]
      .filter(t => !t.status || t.status === 'active')
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map(t => ({ id: t.id, spend: s.wallets[t.id]?.spent_tokens ?? 0 })),
    groups: s.groups,
    groupTeams: s.groupTeams.map(g => ({ group_id: g.group_id, team_id: g.team_id, position: g.position ?? null })),
    matches: demoFlowMatches(s),
    cards: demoCards(s),
    auction: { phase: s.auction.phase ?? 'auction', current_player_id: s.auction.current_player_id },
  };
}

/** Apply the engine's changes to a demo slice (the offline twin of worker/format/flow.ts). */
function applyDemoFlowChanges(s: LocalSlice, changes: readonly FlowChange[], now: string): void {
  const tid = s.tournament.id;
  for (const c of changes) {
    switch (c.type) {
      case 'flow':
        s.flow = {
          tournament_id: tid,
          stage: c.stage,
          draw_state: c.draw_state,
          updated_at: now,
          lots: c.lots === undefined ? s.flow?.lots ?? null : c.lots,
          // Leaving the completed stage drops the celebration (like the Worker's upsert).
          celebrate_at: c.stage === 'completed' ? s.flow?.celebrate_at ?? null : null,
        };
        break;
      case 'celebrate':
        if (s.flow) s.flow = { ...s.flow, celebrate_at: c.at, updated_at: now };
        break;
      case 'delete_groups':
        s.groups = [];
        s.groupTeams = [];
        s.matches = s.matches.map(m => (m.group_id ? { ...m, group_id: null } : m));
        break;
      case 'insert_groups':
        s.groups.push(...c.groups.map(g => ({ id: g.id, tournament_id: tid, name: g.name, order_index: g.order_index })));
        break;
      case 'insert_group_team':
        if (s.groups.some(g => g.id === c.group_id)) s.groupTeams.push({ id: rowId('gt'), group_id: c.group_id, team_id: c.team_id, position: c.position, pot: c.pot });
        break;
      case 'delete_group_team':
        s.groupTeams = s.groupTeams.filter(g => !(g.group_id === c.group_id && g.team_id === c.team_id));
        break;
      case 'delete_unplayed_matches': {
        const played = (m: Match) => m.status === 'live' || m.status === 'completed';
        const knockout = (m: Match) => m.is_knockout || m.stage !== 'group';
        const drop = (m: Match) => !played(m) && (c.scope === 'all' || (c.scope === 'knockout' ? knockout(m) : !knockout(m)));
        const gone = new Set(s.matches.filter(drop).map(m => m.id));
        s.matches = s.matches
          .filter(m => !gone.has(m.id))
          .map(m => ({
            ...m,
            next_match_id: m.next_match_id && gone.has(m.next_match_id) ? null : m.next_match_id,
            loser_next_match_id: m.loser_next_match_id && gone.has(m.loser_next_match_id) ? null : m.loser_next_match_id ?? null,
          }));
        s.matchEvents = s.matchEvents.filter(e => !gone.has(e.match_id));
        break;
      }
      case 'set_match_teams': {
        const by = new Map(c.matches.map(m => [m.id, m]));
        s.matches = s.matches.map(m => {
          const r = by.get(m.id);
          if (!r || m.status === 'live' || m.status === 'completed') return m;
          const team = (id: string | null) => (id ? s.teams.find(t => t.id === id) : undefined);
          return { ...m, home_team_id: r.home_team_id, away_team_id: r.away_team_id, home_team: team(r.home_team_id), away_team: team(r.away_team_id), updated_at: now };
        });
        break;
      }
      case 'retime_matches': {
        const by = new Map(c.matches.map(m => [m.id, m]));
        s.matches = s.matches.map(m => {
          const r = by.get(m.id);
          return r && m.status !== 'live' && m.status !== 'completed' ? { ...m, scheduled_at: r.scheduled_at, venue: r.venue, updated_at: now } : m;
        });
        break;
      }
      case 'insert_matches':
        s.matches.push(
          ...c.matches.map(
            (m): Match => ({
              id: m.id,
              tournament_id: tid,
              group_id: m.group_id,
              home_team_id: m.home_team_id,
              away_team_id: m.away_team_id,
              stage: m.stage,
              match_number: m.match_number,
              scheduled_at: m.scheduled_at,
              status: 'scheduled',
              venue: m.venue,
              home_score: 0,
              away_score: 0,
              winner_team_id: null,
              is_knockout: m.is_knockout,
              next_match_id: m.next_match_id,
              next_match_slot: m.next_slot,
              code: m.code,
              round: m.round,
              home_source: m.home_source,
              away_source: m.away_source,
              home_pens: null,
              away_pens: null,
              loser_next_match_id: m.loser_next_match_id,
              loser_next_match_slot: m.loser_next_slot,
              current_minute: 0,
              started_at: null,
              completed_at: null,
              created_at: now,
              updated_at: now,
            }),
          ),
        );
        break;
    }
  }
}

/** Finalise a demo match with the Worker's rules (pens for a level knockout match, loser to 3P, stage). */
function demoFinalize(
  s: LocalSlice,
  matchId: string,
  home: number,
  away: number,
  pens: { home?: number | null; away?: number | null },
  explicitWinner?: string | null,
): void {
  const m = s.matches.find(item => item.id === matchId);
  if (!m) throw new LocalDemoError(404, 'not_found', 'Match not found');
  if (explicitWinner && explicitWinner !== m.home_team_id && explicitWinner !== m.away_team_id) {
    throw new LocalDemoError(400, 'bad_request', 'winner_team_id is not playing in this match');
  }
  const out = finalizeOutcome(m, home, away, pens);
  if (!out.ok) throw new LocalDemoError(out.error.status, out.error.code, out.error.message);
  const knockout = m.is_knockout || m.stage !== 'group';
  const winner = out.winner ?? (!knockout && home === away ? explicitWinner ?? null : null);
  const nextStage = stageAfterFinalize(s.flow?.stage ?? null, m, demoFlowMatches(s));
  const now = new Date().toISOString();
  Object.assign(m, { home_score: home, away_score: away, home_pens: out.home_pens, away_pens: out.away_pens, winner_team_id: winner, status: 'completed', completed_at: now, updated_at: now });
  const fill = (id: string | null | undefined, slot: string | null | undefined, team: string | null) => {
    const target = id ? s.matches.find(x => x.id === id) : undefined;
    if (!target || !team || (slot !== 'home' && slot !== 'away')) return;
    if (slot === 'home') {
      target.home_team_id = team;
      target.home_team = s.teams.find(t => t.id === team);
    } else {
      target.away_team_id = team;
      target.away_team = s.teams.find(t => t.id === team);
    }
    target.updated_at = now;
  };
  if (knockout) {
    fill(m.next_match_id, m.next_match_slot, winner);
    fill(m.loser_next_match_id, m.loser_next_match_slot, out.loser);
  }
  // The final whistle starts the Road to the Final on every screen (celebrate_at), like the Worker.
  if (nextStage && s.flow) s.flow = { ...s.flow, stage: nextStage, updated_at: now, ...(nextStage === 'completed' ? { celebrate_at: now } : {}) };
  // Preset bracket: the last group result fills the knockout teams (stage knockout).
  if (!knockout) applyDemoFlowChanges(s, presetKnockoutFill(demoFlowData(s), newLocalId), now);
  // Seeded demo: the teams of a knockout match just filled get a default lineup.
  if (knockout && s.tournament.id === DEFAULT_TOURNAMENT_ID) addDefaultLineups(s, now);
}

/**
 * The offline demo's referee API (docs/design/MATCHDAY.md): same rules and shapes as
 * worker/routes/referee.ts (src/lib/matchday/demoReferee.ts). The demo admins run every tournament;
 * the demo referee (`?as=referee`) the seeded one.
 */
export const demoMatchday = createDemoMatchday<LocalSlice>({
  slice: id => localStore.slice(id),
  sliceWithMatch: matchId => localStore.sliceWith(x => x.matches.some(m => m.id === matchId)),
  save: s => localStore.saveToStorage(s),
  role: tid => (demoTournamentRole() ? 'admin' : legacyAccount?.referee && tid === DEFAULT_TOURNAMENT_ID ? 'referee' : null),
  finalize: (s, id, home, away, pens) => demoFinalize(s, id, home, away, pens),
  clockConfig: s =>
    clockConfig({ matchMinutes: demoFormat(s).schedule.matchMinutes, halfMinutes: s.settings.half_duration_minutes, settingsMatchMinutes: s.settings.match_duration_minutes }),
  error: (status, code, message) => new LocalDemoError(status, code, message),
  newId: prefix => rowId(prefix),
  origin: () => (typeof window !== 'undefined' ? window.location.origin : ''),
});

/** A team with its squad (members[].player), for match rows (the scorer lists them). */
function demoSquad(s: LocalSlice, teamId: string | null): Team | undefined {
  const t = teamId ? s.teams.find(x => x.id === teamId) : undefined;
  if (!t) return undefined;
  return { ...t, members: s.teamMembers.filter(m => m.team_id === t.id).map(m => ({ ...m, player: s.players.find(p => p.id === m.player_id) ?? m.player })) };
}

const legacyDataService = {
  // 1. TOURNAMENT & SETTINGS
  /**
   * No slug: the tournament in the URL (active slug), else the first / only one (demo: the seeded
   * one). Demo: an unknown slug, or a private tournament the account has no role in, throws
   * TournamentNotFound.
   */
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
    // Demo / offline: the slice with that slug (section 5).
    const s = slug ? localStore.bySlug(slug) : localStore.active;
    if (!s) throw new TournamentNotFound();
    const viewer = await legacyViewer(s.tournament.id);
    if (!s.tournament.is_public && viewer.role === null) throw new TournamentNotFound();
    return { tournament: s.tournament, settings: s.settings, viewer };
  },

  /** Demo: a slug change follows the shared rules; the seeded tournament's link is fixed (old shared links point at it). */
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
    const s = localStore.slice(id);
    const changesSlug = updates.slug !== undefined && updates.slug !== s.tournament.slug;
    if (changesSlug || (updates.is_public !== undefined && updates.is_public !== s.tournament.is_public)) {
      requireDemoOwner(changesSlug ? "change the tournament's link" : "change the tournament's visibility");
    }
    if (changesSlug && updates.slug !== undefined) {
      if (s.tournament.id === DEFAULT_TOURNAMENT_ID) throw new NotSupported('The demo tournament keeps its link.');
      const problem = slugProblem(updates.slug);
      if (problem) throw new LocalDemoError(400, 'bad_request', problem === 'reserved' ? 'That link is reserved.' : 'Use 3-40 lowercase letters, digits and single hyphens.');
      const owner = localStore.bySlug(updates.slug);
      if (owner && owner !== s) throw new LocalDemoError(409, 'slug_taken', 'That link is taken.');
    }
    s.tournament = { ...s.tournament, ...updates, id: s.tournament.id, updated_at: new Date().toISOString() };
    localStore.saveToStorage(s);
    return s.tournament;
  },

  /** `timer_seconds` is the auction bid clock: written to auction.timer_seconds offline, ignored on Supabase. */
  async updateTournamentSettings(tournamentId: string, input: SettingsUpdate): Promise<TournamentSettings> {
    const { timer_seconds, bid_reset_seconds, theme, extra_settings, ...columns } = input;
    // Same rules as the Worker: `theme` lives in extra_settings, which is merged, not replaced.
    const extra = extraSettingsPatch({ theme, extra_settings });
    if (extra && 'error' in extra) throw new LocalDemoError(400, 'bad_request', extra.error);
    if (extra && WRAPPED_SETTINGS_KEY in extra.patch && extra.patch[WRAPPED_SETTINGS_KEY] !== null) {
      // Same rule as the Worker (the offline demo has no uploaded tracks, so: 'builtin' or 'off').
      const w = parseWrappedSettings(extra.patch[WRAPPED_SETTINGS_KEY], tournamentId);
      if (!w.ok) throw new LocalDemoError(400, 'bad_request', w.error);
      extra.patch[WRAPPED_SETTINGS_KEY] = w.value;
    }
    if (isSupabaseConfigured()) {
      let updates: Partial<TournamentSettings> = columns;
      if (extra) {
        const { data: cur, error: readError } = await supabase.from('tournament_settings').select('extra_settings').eq('tournament_id', tournamentId).single();
        if (readError) throw readError;
        updates = { ...columns, extra_settings: applyMergePatch((cur as { extra_settings?: unknown } | null)?.extra_settings, extra.patch) };
      }
      const { data, error } = await supabase
        .from('tournament_settings')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('tournament_id', tournamentId)
        .select()
        .single();
      if (error) throw error;
      return data as TournamentSettings;
    }
    const s = localStore.slice(tournamentId);
    if (extra && !demoTournamentRole()) throw new LocalDemoError(403, 'forbidden', 'Only the tournament admins can change the theme.');
    // The format (extra_settings.format): same rules as the Worker (planFormatSave), written whole.
    let formatPatch: Record<string, unknown> | null | undefined;
    if (extra && FORMAT_SETTINGS_KEY in extra.patch) {
      formatPatch = extra.patch[FORMAT_SETTINGS_KEY] as Record<string, unknown> | null;
      delete extra.patch[FORMAT_SETTINGS_KEY];
    }
    const cols = columns as Partial<TournamentSettings>;
    const plan = planFormatSave({
      current: (s.settings.extra_settings?.[FORMAT_SETTINGS_KEY] as StoredFormat | undefined) ?? null,
      patch: formatPatch,
      columns: {
        points_win: cols.points_win ?? s.settings.points_win,
        points_draw: cols.points_draw ?? s.settings.points_draw,
        points_loss: cols.points_loss ?? s.settings.points_loss,
      },
      pointsTouched: cols.points_win !== undefined || cols.points_draw !== undefined || cols.points_loss !== undefined,
      stage: s.flow?.stage ?? null,
    });
    if (plan && !plan.ok) throw new LocalDemoError(plan.status, plan.code, plan.message);
    let extraNext = extra ? applyMergePatch(s.settings.extra_settings, extra.patch) : s.settings.extra_settings;
    if (plan?.ok) {
      extraNext = { ...(extraNext ?? {}) };
      if (plan.stored) extraNext[FORMAT_SETTINGS_KEY] = plan.stored;
      else delete extraNext[FORMAT_SETTINGS_KEY];
    }
    s.settings = {
      ...s.settings,
      ...columns,
      ...(plan?.ok ? (plan.columns as Partial<TournamentSettings>) : {}),
      extra_settings: extraNext,
      updated_at: new Date().toISOString(),
    };
    if (typeof timer_seconds === 'number') {
      s.auction = { ...s.auction, timer_seconds: clampInt(timer_seconds, TIMER_SECONDS_MIN, TIMER_SECONDS_MAX, s.auction.timer_seconds) };
    }
    if (typeof bid_reset_seconds === 'number') {
      s.auction = {
        ...s.auction,
        bid_reset_seconds: clampInt(bid_reset_seconds, BID_RESET_SECONDS_MIN, BID_RESET_SECONDS_MAX, s.auction.bid_reset_seconds ?? BID_RESET_SECONDS_DEFAULT),
      };
    }
    localStore.saveToStorage(s);
    return s.settings;
  },

  // 1b. TENANCY (docs/design/MULTI_TENANT.md sections 4.3 and 5)
  /** Tournaments the account manages. Demo: every slice for the demo admin. Supabase: the single tournament for admins. */
  async listMyTournaments(): Promise<TournamentSummary[]> {
    if (!legacyAccount || legacyAccount.role !== 'admin') return [];
    if (!isSupabaseConfigured()) {
      const role = demoTournamentRole() ?? 'owner';
      return localStore.list().map(s => sliceSummary(s, role)).sort(byOwnerThenNewest);
    }
    const { data, error } = await supabase.from('tournaments').select('*').order('created_at').limit(1);
    if (error) throw error;
    if (!data?.[0]) return [];
    const tournament = data[0] as Tournament;
    const [teams, players, auction] = await Promise.all([
      supabase.from('teams').select('id', { count: 'exact', head: true }).eq('tournament_id', tournament.id),
      supabase.from('players').select('id', { count: 'exact', head: true }).eq('tournament_id', tournament.id),
      supabase.from('auctions').select('status').eq('tournament_id', tournament.id).limit(1),
    ]);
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
        team_count: teams.count ?? 0,
        player_count: players.count ?? 0,
        auction_status: ((auction.data?.[0] as { status?: Auction['status'] } | undefined)?.status) ?? null,
        created_at: tournament.created_at,
      },
    ];
  },

  /** Shared slug rules plus the slugs already in use offline. */
  async checkSlug(slug: string): Promise<SlugCheck> {
    if (isSupabaseConfigured()) throw notSupported('Creating tournaments needs the live site.');
    const taken = localStore.list().map(s => s.tournament.slug);
    const problem = slugProblem(slug);
    if (problem) return { slug, available: false, reason: problem, suggestion: suggestSlug(slug, taken) };
    if (taken.includes(slug)) return { slug, available: false, reason: 'taken', suggestion: suggestSlug(slug, taken) };
    return { slug, available: true };
  },

  /**
   * Demo: a new empty tournament in this browser (status `registration`, auction `pending`), owned
   * by the demo admin. At most APP_LIMITS.tournaments_per_account, the seeded one included.
   * Errors carry the Worker's codes (`bad_request`, `slug_taken`, `quota_tournaments`).
   */
  async createTournament(input: CreateTournamentInput): Promise<TournamentBundle> {
    if (isSupabaseConfigured()) throw notSupported('Creating tournaments needs the live site.');
    requireDemoOwner('create a tournament');
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) throw new LocalDemoError(400, 'bad_request', 'Give the tournament a name (1-120 characters).');
    const problem = slugProblem(input.slug);
    if (problem) throw new LocalDemoError(400, 'bad_request', problem === 'reserved' ? 'That link is reserved.' : 'Use 3-40 lowercase letters, digits and single hyphens.');
    if (localStore.bySlug(input.slug)) throw new LocalDemoError(409, 'slug_taken', 'That link is taken.');
    const max = APP_LIMITS.tournaments_per_account;
    if (localStore.list().length >= max) {
      throw new LocalDemoError(403, 'quota_tournaments', `You can own up to ${max} tournaments. Delete one to create another.`);
    }
    const s = newSlice(input, name);
    localStore.slices[s.tournament.id] = s;
    localStore.saveToStorage(s);
    return { tournament: s.tournament, settings: s.settings, viewer: { role: 'owner', team_id: null } };
  },

  /** Demo: removes a created tournament (exact name required). The seeded one cannot be deleted. */
  async deleteTournament(id: string, confirmName: string): Promise<void> {
    if (isSupabaseConfigured()) throw notSupported('Deleting tournaments needs the live site.');
    requireDemoOwner('delete a tournament');
    const s = localStore.slices[id];
    if (!s) throw new TournamentNotFound();
    if (id === DEFAULT_TOURNAMENT_ID) throw new NotSupported('The demo tournament cannot be deleted. Use "Reset demo data" instead.');
    if ((confirmName ?? '').trim() !== s.tournament.name) {
      throw new LocalDemoError(400, 'name_mismatch', 'Type the tournament name exactly to delete it.');
    }
    if (s.auction.status === 'active') throw new LocalDemoError(409, 'auction_live', 'Pause or finish the live auction first.');
    localStore.removeSlice(id);
  },

  /**
   * Demo: a copy of a tournament in this browser, owned by the demo admin (duplicateSlice). Same
   * errors as the Worker (`bad_request`, `slug_taken`, `quota_tournaments`, `forbidden`).
   */
  async duplicateTournament(id: string, input: DuplicateTournamentInput): Promise<TournamentBundle> {
    if (isSupabaseConfigured()) throw notSupported('Duplicating tournaments needs the live site.');
    requireDemoOwner('duplicate a tournament');
    const s = localStore.slices[id];
    if (!s) throw new TournamentNotFound();
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) throw new LocalDemoError(400, 'bad_request', 'Give the copy a name (1-120 characters).');
    const taken = localStore.list().map(x => x.tournament.slug);
    let slug = input.slug;
    if (slug) {
      const problem = slugProblem(slug);
      if (problem) throw new LocalDemoError(400, 'bad_request', problem === 'reserved' ? 'That link is reserved.' : 'Use 3-40 lowercase letters, digits and single hyphens.');
      if (taken.includes(slug)) throw new LocalDemoError(409, 'slug_taken', 'That link is taken.');
    } else {
      slug = suggestSlug(slugFromName(name) || 'tournament', taken);
    }
    const max = APP_LIMITS.tournaments_per_account;
    if (localStore.list().length >= max) {
      throw new LocalDemoError(403, 'quota_tournaments', `You can own up to ${max} tournaments. Delete one to duplicate this one.`);
    }
    const copy = duplicateSlice(s, name, slug, input.reset_pool === true);
    localStore.slices[copy.tournament.id] = copy;
    localStore.saveToStorage(copy);
    return { tournament: copy.tournament, settings: copy.settings, viewer: { role: 'owner', team_id: null } };
  },

  /**
   * Demo: the demo admin as owner; signed in as the demo co-admin, also the co-admin (is_you).
   * Invites need the live site, so the list is always empty.
   */
  async listMembers(tournamentId: string): Promise<MembersList> {
    if (isSupabaseConfigured()) throw notSupported(CO_ADMINS_LIVE_ONLY);
    const role = demoTournamentRole();
    if (!role || !legacyAccount) return { members: [], invites: [] };
    const joined = localStore.slices[tournamentId]?.tournament.created_at ?? new Date().toISOString();
    const me: Member = {
      user_id: legacyAccount.userId,
      display_name: legacyAccount.displayName ?? (role === 'owner' ? 'Demo Admin' : 'Demo Co-admin'),
      email: legacyAccount.email ?? null,
      role,
      created_at: joined,
      is_you: true,
    };
    const members: Member[] = role === 'owner' ? [me] : [{ ...DEMO_OWNER_MEMBER, created_at: joined }, me];
    return { members, invites: [] };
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
    const s = localStore.slice(tournamentId);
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
    return s.teams.map(t => ({
      ...t,
      wallet: s.wallets[t.id],
      members: s.teamMembers.filter(m => m.team_id === t.id),
    }));
  },

  async getTeam(teamId: string): Promise<Team | null> {
    const s = localStore.sliceWith(x => x.teams.some(t => t.id === teamId));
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
    const t = s.teams.find(item => item.id === teamId);
    if (!t) return null;
    return {
      ...t,
      wallet: s.wallets[t.id],
      members: s.teamMembers.filter(m => m.team_id === t.id),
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
    // Demo: the captain players (players.is_captain), as GET /api/captains answers them.
    const s = localStore.slice(_tournamentId);
    return s.players
      .filter(p => p.is_captain)
      .map(
        (p): Profile => ({
          id: p.user_id ?? p.id,
          display_name: p.full_name,
          email: null,
          avatar_url: p.photo_url,
          role: 'captain',
          phone: p.phone ?? null,
          tournament_id: s.tournament.id,
          player_id: p.id,
          team_id: s.teamMembers.find(m => m.player_id === p.id)?.team_id ?? null,
          created_at: p.created_at,
          updated_at: p.updated_at,
        }),
      )
      .sort((a, b) => a.display_name.localeCompare(b.display_name));
  },

  async createTeam(teamData: { tournament_id: string; name: string; primary_color?: string; secondary_color?: string; logo_url?: string; captain_player_id?: string | null; category?: string | null }): Promise<Team> {
    const s = localStore.slice(teamData.tournament_id);
    const slug = teamData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    if (isSupabaseConfigured()) {
      const { captain_player_id: _captain, ...legacyTeam } = teamData;
      const { data, error } = await supabase
        .from('teams')
        .insert({ ...legacyTeam, slug })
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
      id: rowId('team'),
      tournament_id: teamData.tournament_id,
      name: teamData.name,
      slug,
      logo_url: teamData.logo_url || null,
      primary_color: teamData.primary_color || '#10b981',
      secondary_color: teamData.secondary_color || '#064e3b',
      status: 'active',
      ...(teamData.category ? { category: teamData.category } : {}),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    s.teams.push(newTeam);
    s.wallets[newTeam.id] = {
      id: `w-${newTeam.id}`,
      tournament_id: teamData.tournament_id,
      team_id: newTeam.id,
      allocated_tokens: s.settings.token_budget_per_team,
      spent_tokens: 0,
      updated_at: new Date().toISOString(),
    };
    if (teamData.captain_player_id) demoMakeCaptain(s, teamData.captain_player_id, newTeam.id);
    localStore.saveToStorage(s);
    return newTeam;
  },

  async updateTeam(teamId: string, updates: Partial<Team>): Promise<Team> {
    const s = localStore.sliceWith(x => x.teams.some(t => t.id === teamId));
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
    const idx = s.teams.findIndex(t => t.id === teamId);
    if (idx !== -1) {
      // The captain is a player's flag (0021): captain_player_id (null = no captain), or from older
      // callers captain_user_id (the captain player's account). Never stored on the team.
      const { captain_player_id: captainPlayer, captain_user_id: captainUser, wallet: _w, members: _m, captain: _c, ...fields } = updates;
      const wanted =
        captainPlayer !== undefined
          ? captainPlayer
          : captainUser !== undefined
            ? captainUser
              ? (s.players.find(p => p.user_id === captainUser)?.id ?? (() => { throw new LocalDemoError(422, 'bad_reference', 'captain_user_id must be the account of a player of this tournament.'); })())
              : null
            : undefined;
      if (wanted !== undefined && wanted !== s.teams[idx].captain_player_id) {
        if (wanted) demoMakeCaptain(s, wanted, teamId);
        else for (const m of s.teamMembers.filter(x => x.team_id === teamId)) {
          const p = s.players.find(x => x.id === m.player_id);
          if (p?.is_captain) p.is_captain = false;
        }
      }
      s.teams[idx] = { ...s.teams[idx], ...fields, updated_at: new Date().toISOString() };
      localStore.saveToStorage(s);
      return s.teams[idx];
    }
    throw new Error('Team not found');
  },

  async deleteTeam(teamId: string): Promise<void> {
    const s = localStore.sliceWith(x => x.teams.some(t => t.id === teamId));
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('teams').delete().eq('id', teamId);
      if (error) throw error;
      return;
    }
    s.teams = s.teams.filter(t => t.id !== teamId);
    delete s.wallets[teamId];
    s.teamMembers = s.teamMembers.filter(m => m.team_id !== teamId);
    demoSyncCaptains(s);
    localStore.saveToStorage(s);
  },

  // 3. PLAYERS
  async getPlayers(tournamentId: string): Promise<Player[]> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('rating', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Player[];
    }
    return s.players;
  },

  async createPlayer(input: PlayerInput): Promise<Player> {
    const { team_id: teamId, ...rawData } = input;
    const playerData = localPhone(rawData);
    const s = localStore.slice(playerData.tournament_id);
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
      id: rowId('p'),
      ...playerData,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    placeLocally(s, newPlayer, { status: newPlayer.registration_status, member: null, pool: true }, teamId);
    s.players.push(newPlayer);
    if (playerData.registration_status === 'auction_pool') {
      s.auctionPlayers.push({
        id: `ap-${newPlayer.id}`,
        tournament_id: playerData.tournament_id,
        player_id: newPlayer.id,
        order_index: s.auctionPlayers.length + 1,
        status: 'upcoming',
        starting_bid: 50,
        final_price: null,
        winning_team_id: null,
        auctioned_at: null,
        player: newPlayer,
      });
    }
    localStore.saveToStorage(s);
    return newPlayer;
  },

  async updatePlayer(playerId: string, input: PlayerUpdate): Promise<Player> {
    const { team_id: teamId, ...rawUpdates } = input;
    const updates = localPhone(rawUpdates);
    const s = localStore.sliceWith(x => x.players.some(p => p.id === playerId));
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
    const idx = s.players.findIndex(p => p.id === playerId);
    if (idx !== -1) {
      const prev = s.players[idx];
      const before: LocalPlacement = {
        status: prev.registration_status,
        member: s.teamMembers.find(m => m.player_id === playerId) ?? null,
        pool: s.auctionPlayers.some(ap => ap.player_id === playerId),
      };
      // A team's captain stays on that team's squad (as the Worker answers).
      const captainOf = prev.is_captain && before.member ? s.teams.find(t => t.id === before.member!.team_id) : undefined;
      if (captainOf && before.member?.team_id === captainOf.id) {
        const status = updates.registration_status ?? prev.registration_status;
        const leaves = (teamId !== undefined && teamId !== captainOf.id) || (status !== prev.registration_status && status !== 'pre_registered' && before.member.assignment_type !== 'auction_acquired');
        if (leaves) throw new LocalDemoError(409, 'conflict', `${prev.full_name} is the captain of ${captainOf.name}. Make another player captain first, then move them.`);
      }
      // Only the captain routes set these.
      const { is_captain: _flag, user_id: _account, ...writable } = updates;
      const next = { ...prev, ...writable, updated_at: new Date().toISOString() };
      placeLocally(s, next, before, teamId, 'player_number' in updates);
      s.players[idx] = next;
      localStore.saveToStorage(s);
      return next;
    }
    throw new Error('Player not found');
  },

  async deletePlayer(playerId: string): Promise<void> {
    const s = localStore.sliceWith(x => x.players.some(p => p.id === playerId));
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('players').delete().eq('id', playerId);
      if (error) throw error;
      return;
    }
    s.players = s.players.filter(p => p.id !== playerId);
    s.auctionPlayers = s.auctionPlayers.filter(ap => ap.player_id !== playerId);
    s.teamMembers = s.teamMembers.filter(tm => tm.player_id !== playerId);
    localStore.saveToStorage(s);
  },

  /**
   * Make a player their team's captain (the offline twin of POST /api/players/:id/captain): on that
   * team's squad, or on no team (then they join it, leaving the auction pool); the player's account is
   * reused or made; the team's previous captain is kept but captains nothing.
   */
  async makeCaptain(playerId: string, teamId?: string | null): Promise<MakeCaptainResult> {
    if (isSupabaseConfigured()) throw new Error('Make captain needs the Cloudflare backend or the offline demo.');
    const s = localStore.sliceWith(x => x.players.some(p => p.id === playerId));
    const out = demoMakeCaptain(s, playerId, teamId);
    localStore.saveToStorage(s);
    return out;
  },

  async uploadPlayerPhoto(file: File, tournamentId: string, onProgress?: UploadProgressFn): Promise<string> {
    return uploadLegacyImage('player-photos', 'photo', file, tournamentId, onProgress);
  },

  async uploadTeamLogo(file: File, tournamentId: string, onProgress?: UploadProgressFn): Promise<string> {
    return uploadLegacyImage('team-logos', 'logo', file, tournamentId, onProgress);
  },

  // 4. AUCTION SYSTEM
  async getAuctionSession(tournamentId: string): Promise<Auction | null> {
    const s = localStore.slice(tournamentId);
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
    const auc = s.auction;
    const player = s.players.find(p => p.id === auc.current_player_id);
    const team = s.teams.find(t => t.id === auc.current_bidder_team_id);
    return {
      ...auc,
      current_player: player,
      current_bidder_team: team,
    };
  },

  async getAuctionPlayers(tournamentId: string): Promise<AuctionPlayer[]> {
    const s = localStore.slice(tournamentId);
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
    return s.auctionPlayers.map(ap => ({
      ...ap,
      player: s.players.find(p => p.id === ap.player_id),
      winning_team: s.teams.find(t => t.id === ap.winning_team_id),
    }));
  },

  async getBids(auctionId: string, limit = 20): Promise<Bid[]> {
    const s = localStore.sliceWith(x => x.auction.id === auctionId);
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
    return s.bids.slice(0, limit);
  },

  /**
   * Auction Wrapped stats (contract: src/features/auction/wrapped/contract.ts; engine:
   * src/lib/auction/wrapped.ts). Demo: computed from the local store; Supabase: from its tables.
   * The Cloudflare backend asks GET /api/tournaments/:id/wrapped.
   */
  async getWrapped(tournamentId: string): Promise<WrappedStats> {
    if (isSupabaseConfigured()) {
      const [t, settings, teams, players, aps, auction] = await Promise.all([
        supabase.from('tournaments').select('*').eq('id', tournamentId).single(),
        supabase.from('tournament_settings').select('token_budget_per_team').eq('tournament_id', tournamentId).maybeSingle(),
        supabase.from('teams').select('*, wallet:team_wallets(*)').eq('tournament_id', tournamentId),
        supabase.from('players').select('id, full_name, photo_url, position').eq('tournament_id', tournamentId),
        supabase.from('auction_players').select('*').eq('tournament_id', tournamentId).order('order_index'),
        supabase.from('auctions').select('id, status').eq('tournament_id', tournamentId).maybeSingle(),
      ]);
      for (const r of [t, settings, teams, players, aps, auction]) if (r.error) throw r.error;
      const bids = auction.data
        ? await supabase.from('bids').select('player_id, team_id, amount, created_at').eq('auction_id', auction.data.id).order('created_at').limit(5000)
        : { data: [], error: null };
      if (bids.error) throw bids.error;
      const stats = buildWrapped({
        tournament: t.data as Tournament,
        settings: settings.data,
        teams: (teams.data ?? []) as Team[],
        players: (players.data ?? []) as Player[],
        auctionPlayers: (aps.data ?? []) as AuctionPlayer[],
        bids: (bids.data ?? []) as Bid[],
      });
      return { ...stats, finished: auction.data?.status === 'completed' };
    }
    const s = localStore.slice(tournamentId);
    const stats = buildWrapped({
      tournament: s.tournament,
      settings: s.settings,
      teams: s.teams.map(t => ({ ...t, wallet: s.wallets[t.id] ?? null })),
      players: s.players,
      auctionPlayers: s.auctionPlayers,
      bids: s.bids,
    });
    return { ...stats, finished: s.auction.status === 'completed' || s.auction.phase === 'done' };
  },

  /**
   * Auction replay timeline (src/lib/auction/replay.ts): every lot, bid and result in order, with
   * inferred nomination times. Demo: built from the local store; Supabase: from its tables. The
   * Cloudflare backend asks GET /api/tournaments/:id/replay.
   */
  async getReplay(tournamentId: string): Promise<ReplayTimeline> {
    if (isSupabaseConfigured()) {
      const [t, teams, players, members, aps, auction] = await Promise.all([
        supabase.from('tournaments').select('*').eq('id', tournamentId).single(),
        supabase.from('teams').select('*, wallet:team_wallets(*)').eq('tournament_id', tournamentId),
        supabase.from('players').select('id, full_name, nickname, photo_url, position, player_number').eq('tournament_id', tournamentId),
        supabase.from('team_members').select('team_id, player_id, assignment_type, acquisition_price, assigned_at').eq('tournament_id', tournamentId),
        supabase.from('auction_players').select('*').eq('tournament_id', tournamentId).order('order_index'),
        supabase.from('auctions').select('*').eq('tournament_id', tournamentId).maybeSingle(),
      ]);
      for (const r of [t, teams, players, members, aps, auction]) if (r.error) throw r.error;
      const bids = auction.data
        ? await supabase.from('bids').select('player_id, team_id, amount, created_at').eq('auction_id', auction.data.id).order('created_at').limit(5000)
        : { data: [], error: null };
      if (bids.error) throw bids.error;
      const teamRows = (teams.data ?? []) as (Team & { wallet?: TeamWallet | TeamWallet[] | null })[];
      return buildReplayTimeline({
        tournament: t.data as Tournament,
        auction: auction.data as Auction | null,
        teams: teamRows.map(tm => {
          const w = Array.isArray(tm.wallet) ? tm.wallet[0] : tm.wallet;
          return { ...tm, allocated_tokens: w?.allocated_tokens ?? null, spent_tokens: w?.spent_tokens ?? null };
        }),
        players: (players.data ?? []) as Player[],
        members: (members.data ?? []) as TeamMember[],
        auctionPlayers: (aps.data ?? []) as AuctionPlayer[],
        bids: (bids.data ?? []) as Bid[],
      });
    }
    const s = localStore.slice(tournamentId);
    return buildReplayTimeline({
      tournament: s.tournament,
      auction: s.auction,
      teams: s.teams.map(t => ({ ...t, allocated_tokens: s.wallets[t.id]?.allocated_tokens ?? null, spent_tokens: s.wallets[t.id]?.spent_tokens ?? null })),
      players: s.players,
      members: s.teamMembers,
      auctionPlayers: s.auctionPlayers,
      // The demo keeps bids newest first: the builder sorts by time, ties in input order (oldest first).
      bids: [...s.bids].reverse(),
    });
  },

  // TRANSACTIONAL BIDDING: place_bid
  async placeBid(tournamentId: string, playerId: string, teamId: string, amount: number): Promise<{ success: boolean; message?: string }> {
    const s = localStore.slice(tournamentId);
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
    demoRequirePhase(s);
    const team = s.teams.find(t => t.id === teamId);
    if (!team) throw new Error('Team not found');

    const wallet = s.wallets[teamId];
    if (!wallet) throw new Error('Team wallet not found');

    const availableTokens = wallet.allocated_tokens - wallet.spent_tokens;
    if (availableTokens < amount) {
      throw new Error(`Insufficient tokens. Available: ${availableTokens}, Bid: ${amount}`);
    }

    const currentSquadCount = s.teamMembers.filter(m => m.team_id === teamId).length;
    if (currentSquadCount >= s.settings.max_squad_size) {
      throw new Error(`Squad is full (max ${s.settings.max_squad_size} players)`);
    }

    if (s.auction.current_bidder_team_id === teamId) {
      throw new Error('Your team already holds the highest bid');
    }

    // Update auction state
    s.auction.current_bid = amount;
    s.auction.current_bidder_team_id = teamId;
    s.auction.bid_count += 1;
    s.auction.timer_started_at = new Date().toISOString();
    s.auction.updated_at = new Date().toISOString();

    const newBid: Bid = {
      id: `bid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tournament_id: tournamentId,
      auction_id: s.auction.id,
      player_id: playerId,
      team_id: teamId,
      captain_user_id: team.captain_user_id ?? null,
      amount,
      created_at: new Date().toISOString(),
      team,
    };
    s.bids.unshift(newBid);
    localStore.saveToStorage(s);

    return { success: true };
  },

  // TRANSACTIONAL SALE: sell_player
  async sellPlayer(tournamentId: string, playerId: string): Promise<{ success: boolean; winning_team_name?: string }> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.rpc('sell_player', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
      });
      if (error) throw error;
      return data;
    }

    demoRequirePhase(s);
    const auction = s.auction;
    if (!auction.current_bidder_team_id) {
      throw new Error('No bids have been placed for this player.');
    }

    const teamId = auction.current_bidder_team_id;
    const finalPrice = auction.current_bid;
    const team = s.teams.find(t => t.id === teamId);
    const player = s.players.find(p => p.id === playerId);

    // 1. Deduct tokens
    s.wallets[teamId].spent_tokens += finalPrice;
    s.wallets[teamId].updated_at = new Date().toISOString();

    // 2. Add squad member
    s.teamMembers.push({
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
    const ap = s.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'sold';
      ap.final_price = finalPrice;
      ap.winning_team_id = teamId;
      ap.auctioned_at = new Date().toISOString();
    }

    // 4. Clear ring
    s.auction.current_player_id = null;
    s.auction.current_bid = 0;
    s.auction.current_bidder_team_id = null;
    s.auction.bid_count = 0;
    s.auction.timer_started_at = null;
    s.auction.updated_at = new Date().toISOString();

    localStore.saveToStorage(s);
    return { success: true, winning_team_name: team?.name };
  },

  // TRANSACTIONAL UNSOLD
  async markPlayerUnsold(tournamentId: string, playerId: string): Promise<void> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('mark_player_unsold', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
      });
      if (error) throw error;
      return;
    }
    demoRequirePhase(s);
    const ap = s.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'unsold';
      ap.auctioned_at = new Date().toISOString();
    }
    s.auction.current_player_id = null;
    s.auction.current_bid = 0;
    s.auction.current_bidder_team_id = null;
    s.auction.bid_count = 0;
    s.auction.timer_started_at = null;
    s.auction.updated_at = new Date().toISOString();
    localStore.saveToStorage(s);
  },

  // NOMINATE PLAYER INTO RING
  async nominatePlayer(tournamentId: string, playerId: string, startingBid?: number): Promise<void> {
    const s = localStore.slice(tournamentId);
    const startBid = startingBid || s.settings.min_starting_bid || 50;
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('nominate_player', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
        p_starting_bid: startBid,
      });
      if (error) throw error;
      return;
    }

    demoRequirePhase(s);
    const ap = s.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'in_ring';
      ap.starting_bid = startBid;
    }

    s.auction.status = 'active';
    s.auction.current_player_id = playerId;
    s.auction.current_bid = startBid;
    s.auction.current_bidder_team_id = null;
    s.auction.bid_count = 0;
    s.auction.timer_seconds = s.auction.timer_seconds || TIMER_SECONDS_DEFAULT; // the tournament's bid clock
    s.auction.timer_started_at = new Date().toISOString();
    s.auction.updated_at = new Date().toISOString();

    localStore.saveToStorage(s);
  },

  /**
   * Draw the next player uniformly at random from the upcoming pool (`fairPick`: Web Crypto +
   * rejection sampling, no modulo bias) and nominate them at their own starting price unless one
   * is given. Returns the drawn player id, or null when the pool is empty.
   */
  async nominateRandomPlayer(tournamentId: string, startingBid?: number): Promise<string | null> {
    const s = localStore.slice(tournamentId);
    const pool = isSupabaseConfigured()
      ? (await this.getAuctionPlayers(tournamentId)).filter(ap => ap.status === 'upcoming')
      : s.auctionPlayers.filter(ap => ap.status === 'upcoming');
    const drawn = fairPick(pool);
    if (!drawn) return null;
    await this.nominatePlayer(tournamentId, drawn.player_id, startingBid ?? (drawn.starting_bid || undefined));
    return drawn.player_id;
  },

  async updateAuctionStatus(tournamentId: string, status: 'pending' | 'active' | 'paused' | 'completed'): Promise<void> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('auctions')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('tournament_id', tournamentId);
      if (error) throw error;
      return;
    }
    const now = new Date().toISOString();
    // Resuming restarts the clock (same as the Worker).
    if (status === 'active' && s.auction.status === 'paused' && s.auction.current_player_id) s.auction.timer_started_at = now;
    s.auction.status = status;
    s.auction.updated_at = now;
    localStore.saveToStorage(s);
  },

  /**
   * Auto sell / auto draw. On the Worker the AuctionRoom acts on them; the offline demo only
   * stores the switches (its autopilot plays the auction instead).
   */
  async setAuctionAutomation(tournamentId: string, flags: { auto_sell?: boolean; auto_draw?: boolean }): Promise<{ auto_sell: boolean; auto_draw: boolean }> {
    if (isSupabaseConfigured()) throw new Error('Auction automation needs the Cloudflare backend.');
    const s = localStore.slice(tournamentId);
    s.auction = { ...s.auction, ...flags, updated_at: new Date().toISOString() };
    localStore.saveToStorage(s);
    return { auto_sell: !!s.auction.auto_sell, auto_draw: !!s.auction.auto_draw };
  },

  /** Unsold players go back into the pool for another round. Returns how many. */
  async requeueUnsoldPlayers(tournamentId: string): Promise<number> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s);
    let n = 0;
    s.auctionPlayers = s.auctionPlayers.map(ap => {
      if (ap.status !== 'unsold' && ap.status !== 'passed') return ap;
      n++;
      return { ...ap, status: 'upcoming', auctioned_at: null };
    });
    if (!n) throw new Error('There are no unsold players.');
    localStore.saveToStorage(s);
    return n;
  },

  // ROUNDS (docs/design/ROUNDS_AND_REVEAL.md): the offline demo store mirrors the AuctionRoom's rules.
  /** Start the randomiser round: teams with open slots take turns opening packs, fewest members first. */
  async startRandomiserRound(tournamentId: string): Promise<RandomiserRoundState> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('start the randomiser round');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s);
    if (s.auction.current_player_id) throw new LocalDemoError(409, 'ring_busy', 'A player is in the ring. Sell or mark unsold first.');
    const unsold = demoUnsold(s);
    if (!unsold.length) throw new LocalDemoError(409, 'nothing_unsold', 'There are no unsold players.');
    const counts = demoSquadCounts(s);
    const max = s.settings.max_squad_size || 10;
    const order = roundOrder(s.teams.map(t => ({ id: t.id, members: counts[t.id] ?? 0 })), max);
    if (!order.length) throw new LocalDemoError(409, 'no_open_spots', 'Every team is full (max_squad_size).');
    const now = new Date().toISOString();
    const state = startRound(order, counts, max, unsold.length, now);
    demoSetPhase(s, 'randomiser', state, now);
    localStore.saveToStorage(s);
    return state;
  },

  /** The current-turn team opens a pack: one unsold player, chosen fairly, joins it free. */
  async openPack(tournamentId: string, teamId: string): Promise<RandomiserPick> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s, 'randomiser');
    const state = demoRoundState(s);
    if (!state) throw new LocalDemoError(409, 'wrong_phase', 'The randomiser round is not running.');
    const team = s.teams.find(t => t.id === teamId);
    if (!team) throw new LocalDemoError(404, 'team_not_found', 'Team does not belong to this tournament.');
    if (state.done) throw new LocalDemoError(409, 'round_done', 'The randomiser round is over.');
    const current = state.order[state.turn];
    const asCaptain = legacyAccount?.role === 'captain';
    // The demo captain is one fixed account acting for whichever team the page shows (?team=), so
    // only the turn is checked here; the Worker also checks that their player captains that team.
    if (asCaptain && current !== teamId) {
      throw new LocalDemoError(403, 'not_your_turn', 'It is not your turn to open a pack.');
    }
    if (current !== teamId) throw new LocalDemoError(409, 'not_your_turn', "It is another team's turn to open a pack.");
    const counts = demoSquadCounts(s);
    const max = s.settings.max_squad_size || 10;
    if ((counts[teamId] ?? 0) >= max) throw new LocalDemoError(409, 'squad_full', `Squad is full (max ${max} players). Skip this turn.`);
    const unsold = demoUnsold(s);
    const playerId = fairPick(unsold);
    if (!playerId) throw new LocalDemoError(409, 'pool_empty', 'There are no unsold players left.');
    const now = new Date().toISOString();
    const { state: next, pick } = applyPick(state, { player_id: playerId, team_id: teamId, at: now, by: asCaptain ? 'captain' : 'admin' }, counts, max, unsold.length);
    demoAssignFree(s, tournamentId, playerId, teamId, now, `tm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    demoSetPhase(s, 'randomiser', next, now);
    localStore.saveToStorage(s);
    return pick;
  },

  /** The turn moves on without a pick (a captain who is not there). */
  async skipRandomiserTurn(tournamentId: string): Promise<RandomiserRoundState> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('skip a turn');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s, 'randomiser');
    const state = demoRoundState(s);
    if (!state) throw new LocalDemoError(409, 'wrong_phase', 'The randomiser round is not running.');
    if (state.done) throw new LocalDemoError(409, 'round_done', 'The randomiser round is over.');
    const next = advanceRound(state, demoSquadCounts(s), s.settings.max_squad_size || 10, demoUnsold(s).length);
    demoSetPhase(s, 'randomiser', next, new Date().toISOString());
    localStore.saveToStorage(s);
    return next;
  },

  /** Back to the live auction from the randomiser round, the squad reveal or done; the picks stay as data. */
  async endRandomiserRound(tournamentId: string): Promise<void> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('end the randomiser round');
    const s = localStore.slice(tournamentId);
    if (demoPhase(s) === 'auction') demoRequirePhase(s, 'randomiser');
    demoSetPhase(s, 'auction', null, new Date().toISOString());
    localStore.saveToStorage(s);
  },

  /** Take a player out of the auction (upcoming / unsold / passed only). The player stays registered. */
  async removeAuctionPlayer(tournamentId: string, playerId: string): Promise<void> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('remove players from the auction');
    const s = localStore.slice(tournamentId);
    const row = s.auctionPlayers.find(ap => ap.player_id === playerId);
    if (!row) throw new LocalDemoError(404, 'player_not_in_catalogue', 'Player is not in the auction pool.');
    if (!(REMOVABLE_STATUSES as readonly string[]).includes(row.status)) {
      const why = row.status === 'in_ring' ? 'is in the ring' : 'has been sold';
      throw new LocalDemoError(409, 'player_locked', `This player ${why} and cannot be removed.`);
    }
    const state = demoRoundState(s);
    const lastUnsold = (UNSOLD_STATUSES as readonly string[]).includes(row.status) && demoUnsold(s).length <= 1;
    s.auctionPlayers = s.auctionPlayers.filter(ap => ap.player_id !== playerId);
    if (state && !state.done && lastUnsold) demoSetPhase(s, 'randomiser', { ...state, done: true }, new Date().toISOString());
    localStore.saveToStorage(s);
  },

  /** Reverse a sale: the player leaves the team, the price is refunded, the player is unsold again. */
  async undoSale(tournamentId: string, playerId: string): Promise<{ refunded: number; team_id: string }> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('undo a sale');
    const s = localStore.slice(tournamentId);
    const phase = demoPhase(s);
    if (phase !== 'auction' && phase !== 'done') {
      throw new LocalDemoError(409, 'wrong_phase', 'End the randomiser round or the squad reveal first.');
    }
    const ap = s.auctionPlayers.find(row => row.player_id === playerId);
    if (!ap) throw new LocalDemoError(404, 'player_not_in_catalogue', 'Player is not in the auction pool.');
    if (ap.status !== 'sold' || !ap.winning_team_id) throw new LocalDemoError(409, 'not_sold', 'This player has not been sold.');
    const teamId = ap.winning_team_id;
    const price = Math.max(0, ap.final_price ?? 0);
    const now = new Date().toISOString();
    s.teamMembers = s.teamMembers.filter(m => !(m.player_id === playerId && m.team_id === teamId && m.assignment_type === 'auction_acquired'));
    if (price > 0 && s.wallets[teamId]) {
      s.wallets[teamId].spent_tokens = Math.max(0, s.wallets[teamId].spent_tokens - price);
      s.wallets[teamId].updated_at = now;
    }
    ap.status = 'unsold';
    ap.final_price = null;
    ap.winning_team_id = null;
    ap.allocation = null;
    ap.auctioned_at = now;
    localStore.saveToStorage(s);
    return { refunded: price, team_id: teamId };
  },

  /**
   * Put a player on a team directly, without an auction (AuctionRoom assign_player): from the pool
   * (upcoming / unsold / passed) or a registered player in no team and not in the catalogue. The
   * player leaves the auction and becomes pre-registered; `price` (default 0) is charged to the purse.
   */
  async assignPlayer(tournamentId: string, playerId: string, teamId: string, price = 0): Promise<{ player_id: string; team_id: string; price: number }> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('assign players to teams');
    if (!Number.isInteger(price) || price < 0) throw new LocalDemoError(400, 'bad_request', 'price must be a whole number of tokens, 0 or more');
    const s = localStore.slice(tournamentId);
    const phase = demoPhase(s);
    if (phase !== 'auction' && phase !== 'done') {
      throw new LocalDemoError(409, 'wrong_phase', 'End the randomiser round or the squad reveal first.');
    }
    const idx = s.players.findIndex(p => p.id === playerId);
    if (idx === -1) throw new LocalDemoError(404, 'player_not_found', 'Player does not belong to this tournament.');
    const team = s.teams.find(t => t.id === teamId);
    if (!team) throw new LocalDemoError(404, 'team_not_found', 'Team does not belong to this tournament.');
    const row = s.auctionPlayers.find(ap => ap.player_id === playerId);
    if (row?.status === 'in_ring' || s.auction.current_player_id === playerId) {
      throw new LocalDemoError(409, 'player_locked', 'This player is in the ring. Sell or mark them unsold first.');
    }
    if (row?.status === 'sold') throw new LocalDemoError(409, 'player_locked', 'This player has been sold. Use Undo sale first.');
    if (s.teamMembers.some(m => m.player_id === playerId)) {
      throw new LocalDemoError(409, 'already_on_team', 'This player is already on a team. Change it on the Players page.');
    }
    const max = s.settings.max_squad_size || 10;
    if (s.teamMembers.filter(m => m.team_id === teamId).length >= max) {
      throw new LocalDemoError(409, 'squad_full', `${team.name} is full (max ${max} players).`);
    }
    const left = localPurseLeft(s, teamId);
    if (price > left) throw new LocalDemoError(409, 'insufficient_tokens', `${team.name} has ${left} TKN left; the price is ${price}.`);

    const now = new Date().toISOString();
    const player: Player = { ...s.players[idx], registration_status: 'pre_registered', updated_at: now };
    s.players[idx] = player;
    s.auctionPlayers = s.auctionPlayers.filter(ap => ap.player_id !== playerId);
    s.teamMembers.push({
      id: rowId('tm'),
      tournament_id: tournamentId,
      team_id: teamId,
      player_id: playerId,
      assignment_type: 'pre_registered',
      acquisition_price: price,
      jersey_number: player.player_number,
      assigned_at: now,
      player,
      team,
    });
    if (price > 0) localPurseChange(s, teamId, playerId, price, `Assigned by the admin: ${player.full_name}`);
    localStore.saveToStorage(s);
    return { player_id: playerId, team_id: teamId, price };
  },

  /** Start the squad reveal (default order: fair random). */
  async startSquadReveal(tournamentId: string, order?: string[]): Promise<SquadRevealState> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('start the squad reveal');
    const s = localStore.slice(tournamentId);
    if (s.auction.current_player_id) throw new LocalDemoError(409, 'ring_busy', 'A player is in the ring. Sell or mark unsold first.');
    if (!canStartReveal(demoPhase(s), s.auction.phase_state)) {
      throw new LocalDemoError(409, 'wrong_phase', 'End the randomiser round (or the reveal in progress) first.');
    }
    const ids = s.teams.map(t => t.id);
    if (!ids.length) throw new LocalDemoError(409, 'no_teams', 'This tournament has no teams.');
    if (order) {
      const problem = revealOrderProblem(order, ids);
      if (problem) throw new LocalDemoError(400, 'invalid_order', problem);
    }
    const now = new Date().toISOString();
    const state = startReveal(order ? [...order] : fairShuffle(ids), now);
    demoSetPhase(s, 'squad_reveal', state, now);
    localStore.saveToStorage(s);
    return state;
  },

  /** Show team `index` of the reveal (the same index replays it). */
  async gotoSquadReveal(tournamentId: string, index: number): Promise<SquadRevealState> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('run the squad reveal');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s, 'squad_reveal');
    const state = demoRevealState(s);
    if (!state) throw new LocalDemoError(409, 'wrong_phase', 'The squad reveal is not running.');
    if (!Number.isInteger(index) || index < 0 || index >= state.order.length) {
      throw new LocalDemoError(400, 'invalid_index', `index must be between 0 and ${state.order.length - 1}`);
    }
    const now = new Date().toISOString();
    const next: SquadRevealState = { ...state, index, step_at: now };
    demoSetPhase(s, 'squad_reveal', next, now);
    localStore.saveToStorage(s);
    return next;
  },

  /** End the reveal: phase done (the final squads board). */
  async endSquadReveal(tournamentId: string): Promise<void> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    demoRequireAdmin('end the squad reveal');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s, 'squad_reveal');
    demoSetPhase(s, 'done', null, new Date().toISOString());
    localStore.saveToStorage(s);
  },

  /** Unsold players go, free and at random, to teams with open squad spots (src/lib/auction/randomiser.ts). */
  async randomiseUnsoldPlayers(tournamentId: string): Promise<RandomiseResult> {
    if (isSupabaseConfigured()) throw new Error('Needs the Cloudflare backend.');
    const s = localStore.slice(tournamentId);
    demoRequirePhase(s);
    if (s.auction.current_player_id) throw new Error('A player is in the ring. Sell or mark unsold first.');
    const unsold = s.auctionPlayers.filter(ap => ap.status === 'unsold' || ap.status === 'passed').map(ap => ap.player_id);
    if (!unsold.length) throw new Error('There are no unsold players.');
    const counts = s.teams.map(t => ({ id: t.id, members: s.teamMembers.filter(m => m.team_id === t.id).length }));
    const allocations = allocateRandomly(unsold, counts, s.settings.max_squad_size || 10);
    if (!allocations.length) throw new Error('Every team is full (max_squad_size).');
    const base = Date.now();
    allocations.forEach(({ playerId, teamId }, i) => {
      demoAssignFree(s, tournamentId, playerId, teamId, new Date(base + i).toISOString(), `tm-${base}-${i}`);
    });
    localStore.saveToStorage(s);
    return { allocated: allocations.map(a => ({ player_id: a.playerId, team_id: a.teamId })), left_unsold: unsold.length - allocations.length };
  },

  // 5. FIXTURES & MATCH MANAGEMENT
  async getMatches(tournamentId: string): Promise<Match[]> {
    const s = localStore.slice(tournamentId);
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
    return s.matches.map(m => ({
      ...m,
      home_team: demoSquad(s, m.home_team_id),
      away_team: demoSquad(s, m.away_team_id),
      winner_team: s.teams.find(t => t.id === m.winner_team_id),
      events: s.matchEvents.filter(e => e.match_id === m.id),
    }));
  },

  async createMatch(matchData: Partial<Match>): Promise<Match> {
    const s = localStore.slice(matchData.tournament_id);
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('matches').insert(matchData).select().single();
      if (error) throw error;
      return data as Match;
    }
    const newMatch: Match = {
      id: rowId('match'),
      tournament_id: matchData.tournament_id || s.tournament.id,
      group_id: matchData.group_id || null,
      home_team_id: matchData.home_team_id || null,
      away_team_id: matchData.away_team_id || null,
      stage: matchData.stage || 'group',
      match_number: matchData.match_number || s.matches.length + 1,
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
    s.matches.push(newMatch);
    localStore.saveToStorage(s);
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
    const s = localStore.slice(tournamentId);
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
      teams = s.teams;
    }
    if (teams.length < 2) throw new Error('Need at least 2 teams to generate fixtures');
    if (isSupabaseConfigured()) throw new Error('Fixture generation needs the Cloudflare backend or the offline demo.');
    // Same engine as POST /api/tournaments/:id/fixtures/generate (src/lib/tournament/format/flow.ts).
    if (s.matches.some(m => m.status === 'live' || m.status === 'completed')) {
      throw new LocalDemoError(409, 'matches_played', 'Fixtures already have live or completed matches; regenerating would discard results.');
    }
    const start = new Date(startDateTimeStr);
    if (Number.isNaN(start.getTime())) throw new LocalDemoError(400, 'bad_request', 'start must be a date-time');
    const data = demoFlowData(s);
    const names = data.format.schedule.pitchNames?.length ? [venueName, ...data.format.schedule.pitchNames.slice(1)] : [venueName];
    const fmt = {
      ...data.format,
      type: typeOfLegacyFormat(format),
      schedule: { ...data.format.schedule, start: start.toISOString(), matchMinutes: matchDurationMinutes, breakMinutes, pitchNames: names },
    };
    const now = new Date().toISOString();
    const r = generateInstantly(data, fmt, start, { rng: cryptoRng, now, by: 'admin', newId: newLocalId });
    if (!r.ok) throw new LocalDemoError(r.error.status, r.error.code, r.error.message);
    applyDemoFlowChanges(s, r.changes, now);
    localStore.saveToStorage(s);
    return legacyDataService.getMatches(tournamentId);
  },

  async updateMatchStatus(matchId: string, status: 'scheduled' | 'live' | 'completed' | 'postponed'): Promise<void> {
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('matches')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', matchId);
      if (error) throw error;
      return;
    }
    const m = s.matches.find(item => item.id === matchId);
    if (m) {
      m.status = status;
      if (status === 'live' && !m.started_at) m.started_at = new Date().toISOString();
      m.updated_at = new Date().toISOString();
      localStore.saveToStorage(s);
    }
  },

  async updateMatchScore(matchId: string, homeScore: number, awayScore: number, currentMinute?: number): Promise<void> {
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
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
    const m = s.matches.find(item => item.id === matchId);
    if (m) {
      m.home_score = homeScore;
      m.away_score = awayScore;
      if (currentMinute !== undefined) m.current_minute = currentMinute;
      m.updated_at = new Date().toISOString();
      localStore.saveToStorage(s);
    }
  },

  async addMatchEvent(matchId: string, event: Omit<MatchEvent, 'id' | 'created_at'>): Promise<MatchEvent> {
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('match_events').insert(event).select().single();
      if (error) throw error;
      return data as MatchEvent;
    }
    const newEvent: MatchEvent = {
      id: rowId('me'),
      ...event,
      created_at: new Date().toISOString(),
      player: s.players.find(p => p.id === event.player_id),
      team: s.teams.find(t => t.id === event.team_id),
    };
    s.matchEvents.push(newEvent);

    // If goal, auto-increment match score
    const m = s.matches.find(item => item.id === matchId);
    if (m && (event.event_type === 'goal' || event.event_type === 'penalty_goal')) {
      if (m.home_team_id === event.team_id) {
        m.home_score += 1;
      } else if (m.away_team_id === event.team_id) {
        m.away_score += 1;
      }
    }
    localStore.saveToStorage(s);
    return newEvent;
  },

  // TRANSACTIONAL MATCH FINALIZATION & KNOCKOUT PROGRESSION
  async finalizeMatch(matchId: string, homeScore: number, awayScore: number, winnerTeamId?: string): Promise<void> {
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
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

    demoFinalize(s, matchId, homeScore, awayScore, {}, winnerTeamId ?? null);
    localStore.saveToStorage(s);
  },

  // 5b. TOURNAMENT FLOW (docs/design/TOURNAMENT_FORMAT.md): live draws, stage, standings
  /** Stage + draw, format, groups, engine standings, compact matches (TournamentLive minus loading). */
  async getTournamentLive(tournamentId: string): Promise<TournamentLiveData> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) {
      const matches = await legacyDataService.getMatches(tournamentId);
      return buildLiveData({ tournamentId, flow: null, format: demoFormat(s), groups: [], groupTeams: [], matches });
    }
    return buildLiveData({
      tournamentId: s.tournament.id,
      flow: s.flow,
      format: demoFormat(s),
      groups: s.groups,
      groupTeams: s.groupTeams.map(g => ({ group_id: g.group_id, team_id: g.team_id, position: g.position ?? null })),
      matches: demoFlowMatches(s),
      cards: demoCards(s),
    });
  },

  /** A draw command (draw_start {kind} / draw_next / draw_auto / draw_undo / draw_end / draw_reset). */
  async drawCommand(tournamentId: string, op: DrawOp, body: { kind?: 'group' | 'knockout' } = {}): Promise<Record<string, unknown>> {
    if (isSupabaseConfigured()) throw new Error('The live draws need the Cloudflare backend.');
    const s = localStore.slice(tournamentId);
    demoRequireAdmin('run the draws');
    const now = new Date().toISOString();
    const r = drawOp(demoFlowData(s), op, body, { rng: cryptoRng, now, by: 'admin', newId: newLocalId });
    if (!r.ok) throw new LocalDemoError(r.error.status, r.error.code, r.error.message);
    applyDemoFlowChanges(s, r.changes, now);
    // Seeded demo: the new fixtures come with default lineups (the live board shows both pitches).
    if (s.tournament.id === DEFAULT_TOURNAMENT_ID) addDefaultLineups(s, now);
    localStore.saveToStorage(s);
    return r.data;
  },

  /** The Road to the Final: replay it on every screen (play) or skip to the champions board (skip). */
  async celebrateCommand(tournamentId: string, action: CelebrateAction): Promise<Record<string, unknown>> {
    if (isSupabaseConfigured()) throw new Error('The celebration needs the Cloudflare backend.');
    const s = localStore.slice(tournamentId);
    demoRequireAdmin('replay the celebration');
    const now = new Date().toISOString();
    const r = celebrateOp(demoFlowData(s), action, { now });
    if (!r.ok) throw new LocalDemoError(r.error.status, r.error.code, r.error.message);
    applyDemoFlowChanges(s, r.changes, now);
    localStore.saveToStorage(s);
    return r.data;
  },

  /** Merge a format patch into tournament_settings.extra_settings.format (null = default), validated. */
  async saveTournamentFormat(tournamentId: string, format: StoredFormat | null): Promise<TournamentSettings> {
    return legacyDataService.updateTournamentSettings(tournamentId, { extra_settings: { [FORMAT_SETTINGS_KEY]: format } });
  },

  /** Finalise with penalties for a level knockout match (penalties_required / penalties_level). */
  async finalizeMatchResult(matchId: string, result: { home_score: number; away_score: number; home_pens?: number | null; away_pens?: number | null }): Promise<void> {
    if (isSupabaseConfigured()) {
      await legacyDataService.finalizeMatch(matchId, result.home_score, result.away_score);
      return;
    }
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
    demoRequireAdmin('enter results');
    demoFinalize(s, matchId, result.home_score, result.away_score, { home: result.home_pens ?? null, away: result.away_pens ?? null });
    localStore.saveToStorage(s);
  },

  /** Edit a kick-off time and / or pitch. */
  async updateMatchSchedule(matchId: string, changes: { scheduled_at?: string | null; venue?: string | null }): Promise<Match> {
    const s = localStore.sliceWith(x => x.matches.some(m => m.id === matchId));
    const update: Partial<Match> = {};
    if (changes.scheduled_at !== undefined) {
      if (changes.scheduled_at !== null && Number.isNaN(Date.parse(changes.scheduled_at))) throw new LocalDemoError(400, 'bad_request', 'scheduled_at must be a date-time or null');
      update.scheduled_at = changes.scheduled_at === null ? null : new Date(changes.scheduled_at).toISOString();
    }
    if (changes.venue !== undefined) update.venue = (changes.venue ?? '').trim() as string;
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('matches').update({ ...update, updated_at: new Date().toISOString() }).eq('id', matchId).select().single();
      if (error) throw error;
      return data as Match;
    }
    const m = s.matches.find(x => x.id === matchId);
    if (!m) throw new LocalDemoError(404, 'not_found', 'Match not found');
    Object.assign(m, update, { updated_at: new Date().toISOString() });
    localStore.saveToStorage(s);
    return (await legacyDataService.getMatches(s.tournament.id)).find(x => x.id === matchId)!;
  },

  // 6. STANDINGS CALCULATION (CONFIGURABLE RULES: PTS, GD, GS)
  async getStandings(tournamentId: string): Promise<StandingsRow[]> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournament_standings_view')
        .select('*')
        .eq('tournament_id', tournamentId);
      if (error) throw error;
      return (data ?? []) as StandingsRow[];
    }

    // Dynamic calculation from completed group matches
    const completedMatches = s.matches.filter(
      m => m.tournament_id === tournamentId && m.status === 'completed' && m.stage === 'group'
    );

    const standingsMap = new Map<string, StandingsRow>();

    // Initialize map with all teams
    s.teams.forEach(team => {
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

    const ptsWin = s.settings.points_win ?? 3;
    const ptsDraw = s.settings.points_draw ?? 1;
    const ptsLoss = s.settings.points_loss ?? 0;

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
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) throw new Error('CSV import is available on the Cloudflare backend and in the offline demo.');
    const check = checkTeams(headers, records, { existing: s.teams, maxTeams: s.settings.max_teams });
    if (check.errors.length) throw new ImportRejected(`${check.errors.length} problem(s) in the file; nothing was imported.`, check.errors, check.warnings);
    // A captain is a player (0021), as the Worker does: the same-name player on no team, else a new
    // one, joins the new squad as its captain. A same-name player on another team is refused.
    const key = (n: string) => n.trim().toLowerCase();
    const taken = new Set<string>();
    const teamOf = (playerId: string) => s.teamMembers.find(m => m.player_id === playerId)?.team_id ?? null;
    const captainOf = new Map<number, Player | null>();
    const errors: RowIssue[] = [];
    for (const row of check.rows) {
      if (!row.captain_name) continue;
      const same = s.players.filter(p => key(p.full_name) === key(row.captain_name!) && !taken.has(p.id));
      const free = same.find(p => !teamOf(p.id)) ?? null;
      if (!free && same.length) {
        const other = s.teams.find(t => t.id === teamOf(same[0].id));
        errors.push({ line: row.line, field: 'captain_name', message: `${same[0].full_name} already plays for ${other?.name ?? 'another team'}; a captain captains their own team` });
      } else if (free && (free.registration_status === 'withdrawn' || s.auction.current_player_id === free.id)) {
        errors.push({ line: row.line, field: 'captain_name', message: `${free.full_name} is ${free.registration_status === 'withdrawn' ? 'withdrawn' : 'in the auction ring'}` });
      }
      if (free) taken.add(free.id);
      captainOf.set(row.line, free);
    }
    if (errors.length) throw new ImportRejected(`${errors.length} problem(s) in the file; nothing was imported.`, errors, check.warnings);
    const now = new Date().toISOString();
    const warnings = [...check.warnings];
    const invites: TeamImportResult['invites'] = [];
    const created = check.rows.map((row, i) => {
      const team: Team = {
        id: `team-${Date.now()}-${i}`,
        tournament_id: tournamentId,
        name: row.name,
        slug: row.slug,
        logo_url: null,
        primary_color: row.primary_color,
        secondary_color: row.secondary_color,
        status: 'active',
        created_at: now,
        updated_at: now,
      };
      if (row.captain_name) {
        let player = captainOf.get(row.line) ?? null;
        if (!player) {
          player = {
            id: `p-${Date.now()}-c${i}`,
            tournament_id: tournamentId,
            full_name: row.captain_name.trim(),
            nickname: null,
            photo_url: null,
            position: 'ALL_ROUNDER',
            player_number: null,
            rating: 75,
            stats: { pace: 70, shooting: 70, passing: 70, defense: 70, physical: 70 },
            notes: null,
            registration_status: 'pre_registered',
            created_at: now,
            updated_at: now,
          };
          s.players.push(player);
        } else if (player.registration_status === 'auction_pool') {
          const id = player.id;
          s.auctionPlayers = s.auctionPlayers.filter(ap => ap.player_id !== id || ap.status === 'sold');
          player.registration_status = 'pre_registered';
        }
        player.user_id ??= `demo-account-${player.id}`;
        s.teamMembers.push({ id: `tm-${player.id}`, tournament_id: tournamentId, team_id: team.id, player_id: player.id, assignment_type: 'captain', acquisition_price: 0, jersey_number: player.player_number, assigned_at: now });
        player.is_captain = true;
        player.updated_at = now;
        // Sign-in links need the live server: the demo has none to show.
        warnings.push({ line: row.line, field: 'captain_name', message: `${player.full_name} is the captain; sign-in links need the live server (none in the demo).` });
      }
      s.wallets[team.id] = {
        id: `w-${team.id}`,
        tournament_id: tournamentId,
        team_id: team.id,
        allocated_tokens: s.settings.token_budget_per_team,
        spent_tokens: 0,
        updated_at: now,
      };
      return team;
    });
    s.teams.push(...created);
    localStore.saveToStorage(s);
    const captains = check.rows.filter(r => r.captain_name).length;
    return { created: created.length, captains, teams: created.map(t => ({ id: t.id, name: t.name, slug: t.slug })), invites, warnings };
  },

  async importPlayers(tournamentId: string, headers: string[], records: CsvRecord[]): Promise<PlayerImportResult> {
    const s = localStore.slice(tournamentId);
    if (isSupabaseConfigured()) throw new Error('CSV import is available on the Cloudflare backend and in the offline demo.');
    // A row named like a captain player is merged into that player (0021, as the Worker does):
    // never a second player of the same name.
    const key = (n: string) => n.trim().toLowerCase();
    const captains = new Map(s.players.filter(p => p.is_captain).map(p => [key(p.full_name), p]));
    const mergeLines = new Map<number, Player>();
    for (const r of records) {
      const cap = captains.get(key(r.values.full_name ?? ''));
      if (cap && ![...mergeLines.values()].includes(cap)) mergeLines.set(r.line, cap);
    }
    const teamsCtx = s.teams.map(t => ({ id: t.id, name: t.name, slug: t.slug, members: s.teamMembers.filter(m => m.team_id === t.id).length }));
    const check = checkPlayers(headers, records.filter(r => !mergeLines.has(r.line)), {
      teams: teamsCtx,
      existingNames: s.players.filter(p => !p.is_captain).map(p => p.full_name),
      maxSquadSize: s.settings.max_squad_size,
    });
    const merged = mergeLines.size
      ? checkPlayers(headers, records.filter(r => mergeLines.has(r.line)), { teams: teamsCtx.map(t => ({ ...t, members: 0 })), existingNames: [] })
      : { rows: [], errors: [], warnings: [] };
    const errors = [...check.errors, ...merged.errors].sort((a, b) => a.line - b.line);
    if (errors.length) throw new ImportRejected(`${errors.length} problem(s) in the file; nothing was imported.`, errors, [...check.warnings, ...merged.warnings]);
    check.warnings.push(...merged.warnings);
    const now = new Date().toISOString();
    for (const r of merged.rows) {
      const cap = mergeLines.get(r.line)!;
      const capTeam = s.teamMembers.find(m => m.player_id === cap.id)?.team_id;
      if (r.team_id && r.team_id !== capTeam) {
        check.warnings.push({ line: r.line, field: 'team', message: `${r.full_name} is the captain of ${s.teams.find(t => t.id === capTeam)?.name ?? 'their team'}; the team in the file is ignored` });
      }
      const ratingCell = (records.find(x => x.line === r.line)?.values.rating ?? '').trim();
      Object.assign(cap, {
        nickname: r.nickname ?? cap.nickname,
        photo_url: r.photo_url ?? cap.photo_url,
        position: r.position,
        player_number: r.player_number ?? cap.player_number,
        rating: ratingCell ? r.rating : cap.rating,
        notes: r.notes ?? cap.notes,
        phone: r.phone ?? cap.phone ?? null,
        updated_at: now,
      });
    }
    let order = s.auctionPlayers.reduce((m, ap) => Math.max(m, ap.order_index), 0);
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
        phone: row.phone,
        created_at: now,
        updated_at: now,
      };
      s.players.push(player);
      if (row.registration_status === 'auction_pool') {
        pool++;
        s.auctionPlayers.push({
          id: `ap-${player.id}`,
          tournament_id: tournamentId,
          player_id: player.id,
          order_index: ++order,
          status: 'upcoming',
          starting_bid: row.starting_bid ?? s.settings.min_starting_bid,
          final_price: null,
          winning_team_id: null,
          auctioned_at: null,
          player,
        });
      } else if (row.team_id) {
        s.teamMembers.push({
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
    localStore.saveToStorage(s);
    return { created: check.rows.length, merged: merged.rows.length, auction_pool: pool, pre_registered: check.rows.length - pool, warnings: check.warnings };
  },

  /**
   * Reset the offline demo store: the seed is restored and created tournaments are removed.
   * `seededOnly` (the autopilot's reseed when the pool runs out) restores the seeded tournament
   * and keeps the created ones.
   */
  resetDemoData(options?: { seededOnly?: boolean }) {
    if (options?.seededOnly) localStore.resetSeeded();
    else localStore.resetToDefault();
  },
};

export type DataService = typeof legacyDataService;

/**
 * The app's data layer. VITE_BACKEND=cloudflare routes every call to the Worker API;
 * otherwise the Supabase/demo implementation above is used, exactly as before.
 */
export const dataService: DataService =
  BACKEND === 'cloudflare' ? createCloudflareDataService(options => (options?.seededOnly ? localStore.resetSeeded() : localStore.resetToDefault())) : legacyDataService;
