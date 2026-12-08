/**
 * "A captain is a player" (migration 0020) on the offline demo store: make captain / change captain,
 * one captain per team, the captain list from the players, and the guard on moving a captain off
 * their team. The same rules as POST /api/players/:id/captain (worker/routes/captains.ts).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import { DEFAULT_TOURNAMENT_ID, INITIAL_TEAMS } from '../lib/demo/seed';
import type { Player } from '../types/database.types';

const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };

const input = (tournamentId: string, name: string, status: Player['registration_status'], teamId?: string) => ({
  tournament_id: tournamentId,
  full_name: name,
  nickname: null,
  photo_url: null,
  position: 'MID' as const,
  player_number: null,
  rating: 70,
  stats: {},
  notes: null,
  registration_status: status,
  ...(teamId ? { team_id: teamId } : {}),
});

async function errorOf(p: Promise<unknown>): Promise<Error & { status?: number }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { status?: number };
  }
  throw new Error('expected a rejection');
}

beforeEach(() => {
  resetActiveSlugForTests();
  setLegacySessionAccount(ADMIN);
  dataService.resetDemoData();
});

describe('demo store: captain is a player', () => {
  it('the seeded demo captain signs in for a player of their team, flagged', async () => {
    const players = await dataService.getPlayers(DEFAULT_TOURNAMENT_ID);
    const team = INITIAL_TEAMS.find(t => t.captain_user_id)!;
    const flagged = players.filter(p => p.is_captain);
    expect(flagged).toHaveLength(1);
    expect(flagged[0].user_id).toBe(team.captain_user_id);
    const captains = await dataService.getCaptains(DEFAULT_TOURNAMENT_ID);
    expect(captains.find(c => c.id === team.captain_user_id)).toMatchObject({ display_name: flagged[0].full_name, player_id: flagged[0].id });
  });

  it('make captain, change captain (old account kept), make the first captain again (same account)', async () => {
    const t = (await dataService.createTournament({ name: 'Demo Captains', slug: 'demo-captains' })).tournament;
    const team = await dataService.createTeam({ tournament_id: t.id, name: 'Demo FC' });
    const a = await dataService.createPlayer(input(t.id, 'Alpha', 'pre_registered', team.id));
    const b = await dataService.createPlayer(input(t.id, 'Bravo', 'pre_registered', team.id));

    const first = await dataService.makeCaptain(a.id);
    expect(first).toMatchObject({ player_id: a.id, team_id: team.id, created_account: true, previous_captain_user_id: null });
    const second = await dataService.makeCaptain(b.id);
    expect(second.previous_captain_user_id).toBe(first.captain_user_id);
    let players = await dataService.getPlayers(t.id);
    expect(players.filter(p => p.is_captain).map(p => p.id)).toEqual([b.id]);
    expect(players.find(p => p.id === a.id)?.user_id).toBe(first.captain_user_id);
    const third = await dataService.makeCaptain(a.id);
    expect(third).toMatchObject({ captain_user_id: first.captain_user_id, created_account: false });
    players = await dataService.getPlayers(t.id);
    expect(players.filter(p => p.is_captain).map(p => p.id)).toEqual([a.id]);
    expect((await dataService.getTeams(t.id))[0].captain_user_id).toBe(first.captain_user_id);
  });

  it('a pool player names a team and joins it; refusals; a captain cannot be moved off their team', async () => {
    const t = (await dataService.createTournament({ name: 'Demo Pool', slug: 'demo-pool' })).tournament;
    const team = await dataService.createTeam({ tournament_id: t.id, name: 'Pool FC' });
    const other = await dataService.createTeam({ tournament_id: t.id, name: 'Other FC' });
    const pool = await dataService.createPlayer(input(t.id, 'Pooled', 'auction_pool'));
    const elsewhere = await dataService.createPlayer(input(t.id, 'Elsewhere', 'pre_registered', other.id));

    expect((await errorOf(dataService.makeCaptain(pool.id))).status).toBe(400);
    expect((await errorOf(dataService.makeCaptain(elsewhere.id, team.id))).status).toBe(409);
    await dataService.makeCaptain(pool.id, team.id);
    const t1 = (await dataService.getTeams(t.id)).find(x => x.id === team.id)!;
    expect(t1.members?.find(m => m.player_id === pool.id)?.assignment_type).toBe('captain');
    expect((await dataService.getAuctionPlayers(t.id)).some(ap => ap.player_id === pool.id)).toBe(false);
    expect((await dataService.getPlayers(t.id)).find(p => p.id === pool.id)).toMatchObject({ registration_status: 'pre_registered', is_captain: true });

    expect((await errorOf(dataService.updatePlayer(pool.id, { team_id: other.id }))).status).toBe(409);
    expect((await errorOf(dataService.updatePlayer(pool.id, { registration_status: 'auction_pool', team_id: null }))).status).toBe(409);
    // Clearing the team's captain unflags the player; the account stays on the player.
    await dataService.updateTeam(team.id, { captain_user_id: null });
    expect((await dataService.getPlayers(t.id)).find(p => p.id === pool.id)).toMatchObject({ is_captain: false });
  });
});
