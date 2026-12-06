/**
 * Offline demo store with one slice per tournament (docs/design/MULTI_TENANT.md section 5, WP3).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dataService,
  localDemoMemberships,
  LocalTournamentStore,
  LOCAL_SEED_VERSION,
  LOCAL_STORE_KEY,
  seededDemoTournament,
  setLegacySessionAccount,
  type LegacyAccount,
} from '../lib/supabase/dataService';
import { simulateBid } from '../lib/demo/auctionSimulator';
import { DEFAULT_TOURNAMENT_ID, INITIAL_MATCHES, INITIAL_PLAYERS, INITIAL_TEAMS, INITIAL_TOURNAMENT } from '../lib/demo/seed';
import { resetActiveSlugForTests, setActiveSlug } from '../lib/tournament/active';
import { isNotFoundError, NotSupported, TournamentNotFound } from '../lib/tournament/errors';
import type { Player } from '../types/database.types';
import type { CreateTournamentInput } from '../types/tenancy';

const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };
const COADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000098', role: 'admin', displayName: 'Demo Co-admin', tournamentRole: 'admin' };
const CAPTAIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000001', role: 'captain' };
const SEED_SLUG = INITIAL_TOURNAMENT.slug;

const input = (name: string, slug: string, extra: Partial<CreateTournamentInput> = {}): CreateTournamentInput => ({ name, slug, ...extra });

const player = (tournamentId: string, name: string): Omit<Player, 'id' | 'created_at' | 'updated_at'> => ({
  tournament_id: tournamentId,
  full_name: name,
  nickname: null,
  photo_url: null,
  position: 'MID',
  player_number: 7,
  rating: 70,
  stats: { pace: 70, shooting: 70, passing: 70, defense: 70, physical: 70 },
  notes: null,
  registration_status: 'auction_pool',
});

/** Minimal window with a Map-backed localStorage, for the persistence tests. */
function stubBrowser(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
  vi.stubGlobal('window', { localStorage, dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} });
  return data;
}

async function errorOf(p: Promise<unknown>): Promise<Error & { code?: string; status?: number }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { code?: string; status?: number };
  }
  throw new Error('expected a rejection');
}

beforeEach(() => {
  resetActiveSlugForTests();
  setLegacySessionAccount(ADMIN);
  dataService.resetDemoData();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetActiveSlugForTests();
  setLegacySessionAccount(null);
});

