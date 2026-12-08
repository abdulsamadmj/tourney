/**
 * "A captain is only a player" (migration 0021) on the offline demo store: make captain / change
 * captain, one captain per team, the team's captain derived from players.is_captain, the captain
 * list from the players, the guard on moving a captain off their team, leaving the squad ending the
 * captaincy, the CSV teams -> players flow without duplicates, and duplicate keeping captains. The
 * same rules as the Worker (worker/routes/captains.ts, tournaments.ts, imports.ts).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import { DEFAULT_TOURNAMENT_ID, DEMO_CAPTAIN_ACCOUNT_ID, DEMO_CAPTAIN_PLAYER_ID } from '../lib/demo/seed';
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
    const flagged = players.filter(p => p.is_captain);
    expect(flagged.map(p => p.id)).toEqual([DEMO_CAPTAIN_PLAYER_ID]);
    expect(flagged[0].user_id).toBe(DEMO_CAPTAIN_ACCOUNT_ID);
    // The team's captain is derived from the flag (teams store none).
    const team = (await dataService.getTeams(DEFAULT_TOURNAMENT_ID)).find(t => t.members?.some(m => m.player_id === DEMO_CAPTAIN_PLAYER_ID))!;
    expect(team).toMatchObject({ captain_player_id: DEMO_CAPTAIN_PLAYER_ID, captain_user_id: DEMO_CAPTAIN_ACCOUNT_ID });
    const captains = await dataService.getCaptains(DEFAULT_TOURNAMENT_ID);
    expect(captains).toHaveLength(1);
    expect(captains[0]).toMatchObject({ id: DEMO_CAPTAIN_ACCOUNT_ID, display_name: flagged[0].full_name, player_id: flagged[0].id, team_id: team.id });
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
    await dataService.updateTeam(team.id, { captain_player_id: null });
    expect((await dataService.getPlayers(t.id)).find(p => p.id === pool.id)).toMatchObject({ is_captain: false });
    expect((await dataService.getPlayers(t.id)).find(p => p.id === pool.id)?.user_id).toBeTruthy();
    expect((await dataService.getTeams(t.id)).find(x => x.id === team.id)).toMatchObject({ captain_player_id: null, captain_user_id: null });
  });

  it('the Teams page picker: captain_player_id makes a squad or free player captain; deleting the team ends the captaincy', async () => {
    const t = (await dataService.createTournament({ name: 'Demo Picker', slug: 'demo-picker' })).tournament;
    const free = await dataService.createPlayer(input(t.id, 'Free', 'pre_registered'));
    const team = await dataService.createTeam({ tournament_id: t.id, name: 'Picker FC', captain_player_id: free.id });
    let teams = await dataService.getTeams(t.id);
    expect(teams[0]).toMatchObject({ captain_player_id: free.id });
    expect(teams[0].members?.map(m => [m.player_id, m.assignment_type])).toEqual([[free.id, 'captain']]);
    const mate = await dataService.createPlayer(input(t.id, 'Mate', 'pre_registered', team.id));
    await dataService.updateTeam(team.id, { captain_player_id: mate.id });
    let players = await dataService.getPlayers(t.id);
    expect(players.filter(p => p.is_captain).map(p => p.id)).toEqual([mate.id]);
    await dataService.deleteTeam(team.id);
    players = await dataService.getPlayers(t.id);
    expect(players.some(p => p.is_captain)).toBe(false);
    teams = await dataService.getTeams(t.id);
    expect(teams).toHaveLength(0);
  });

  it('CSV teams with captain_name, then the players CSV: the captain is one player, merged, never duplicated', async () => {
    const t = (await dataService.createTournament({ name: 'Demo CSV', slug: 'demo-csv' })).tournament;
    const pooled = await dataService.createPlayer(input(t.id, 'Pooled Captain', 'auction_pool'));
    const H = ['name', 'primary_color', 'secondary_color', 'captain_name'];
    const colours = { primary_color: '#112233', secondary_color: '#445566' };
    const teamsCsv = await dataService.importTeams(t.id, H, [
      { line: 2, values: { name: 'CSV United', ...colours, captain_name: 'New Captain' } },
      { line: 3, values: { name: 'CSV Rovers', ...colours, captain_name: 'pooled captain' } },
    ]);
    expect(teamsCsv).toMatchObject({ created: 2, captains: 2 });
    let players = await dataService.getPlayers(t.id);
    expect(players.filter(p => p.is_captain).map(p => p.full_name).sort()).toEqual(['New Captain', 'Pooled Captain']);
    expect(players.find(p => p.id === pooled.id)).toMatchObject({ is_captain: true, registration_status: 'pre_registered' });
    expect((await dataService.getAuctionPlayers(t.id)).some(ap => ap.player_id === pooled.id)).toBe(false);

    const result = await dataService.importPlayers(t.id, ['full_name', 'position', 'rating', 'registration_status'], [
      { line: 2, values: { full_name: 'new captain', position: 'GK', rating: '88', registration_status: 'auction_pool' } },
      { line: 3, values: { full_name: 'Someone Else', position: 'DEF', rating: '', registration_status: 'auction_pool' } },
    ]);
    expect(result).toMatchObject({ created: 1, merged: 1 });
    players = await dataService.getPlayers(t.id);
    expect(players.filter(p => p.full_name.toLowerCase() === 'new captain')).toHaveLength(1);
    expect(players.find(p => p.full_name === 'New Captain')).toMatchObject({ is_captain: true, position: 'GK', rating: 88, registration_status: 'pre_registered' });

    // A same-name player already on another team cannot captain a new team.
    const refused = await errorOf(dataService.importTeams(t.id, H, [{ line: 2, values: { name: 'CSV City', ...colours, captain_name: 'New Captain' } }]));
    expect(refused.name).toBe('ImportRejected');
  });

  it('duplicate: a captain who stays on the copied squad stays captain (no account copied)', async () => {
    const t = (await dataService.createTournament({ name: 'Demo Dup', slug: 'demo-dup' })).tournament;
    const team = await dataService.createTeam({ tournament_id: t.id, name: 'Dup FC' });
    const a = await dataService.createPlayer(input(t.id, 'Alpha', 'pre_registered', team.id));
    await dataService.makeCaptain(a.id);
    const copy = (await dataService.duplicateTournament(t.id, { name: 'Demo Dup copy', slug: 'demo-dup-copy', reset_pool: false })).tournament;
    const players = await dataService.getPlayers(copy.id);
    expect(players.find(p => p.full_name === 'Alpha')).toMatchObject({ is_captain: true, user_id: null });
    expect((await dataService.getTeams(copy.id))[0].captain_player_id).toBe(players.find(p => p.full_name === 'Alpha')!.id);
  });
});
