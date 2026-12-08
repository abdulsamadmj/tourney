/**
 * Randomiser round, squad reveal and removing players on the offline demo store (VITE_BACKEND=demo):
 * the same rules as the AuctionRoom (docs/design/ROUNDS_AND_REVEAL.md).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import { randomiserState, squadRevealState } from '../features/auction/rounds/contract';
import type { Player } from '../types/database.types';

const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };
const CAPTAIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000077', role: 'captain' };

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

async function errorOf(p: Promise<unknown>): Promise<Error & { code?: string; status?: number }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { code?: string; status?: number };
  }
  throw new Error('expected a rejection');
}

/**
 * A tournament with teams A and B, and `n` unsold players. The demo captain (CAPTAIN) acts for
 * whichever team the page shows, so A needs no captain player here (demo openPack checks the turn).
 */
async function setup(n: number, maxSquad = 10) {
  const settings = { min_squad_size: Math.min(5, maxSquad), max_squad_size: maxSquad };
  const t = (await dataService.createTournament({ name: `Rounds ${n}`, slug: `rounds-${n}-${maxSquad}`, settings })).tournament;
  const a = await dataService.createTeam({ tournament_id: t.id, name: 'A' });
  const b = await dataService.createTeam({ tournament_id: t.id, name: 'B' });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = await dataService.createPlayer(player(t.id, `P${i}`));
    await dataService.nominatePlayer(t.id, p.id, 50);
    await dataService.markPlayerUnsold(t.id, p.id);
    ids.push(p.id);
  }
  return { T: t.id, a, b, ids };
}

const auction = async (T: string) => (await dataService.getAuctionSession(T))!;
const members = async (T: string) => Object.fromEntries((await dataService.getTeams(T)).map(t => [t.name, t.members?.length ?? 0]));

beforeEach(() => {
  resetActiveSlugForTests();
  setLegacySessionAccount(ADMIN);
  dataService.resetDemoData();
});

afterEach(() => {
  resetActiveSlugForTests();
  setLegacySessionAccount(null);
});

describe('demo store: randomiser round', () => {
  it('teams take turns opening packs until the pool is empty; the auction is closed meanwhile', async () => {
    const { T, a, b, ids } = await setup(3);
    const state = await dataService.startRandomiserRound(T);
    expect(state).toMatchObject({ kind: 'randomiser', turn: 0, round: 1, done: false, picks: [] });
    expect([...state.order].sort()).toEqual([a.id, b.id].sort());
    expect((await auction(T)).phase).toBe('randomiser');

    // Auction commands are refused outside the live auction.
    expect((await errorOf(dataService.nominatePlayer(T, ids[0]))).code).toBe('wrong_phase');
    expect((await errorOf(dataService.requeueUnsoldPlayers(T))).code).toBe('wrong_phase');
    expect((await errorOf(dataService.randomiseUnsoldPlayers(T))).code).toBe('wrong_phase');
    expect((await errorOf(dataService.startRandomiserRound(T))).code).toBe('wrong_phase');

    const first = state.order[0];
    const other = state.order[1];
    expect((await errorOf(dataService.openPack(T, other))).code).toBe('not_your_turn');
    const pick = await dataService.openPack(T, first);
    expect(pick).toMatchObject({ seq: 1, team_id: first, by: 'admin' });
    expect(ids).toContain(pick.player_id);
    const s1 = randomiserState(await auction(T))!;
    expect(s1).toMatchObject({ turn: 1, round: 1, done: false });
    expect(s1.picks).toHaveLength(1);
    const row = (await dataService.getAuctionPlayers(T)).find(ap => ap.player_id === pick.player_id)!;
    expect(row).toMatchObject({ status: 'sold', final_price: 0, winning_team_id: first, allocation: 'random' });

    // Skip B, then A again (lap 2), then B: the pool is empty, the round is done.
    expect(await dataService.skipRandomiserTurn(T)).toMatchObject({ turn: 0, round: 2 });
    await dataService.openPack(T, first);
    const last = await dataService.openPack(T, other);
    expect(last.seq).toBe(3);
    expect(randomiserState(await auction(T))?.done).toBe(true);
    expect((await errorOf(dataService.openPack(T, first))).code).toBe('round_done');
    expect(Object.values(await members(T)).sort()).toEqual([1, 2]);

    await dataService.endRandomiserRound(T);
    expect(await auction(T)).toMatchObject({ phase: 'auction', phase_state: null });
  });

  // The demo captain is one account acting for the team the page shows, so only the turn is
  // checked offline (the Worker also checks the team's captain: rounds.api.ts).
  it('a captain opens a pack only on that team’s turn; admin-only steps are refused', async () => {
    const { T, a, b } = await setup(4);
    const state = await dataService.startRandomiserRound(T);
    setLegacySessionAccount(CAPTAIN);
    expect((await errorOf(dataService.skipRandomiserTurn(T))).code).toBe('admin_only');
    if (state.order[0] === b.id) {
      expect((await errorOf(dataService.openPack(T, a.id))).code).toBe('not_your_turn');
      setLegacySessionAccount(ADMIN);
      await dataService.openPack(T, b.id);
      setLegacySessionAccount(CAPTAIN);
    }
    const pick = await dataService.openPack(T, a.id);
    expect(pick).toMatchObject({ team_id: a.id, by: 'captain' });
    expect((await errorOf(dataService.openPack(T, a.id))).code).toBe('not_your_turn');
  });

  it('is done when every team is full', async () => {
    const { T } = await setup(3, 5);
    // A and B already hold 4 each (pre-registered).
    for (const team of await dataService.getTeams(T)) {
      for (let i = 0; i < 4; i++) await dataService.createPlayer({ ...player(T, `${team.name}${i}`), registration_status: 'pre_registered', team_id: team.id });
    }
    let s = await dataService.startRandomiserRound(T);
    await dataService.openPack(T, s.order[s.turn]);
    s = randomiserState(await auction(T))!;
    expect(s.done).toBe(false);
    await dataService.openPack(T, s.order[s.turn]);
    s = randomiserState(await auction(T))!;
    expect(s.done).toBe(true);
    expect((await dataService.getAuctionPlayers(T)).filter(ap => ap.status === 'unsold')).toHaveLength(1);
  });
});