describe('demo store: one slice per tournament', () => {
  it('creates an empty tournament owned by the demo admin, with the wizard settings', async () => {
    const b = await dataService.createTournament(
      input('Alpha Cup', 'alpha-cup', { timer_seconds: 45, is_public: false, settings: { token_budget_per_team: 500, max_teams: 99 } }),
    );
    expect(b.viewer).toEqual({ role: 'owner', team_id: null });
    expect(b.tournament).toMatchObject({ name: 'Alpha Cup', slug: 'alpha-cup', status: 'registration', is_public: false });
    expect(b.settings.tournament_id).toBe(b.tournament.id);
    expect(b.settings.token_budget_per_team).toBe(500);
    expect(b.settings.max_teams).toBe(32); // capped
    const auction = await dataService.getAuctionSession(b.tournament.id);
    expect(auction).toMatchObject({ status: 'pending', timer_seconds: 45, current_player_id: null, tournament_id: b.tournament.id });
    expect(await dataService.getTeams(b.tournament.id)).toEqual([]);
    expect(await dataService.getPlayers(b.tournament.id)).toEqual([]);
    expect(await dataService.getMatches(b.tournament.id)).toEqual([]);
  });

  it('data written in one tournament never appears in another', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup', { settings: { token_budget_per_team: 500 } }))).tournament;
    const b = (await dataService.createTournament(input('Bravo Cup', 'bravo-cup'))).tournament;

    const ta = await dataService.createTeam({ tournament_id: a.id, name: 'Alpha Lions' });
    const tb1 = await dataService.createTeam({ tournament_id: b.id, name: 'Bravo Bears' });
    const tb2 = await dataService.createTeam({ tournament_id: b.id, name: 'Bravo Bulls' });
    const pa = await dataService.createPlayer(player(a.id, 'Alice Alpha'));
    await dataService.createPlayer(player(b.id, 'Bob Bravo'));

    const teamsA = await dataService.getTeams(a.id);
    expect(teamsA.map(t => t.name)).toEqual(['Alpha Lions']);
    expect(teamsA[0].wallet?.allocated_tokens).toBe(500);
    expect((await dataService.getTeams(b.id)).map(t => t.name)).toEqual(['Bravo Bears', 'Bravo Bulls']);
    expect(await dataService.getTeams(DEFAULT_TOURNAMENT_ID)).toHaveLength(INITIAL_TEAMS.length);
    expect((await dataService.getPlayers(a.id)).map(p => p.full_name)).toEqual(['Alice Alpha']);
    expect((await dataService.getPlayers(b.id)).map(p => p.full_name)).toEqual(['Bob Bravo']);
    expect(await dataService.getPlayers(DEFAULT_TOURNAMENT_ID)).toHaveLength(INITIAL_PLAYERS.length);

    // Auction: nominate and bid in A; B and the seeded auction are untouched.
    const seededBefore = await dataService.getAuctionSession(DEFAULT_TOURNAMENT_ID);
    await dataService.nominatePlayer(a.id, pa.id, 50);
    await dataService.placeBid(a.id, pa.id, ta.id, 60);
    const aucA = await dataService.getAuctionSession(a.id);
    expect(aucA).toMatchObject({ status: 'active', current_player_id: pa.id, current_bid: 60, current_bidder_team_id: ta.id });
    expect(await dataService.getBids(aucA!.id)).toHaveLength(1);
    expect(await dataService.getBids(seededBefore!.id)).toHaveLength(0);
    expect((await dataService.getAuctionSession(b.id))?.status).toBe('pending');
    const seededAfter = await dataService.getAuctionSession(DEFAULT_TOURNAMENT_ID);
    expect(seededAfter?.current_player_id).toBe(seededBefore?.current_player_id);
    expect(seededAfter?.bid_count).toBe(0);
    await dataService.sellPlayer(a.id, pa.id);
    expect((await dataService.getTeams(a.id))[0].wallet?.spent_tokens).toBe(60);

    // Fixtures in B only.
    await dataService.generateSequentialFixtures(b.id, 'round_robin', '2027-01-01T09:00:00');
    expect(await dataService.getMatches(b.id)).toHaveLength(1);
    expect(await dataService.getMatches(a.id)).toHaveLength(0);
    expect(await dataService.getMatches(DEFAULT_TOURNAMENT_ID)).toHaveLength(INITIAL_MATCHES.length);
    const [m] = await dataService.getMatches(b.id);
    await dataService.finalizeMatch(m.id, 2, 1);
    const standingsB = await dataService.getStandings(b.id);
    expect(standingsB.map(r => r.team_name).sort()).toEqual(['Bravo Bears', 'Bravo Bulls']);
    expect(standingsB[0]).toMatchObject({ team_id: m.home_team_id, points: 3 });

    // Row-id methods find the right slice whatever the active one is.
    setActiveSlug('alpha-cup');
    await dataService.updateTeam(tb2.id, { name: 'Bravo Bisons' });
    expect((await dataService.getTeams(b.id)).map(t => t.name)).toContain('Bravo Bisons');
    expect((await dataService.getTeams(a.id)).map(t => t.name)).toEqual(['Alpha Lions']);
    expect((await dataService.getTeam(tb2.id))?.tournament_id).toBe(b.id);
  });

  it('getTournament() follows the active slug; an unknown slug is not found', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    expect((await dataService.getTournament()).tournament.id).toBe(DEFAULT_TOURNAMENT_ID);
    setActiveSlug('alpha-cup');
    expect((await dataService.getTournament()).tournament.id).toBe(a.id);
    expect((await dataService.getTournament(SEED_SLUG)).tournament.id).toBe(DEFAULT_TOURNAMENT_ID);
    const err = await errorOf(dataService.getTournament('no-such-cup'));
    expect(err).toBeInstanceOf(TournamentNotFound);
    expect(isNotFoundError(err)).toBe(true);
    setActiveSlug('no-such-cup');
    expect(isNotFoundError(await errorOf(dataService.getTournament()))).toBe(true);
  });

  it('viewer roles: demo admin owns all, demo captain only in the seeded one, private tournaments hidden from others', async () => {
    const pub = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    await dataService.createTournament(input('Bravo Cup', 'bravo-cup', { is_public: false }));
    expect((await dataService.getTournament('bravo-cup')).viewer.role).toBe('owner');

    setLegacySessionAccount(CAPTAIN);
    expect((await dataService.getTournament(SEED_SLUG)).viewer.role).toBe('captain');
    expect((await dataService.getTournament(pub.slug)).viewer).toEqual({ role: null, team_id: null });
    expect(isNotFoundError(await errorOf(dataService.getTournament('bravo-cup')))).toBe(true);

    setLegacySessionAccount(null);
    expect((await dataService.getTournament(SEED_SLUG)).viewer.role).toBeNull();
    expect(isNotFoundError(await errorOf(dataService.getTournament('bravo-cup')))).toBe(true);
  });

  it('listMyTournaments: every slice for the demo admin (newest first), nothing for others', async () => {
    await dataService.createTournament(input('Alpha Cup', 'alpha-cup'));
    const mine = await dataService.listMyTournaments();
    expect(mine.map(t => t.slug).sort()).toEqual(['alpha-cup', SEED_SLUG].sort());
    expect(mine.every(t => t.role === 'owner')).toBe(true);
    const seeded = mine.find(t => t.slug === SEED_SLUG)!;
    expect(seeded).toMatchObject({ team_count: INITIAL_TEAMS.length, player_count: INITIAL_PLAYERS.length, auction_status: 'active' });
    expect(localDemoMemberships().map(m => m.slug).sort()).toEqual(['alpha-cup', SEED_SLUG].sort());

    setLegacySessionAccount(CAPTAIN);
    expect(await dataService.listMyTournaments()).toEqual([]);
    setLegacySessionAccount(null);
    expect(await dataService.listMyTournaments()).toEqual([]);
  });

  it('checkSlug: shared rules plus every slice slug', async () => {
    await dataService.createTournament(input('Alpha Cup', 'alpha-cup'));
    expect(await dataService.checkSlug('charlie-cup')).toEqual({ slug: 'charlie-cup', available: true });
    expect(await dataService.checkSlug('alpha-cup')).toMatchObject({ available: false, reason: 'taken', suggestion: 'alpha-cup-2' });
    expect(await dataService.checkSlug(SEED_SLUG)).toMatchObject({ available: false, reason: 'taken' });
    expect(await dataService.checkSlug('admin')).toMatchObject({ available: false, reason: 'reserved' });
    expect(await dataService.checkSlug('A!')).toMatchObject({ available: false, reason: 'invalid' });
  });

  it('create validates name and slug', async () => {
    expect((await errorOf(dataService.createTournament(input('  ', 'alpha-cup')))).code).toBe('bad_request');
    expect((await errorOf(dataService.createTournament(input('Admin', 'admin')))).code).toBe('bad_request');
    expect((await errorOf(dataService.createTournament(input('Seed again', SEED_SLUG)))).code).toBe('slug_taken');
  });

  it('caps an account at 3 tournaments, the seeded one included', async () => {
    await dataService.createTournament(input('Alpha Cup', 'alpha-cup'));
    await dataService.createTournament(input('Bravo Cup', 'bravo-cup'));
    const err = await errorOf(dataService.createTournament(input('Charlie Cup', 'charlie-cup')));
    expect(err).toMatchObject({ status: 403, code: 'quota_tournaments' });
    expect(await dataService.listMyTournaments()).toHaveLength(3);
  });

  it('delete: the seeded tournament cannot be deleted; others need the exact name', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    expect(await errorOf(dataService.deleteTournament(DEFAULT_TOURNAMENT_ID, INITIAL_TOURNAMENT.name))).toBeInstanceOf(NotSupported);
    expect((await errorOf(dataService.deleteTournament(a.id, 'alpha cup'))).code).toBe('name_mismatch');
    expect(await errorOf(dataService.deleteTournament('missing', 'x'))).toBeInstanceOf(TournamentNotFound);
    await dataService.deleteTournament(a.id, 'Alpha Cup');
    expect(isNotFoundError(await errorOf(dataService.getTournament('alpha-cup')))).toBe(true);
    expect((await dataService.listMyTournaments()).map(t => t.slug)).toEqual([SEED_SLUG]);
    // The freed slot can be used again.
    await dataService.createTournament(input('Alpha Cup', 'alpha-cup'));
  });

  it('duplicate: a copy of the seeded tournament with new ids; reset_pool keeps the base squads only', async () => {
    const seeded = DEFAULT_TOURNAMENT_ID;
    const exact = (await dataService.duplicateTournament(seeded, { name: 'Copy Cup', reset_pool: false })).tournament;
    expect(exact).toMatchObject({ name: 'Copy Cup', slug: 'copy-cup' });
    expect(exact.id).not.toBe(seeded);
    const [origTeams, copyTeams] = [await dataService.getTeams(seeded), await dataService.getTeams(exact.id)];
    expect(copyTeams.map(t => t.name).sort()).toEqual(origTeams.map(t => t.name).sort());
    expect(copyTeams.some(t => origTeams.some(o => o.id === t.id))).toBe(false);
    expect((await dataService.getPlayers(exact.id)).length).toBe((await dataService.getPlayers(seeded)).length);
    expect(await dataService.getAuctionSession(exact.id)).toMatchObject({ status: 'pending', current_player_id: null, phase: 'auction' });

    await dataService.deleteTournament(exact.id, 'Copy Cup');
    const reset = (await dataService.duplicateTournament(seeded, { name: 'Reset Cup', reset_pool: true })).tournament;
    const pool = await dataService.getAuctionPlayers(reset.id);
    expect(pool.every(a => a.status === 'upcoming' && a.winning_team_id === null)).toBe(true);
    for (const t of await dataService.getTeams(reset.id)) {
      expect((t.members ?? []).every(m => m.assignment_type !== 'auction_acquired')).toBe(true);
    }
    // The cap counts copies; a taken link is refused.
    expect((await errorOf(dataService.duplicateTournament(seeded, { name: 'Again', slug: 'reset-cup', reset_pool: false }))).code).toBe('slug_taken');
    await dataService.createTournament(input('Bravo Cup', 'bravo-cup'));
    expect((await errorOf(dataService.duplicateTournament(seeded, { name: 'Over', reset_pool: false }))).code).toBe('quota_tournaments');
  });

  it('delete is refused while the tournament auction is live', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    await dataService.updateAuctionStatus(a.id, 'active');
    expect((await errorOf(dataService.deleteTournament(a.id, 'Alpha Cup'))).code).toBe('auction_live');
  });

  it('settings and link changes stay in their own slice; the seeded link is fixed', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    await dataService.createTournament(input('Bravo Cup', 'bravo-cup'));
    await dataService.updateTournamentSettings(a.id, { bid_increment: 25, timer_seconds: 60 });
    expect((await dataService.getTournament('alpha-cup')).settings.bid_increment).toBe(25);
    expect((await dataService.getAuctionSession(a.id))?.timer_seconds).toBe(60);
    expect((await dataService.getTournament(SEED_SLUG)).settings.bid_increment).toBe(10);
    expect((await dataService.getAuctionSession(DEFAULT_TOURNAMENT_ID))?.timer_seconds).toBe(20);

    expect((await errorOf(dataService.updateTournament(a.id, { slug: 'bravo-cup' }))).code).toBe('slug_taken');
    expect(await errorOf(dataService.updateTournament(DEFAULT_TOURNAMENT_ID, { slug: 'renamed-cup' }))).toBeInstanceOf(NotSupported);
    await dataService.updateTournament(a.id, { slug: 'alpha-league', name: 'Alpha League' });
    expect((await dataService.getTournament('alpha-league')).tournament.name).toBe('Alpha League');
  });

  it('non-organisers cannot create or delete', async () => {
    setLegacySessionAccount(null);
    expect((await errorOf(dataService.createTournament(input('Alpha Cup', 'alpha-cup')))).code).toBe('forbidden');
    setLegacySessionAccount(CAPTAIN);
    expect((await errorOf(dataService.createTournament(input('Alpha Cup', 'alpha-cup')))).code).toBe('forbidden');
  });

  it('demo co-admin (?as=coadmin): admin, not owner, everywhere', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    setLegacySessionAccount(COADMIN);
    expect((await dataService.getTournament(SEED_SLUG)).viewer).toEqual({ role: 'admin', team_id: null });
    expect((await dataService.getTournament('alpha-cup')).viewer.role).toBe('admin');
    expect((await dataService.listMyTournaments()).every(t => t.role === 'admin')).toBe(true);

    const { members, invites } = await dataService.listMembers(a.id);
    expect(invites).toEqual([]);
    expect(members.map(m => [m.role, m.is_you])).toEqual([['owner', false], ['admin', true]]);

    // Runs the tournament, but owner-only actions are refused.
    await dataService.updateTournament(a.id, { name: 'Alpha Open' });
    await dataService.updateTournamentSettings(a.id, { bid_increment: 20 });
    expect((await errorOf(dataService.updateTournament(a.id, { slug: 'alpha-open' }))).code).toBe('forbidden');
    expect((await errorOf(dataService.updateTournament(a.id, { is_public: false }))).code).toBe('forbidden');
    expect((await errorOf(dataService.deleteTournament(a.id, 'Alpha Open'))).code).toBe('forbidden');
    expect((await errorOf(dataService.createTournament(input('Bravo Cup', 'bravo-cup')))).code).toBe('forbidden');
    expect(await errorOf(dataService.createMemberInvite(a.id))).toBeInstanceOf(NotSupported);

    setLegacySessionAccount(ADMIN);
    expect((await dataService.listMembers(a.id)).members.map(m => [m.role, m.is_you])).toEqual([['owner', true]]);
  });

  it('reset removes created tournaments; the seeded-only reseed keeps them', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    await dataService.createTeam({ tournament_id: a.id, name: 'Alpha Lions' });
    await dataService.placeBid(DEFAULT_TOURNAMENT_ID, INITIAL_PLAYERS[0].id, INITIAL_TEAMS[0].id, 60);

    dataService.resetDemoData({ seededOnly: true });
    expect((await dataService.getAuctionSession(DEFAULT_TOURNAMENT_ID))?.bid_count).toBe(0);
    expect(await dataService.getTeams(a.id)).toHaveLength(1);

    dataService.resetDemoData();
    expect((await dataService.listMyTournaments()).map(t => t.slug)).toEqual([SEED_SLUG]);
    expect(isNotFoundError(await errorOf(dataService.getTournament('alpha-cup')))).toBe(true);
  });

  it('the simulator drives the seeded tournament whichever tournament the tab shows', async () => {
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    setActiveSlug('alpha-cup');
    expect(seededDemoTournament().tournament.id).toBe(DEFAULT_TOURNAMENT_ID);
    const r = await simulateBid();
    expect(r.ok).toBe(true);
    expect((await dataService.getAuctionSession(DEFAULT_TOURNAMENT_ID))?.bid_count).toBe(1);
    expect((await dataService.getAuctionSession(a.id))?.bid_count).toBe(0);
  });
});

