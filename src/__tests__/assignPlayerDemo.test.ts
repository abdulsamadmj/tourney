/**
 * Assign to team on the offline demo store (VITE_BACKEND=demo): the same rules as the AuctionRoom's
 * assign_player command, and the Players page's No team refunding a charged placement.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import type { Player } from '../types/database.types';

const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };
const CAPTAIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000077', role: 'captain' };

const player = (tournamentId: string, name: string, status: Player['registration_status'] = 'auction_pool'): Omit<Player, 'id' | 'created_at' | 'updated_at'> => ({
  tournament_id: tournamentId,
  full_name: name,
  nickname: null,
  photo_url: null,
  position: 'MID',
  player_number: 9,
  rating: 70,
  stats: {},
  notes: null,
  registration_status: status,
});

async function errorOf(p: Promise<unknown>): Promise<Error & { code?: string; status?: number }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { code?: string; status?: number };
  }
  throw new Error('expected a rejection');
}

async function setup(maxSquad = 10) {
  const t = (await dataService.createTournament({ name: `Assign ${maxSquad}`, slug: `assign-${maxSquad}`, settings: { min_squad_size: Math.min(5, maxSquad), max_squad_size: maxSquad } })).tournament;
  const a = await dataService.createTeam({ tournament_id: t.id, name: 'A' });
  const b = await dataService.createTeam({ tournament_id: t.id, name: 'B' });
  return { T: t.id, a, b };
}

const team = async (T: string, id: string) => (await dataService.getTeams(T)).find(t => t.id === id)!;
const inPool = async (T: string, id: string) => (await dataService.getAuctionPlayers(T)).find(ap => ap.player_id === id);

beforeEach(() => {
  resetActiveSlugForTests();
  setLegacySessionAccount(ADMIN);
  dataService.resetDemoData();
});

afterEach(() => {
  resetActiveSlugForTests();
  setLegacySessionAccount(null);
});

describe('demo store: assign to team', () => {
  it('assigns pool and unsold players (free or charged), and No team on the Players page refunds', async () => {
    const { T, a, b } = await setup();
    const p = await dataService.createPlayer(player(T, 'Pool'));
    expect(await dataService.assignPlayer(T, p.id, a.id)).toEqual({ player_id: p.id, team_id: a.id, price: 0 });
    expect(await inPool(T, p.id)).toBeUndefined();
    expect((await team(T, a.id)).members?.find(m => m.player_id === p.id)).toMatchObject({ assignment_type: 'pre_registered', acquisition_price: 0 });
    expect((await dataService.getPlayers(T)).find(x => x.id === p.id)?.registration_status).toBe('pre_registered');
    expect((await errorOf(dataService.assignPlayer(T, p.id, b.id))).code).toBe('already_on_team');

    // Unsold, with a price.
    const u = await dataService.createPlayer(player(T, 'Unsold'));
    await dataService.nominatePlayer(T, u.id, 50);
    await dataService.markPlayerUnsold(T, u.id);
    const spent = (await team(T, b.id)).wallet?.spent_tokens ?? 0;
    expect((await dataService.assignPlayer(T, u.id, b.id, 80)).price).toBe(80);
    expect((await team(T, b.id)).wallet?.spent_tokens).toBe(spent + 80);
    expect((await team(T, b.id)).members?.find(m => m.player_id === u.id)?.acquisition_price).toBe(80);

    // Players page: No team gives the 80 back.
    await dataService.updatePlayer(u.id, { team_id: null });
    expect((await team(T, b.id)).members?.some(m => m.player_id === u.id)).toBe(false);
    expect((await team(T, b.id)).wallet?.spent_tokens).toBe(spent);

    // A registered player with no team (not in the catalogue) can be assigned.
    const r = await dataService.createPlayer(player(T, 'Registered', 'pre_registered'));
    expect((await dataService.assignPlayer(T, r.id, a.id)).team_id).toBe(a.id);
  });

  it('refuses the ring, sold players, full squads, an empty purse, bad prices, captains and the randomiser round', async () => {
    const { T, a, b } = await setup(5);
    const ring = await dataService.createPlayer(player(T, 'Ring'));
    await dataService.nominatePlayer(T, ring.id, 50);
    expect((await errorOf(dataService.assignPlayer(T, ring.id, a.id))).code).toBe('player_locked');
    await dataService.placeBid(T, ring.id, a.id, 50);
    await dataService.sellPlayer(T, ring.id);
    const sold = await errorOf(dataService.assignPlayer(T, ring.id, b.id));
    expect(sold.code).toBe('player_locked');
    expect(sold.message).toContain('Undo sale');

    for (let i = 0; i < 4; i++) await dataService.createPlayer({ ...player(T, `Full ${i}`, 'pre_registered'), team_id: a.id });
    const p = await dataService.createPlayer(player(T, 'Free'));
    expect((await errorOf(dataService.assignPlayer(T, p.id, a.id))).code).toBe('squad_full');
    const w = (await team(T, b.id)).wallet!;
    expect((await errorOf(dataService.assignPlayer(T, p.id, b.id, w.allocated_tokens - w.spent_tokens + 1))).code).toBe('insufficient_tokens');
    expect((await errorOf(dataService.assignPlayer(T, p.id, b.id, -1))).code).toBe('bad_request');

    setLegacySessionAccount(CAPTAIN);
    expect((await errorOf(dataService.assignPlayer(T, p.id, b.id))).code).toBe('admin_only');
    setLegacySessionAccount(ADMIN);

    await dataService.nominatePlayer(T, p.id, 50);
    await dataService.markPlayerUnsold(T, p.id);
    await dataService.startRandomiserRound(T);
    expect((await errorOf(dataService.assignPlayer(T, p.id, b.id))).code).toBe('wrong_phase');
    await dataService.endRandomiserRound(T);
    expect((await dataService.assignPlayer(T, p.id, b.id)).team_id).toBe(b.id);
    expect(await inPool(T, p.id)).toBeUndefined();
  });
});