describe('demo store: remove player and squad reveal', () => {
  it('removes upcoming / unsold players only', async () => {
    const { T, ids } = await setup(2);
    const fresh = await dataService.createPlayer(player(T, 'Fresh'));
    await dataService.removeAuctionPlayer(T, fresh.id);
    await dataService.removeAuctionPlayer(T, ids[0]);
    expect((await dataService.getAuctionPlayers(T)).map(ap => ap.player_id)).toEqual([ids[1]]);
    expect((await dataService.getPlayers(T)).some(p => p.id === fresh.id)).toBe(true);
    await dataService.nominatePlayer(T, ids[1], 50);
    expect((await errorOf(dataService.removeAuctionPlayer(T, ids[1]))).code).toBe('player_locked');
    expect((await errorOf(dataService.removeAuctionPlayer(T, fresh.id))).code).toBe('player_not_in_catalogue');
  });

  it('runs the reveal: start (order), goto, replay, end', async () => {
    const { T, a, b } = await setup(0);
    expect((await errorOf(dataService.gotoSquadReveal(T, 0))).code).toBe('wrong_phase');
    expect((await errorOf(dataService.startSquadReveal(T, [a.id, a.id]))).code).toBe('invalid_order');
    const s = await dataService.startSquadReveal(T, [b.id, a.id]);
    expect(s).toMatchObject({ kind: 'squad_reveal', order: [b.id, a.id], index: 0 });
    expect((await errorOf(dataService.startSquadReveal(T))).code).toBe('wrong_phase');
    const next = await dataService.gotoSquadReveal(T, 1);
    expect(next.index).toBe(1);
    expect((await errorOf(dataService.gotoSquadReveal(T, 2))).code).toBe('invalid_index');
    await new Promise(r => setTimeout(r, 5));
    const replay = await dataService.gotoSquadReveal(T, 1);
    expect(replay.step_at > next.step_at).toBe(true);
    expect(squadRevealState(await auction(T))?.index).toBe(1);
    await dataService.endSquadReveal(T);
    expect(await auction(T)).toMatchObject({ phase: 'done', phase_state: null });
    // A new reveal may start from done; the default order covers every team.
    expect([...(await dataService.startSquadReveal(T)).order].sort()).toEqual([a.id, b.id].sort());
  });
});

describe('demo store: undo sale', () => {
  it('refunds the team, takes the player off the squad and makes them unsold; refused mid-round', async () => {
    const { T, a, ids } = await setup(2);
    // ids[0] is sold to A for 60, then undone.
    await dataService.requeueUnsoldPlayers(T);
    await dataService.nominatePlayer(T, ids[0], 60);
    await dataService.placeBid(T, ids[0], a.id, 60);
    await dataService.sellPlayer(T, ids[0]);
    const wallet = async () => (await dataService.getTeams(T)).find(t => t.id === a.id)!;
    expect((await wallet()).members?.some(m => m.player_id === ids[0])).toBe(true);
    expect((await errorOf(dataService.undoSale(T, ids[1]))).code).toBe('not_sold');

    expect(await dataService.undoSale(T, ids[0])).toEqual({ refunded: 60, team_id: a.id });
    const after = await wallet();
    expect(after.members?.some(m => m.player_id === ids[0])).toBe(false);
    expect(after.wallet?.spent_tokens ?? 0).toBe(0);
    expect((await dataService.getAuctionPlayers(T)).find(ap => ap.player_id === ids[0])).toMatchObject({ status: 'unsold', winning_team_id: null, final_price: null });

    await dataService.markPlayerUnsold(T, ids[1]);
    await dataService.startRandomiserRound(T);
    expect((await errorOf(dataService.undoSale(T, ids[0]))).code).toBe('wrong_phase');
    const s = randomiserState(await auction(T))!;
    const pick = await dataService.openPack(T, s.order[s.turn]);
    expect((await errorOf(dataService.undoSale(T, pick.player_id))).code).toBe('wrong_phase');
    await dataService.endRandomiserRound(T);
    expect((await dataService.undoSale(T, pick.player_id)).refunded).toBe(0);
  });
});