describe('demo store persistence', () => {
  it('a created slice survives save / load; activeness is not persisted', async () => {
    const data = stubBrowser();
    const a = (await dataService.createTournament(input('Alpha Cup', 'alpha-cup'))).tournament;
    await dataService.createTeam({ tournament_id: a.id, name: 'Alpha Lions' });
    const saved = JSON.parse(data.get(LOCAL_STORE_KEY)!);
    expect(saved.seedVersion).toBe(LOCAL_SEED_VERSION);
    expect(Object.keys(saved).sort()).toEqual(['seedVersion', 'slices']);
    expect(Object.keys(saved.slices).sort()).toEqual([DEFAULT_TOURNAMENT_ID, a.id].sort());

    const fresh = new LocalTournamentStore();
    expect(fresh.bySlug('alpha-cup')?.teams.map(t => t.name)).toEqual(['Alpha Lions']);
    expect(fresh.seeded.teams).toHaveLength(INITIAL_TEAMS.length);
    expect(fresh.active.tournament.id).toBe(DEFAULT_TOURNAMENT_ID);
  });

  it('an old single-tournament snapshot (version 3) is replaced by the seed', () => {
    const v3 = {
      seedVersion: 3,
      tournament: { ...INITIAL_TOURNAMENT, name: 'Edited long ago' },
      teams: [],
      players: [],
    };
    const data = stubBrowser({ [LOCAL_STORE_KEY]: JSON.stringify(v3) });
    const store = new LocalTournamentStore();
    expect(Object.keys(store.slices)).toEqual([DEFAULT_TOURNAMENT_ID]);
    expect(store.seeded.tournament.name).toBe(INITIAL_TOURNAMENT.name);
    expect(store.seeded.teams).toHaveLength(INITIAL_TEAMS.length);
    const saved = JSON.parse(data.get(LOCAL_STORE_KEY)!);
    expect(saved.seedVersion).toBe(LOCAL_SEED_VERSION);
    expect(saved.tournament).toBeUndefined();
  });

  it("another tab's snapshot of another version is ignored, not reset (no ping-pong with an old tab)", () => {
    const data = stubBrowser();
    const store = new LocalTournamentStore();
    store.slices[DEFAULT_TOURNAMENT_ID].tournament.name = 'Kept';
    const v3 = JSON.stringify({ seedVersion: 3, tournament: INITIAL_TOURNAMENT });
    data.set(LOCAL_STORE_KEY, v3);
    store.loadFromStorage(true);
    expect(store.seeded.tournament.name).toBe('Kept');
    expect(data.get(LOCAL_STORE_KEY)).toBe(v3);
  });

  it('a damaged slice is dropped and a missing seeded slice is restored', () => {
    stubBrowser({
      [LOCAL_STORE_KEY]: JSON.stringify({ seedVersion: LOCAL_SEED_VERSION, slices: { junk: { tournament: null }, other: 42 } }),
    });
    const store = new LocalTournamentStore();
    expect(Object.keys(store.slices)).toEqual([DEFAULT_TOURNAMENT_ID]);
  });
});

describe('demo store: several tabs', () => {
  it("a write in one tab never drops a tournament another tab created or deleted a moment ago", () => {
    stubBrowser();
    const tabA = new LocalTournamentStore();
    const tabB = new LocalTournamentStore(); // the autopilot tab, not yet told about A's create
    tabA.slices['alpha-id'] = { ...tabA.seeded, tournament: { ...tabA.seeded.tournament, id: 'alpha-id', slug: 'alpha-cup' } };
    tabA.saveToStorage(tabA.slices['alpha-id']);
    // B writes a bid to the seeded tournament from its stale memory.
    tabB.seeded.auction.bid_count += 1;
    tabB.saveToStorage(tabB.seeded);
    expect(Object.keys(tabB.slices).sort()).toEqual(['alpha-id', DEFAULT_TOURNAMENT_ID].sort());
    tabA.loadFromStorage(true);
    expect(tabA.bySlug('alpha-cup')).not.toBeNull();
    expect(tabA.seeded.auction.bid_count).toBe(1);

    // A deletes it; B (stale, still holding it) writes again: it stays deleted.
    tabA.removeSlice('alpha-id');
    tabB.seeded.auction.bid_count += 1;
    tabB.saveToStorage(tabB.seeded);
    expect(Object.keys(tabB.slices)).toEqual([DEFAULT_TOURNAMENT_ID]);
  });
});
