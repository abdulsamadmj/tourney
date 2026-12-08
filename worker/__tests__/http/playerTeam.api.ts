/**
 * Player team assignment from the admin form (PATCH/POST /api/players with team_id) and the
 * optional jersey number. Each test makes its own tournament.
 */
import { describe, expect, it } from 'vitest';
import type { Player, Team, TeamMember } from '../../../src/types/database.types';
import { addPlayer, addTeamWithCaptain, createTournament, signUp, type Client } from './harness';

type TeamWithMembers = Team & { members?: TeamMember[] };

/** Each team's squad as `player:assignment:jersey`, its captain left out (a captain is a player on the squad). */
async function squads(c: Client, T: string): Promise<Record<string, string[]>> {
  const r = await c.get<TeamWithMembers[] | { teams: TeamWithMembers[] }>(`/api/tournaments/${T}/teams`);
  const teams = Array.isArray(r.body) ? r.body : r.body.teams;
  return Object.fromEntries(
    teams.map(t => [t.id, (t.members ?? []).filter(m => m.assignment_type !== 'captain').map(m => `${m.player_id}:${m.assignment_type}:${m.jersey_number ?? '-'}`)]),
  );
}
const pool = async (c: Client, T: string) =>
  (await c.get<{ player_id: string; status: string }[]>(`/api/tournaments/${T}/auction-players`)).body.map(a => a.player_id);

describe('player team assignment', () => {
  it('pre-registered players join, move between and leave squads; the pool follows the status', async () => {
    const owner = await signUp('squad');
    const T = (await createTournament(owner)).tournament.id;
    const { team: a } = await addTeamWithCaptain(owner, T, 'Mavericks FC');
    const { team: b } = await addTeamWithCaptain(owner, T, 'Other FC');

    // Register straight into a squad, no jersey number.
    const created = await owner.post<Player>('/api/players', {
      tournament_id: T, full_name: 'Aswin', position: 'MID', registration_status: 'pre_registered', team_id: a.id, player_number: null,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const aswin = created.body;
    expect(aswin.player_number).toBeNull();
    expect((await squads(owner, T))[a.id]).toEqual([`${aswin.id}:pre_registered:-`]);
    expect(await pool(owner, T)).not.toContain(aswin.id);

    // A number given later follows into the squad; then move teams.
    expect((await owner.patch(`/api/players/${aswin.id}`, { player_number: 7 })).status).toBe(200);
    expect((await squads(owner, T))[a.id]).toEqual([`${aswin.id}:pre_registered:7`]);
    expect((await owner.patch(`/api/players/${aswin.id}`, { team_id: b.id })).status).toBe(200);
    let s = await squads(owner, T);
    expect(s[a.id]).toEqual([]);
    expect(s[b.id]).toEqual([`${aswin.id}:pre_registered:7`]);

    // Clearing the number is allowed.
    const cleared = await owner.patch<Player>(`/api/players/${aswin.id}`, { player_number: null });
    expect(cleared.body.player_number).toBeNull();
    expect((await squads(owner, T))[b.id]).toEqual([`${aswin.id}:pre_registered:-`]);

    // No team.
    expect((await owner.patch(`/api/players/${aswin.id}`, { team_id: null })).status).toBe(200);
    s = await squads(owner, T);
    expect(s[a.id]).toEqual([]);
    expect(s[b.id]).toEqual([]);

    // An edit that does not mention team_id leaves the squad alone.
    await owner.patch(`/api/players/${aswin.id}`, { team_id: a.id });
    await owner.patch(`/api/players/${aswin.id}`, { nickname: 'Ash' });
    expect((await squads(owner, T))[a.id]).toHaveLength(1);

    // Pool players cannot be given a team...
    const poolPlayer = await addPlayer(owner, T);
    expect((await owner.patch(`/api/players/${poolPlayer.id}`, { team_id: a.id })).status).toBe(400);
    // ...but switching them to pre-registered takes them out of the auction and into the squad.
    expect((await owner.patch(`/api/players/${poolPlayer.id}`, { registration_status: 'pre_registered', team_id: b.id })).status).toBe(200);
    expect(await pool(owner, T)).not.toContain(poolPlayer.id);
    expect((await squads(owner, T))[b.id]).toHaveLength(1);
    // And back: leaves the squad, rejoins the auction at the end.
    expect((await owner.patch(`/api/players/${poolPlayer.id}`, { registration_status: 'auction_pool', team_id: null })).status).toBe(200);
    expect((await pool(owner, T)).at(-1)).toBe(poolPlayer.id);
    expect((await squads(owner, T))[b.id]).toEqual([]);

    // A team from another tournament is refused.
    const other = await signUp('squad-other');
    const T2 = (await createTournament(other)).tournament.id;
    const { team: foreign } = await addTeamWithCaptain(other, T2, 'Foreign FC');
    expect((await owner.patch(`/api/players/${aswin.id}`, { team_id: foreign.id })).status).toBe(400);
  });

  it('respects max_squad_size', async () => {
    const owner = await signUp('squad-cap');
    const T = (await createTournament(owner)).tournament.id;
    const cap = await owner.patch(`/api/tournaments/${T}/settings`, { min_squad_size: 5, max_squad_size: 5 });
    expect(cap.status, JSON.stringify(cap.body)).toBe(200);
    const { team } = await addTeamWithCaptain(owner, T, 'Tiny FC');
    const body = (name: string) => ({ tournament_id: T, full_name: name, position: 'DEF', registration_status: 'pre_registered', team_id: team.id });
    // The captain is the first of the 5.
    for (let i = 1; i <= 4; i++) expect((await owner.post('/api/players', body(`P${i}`))).status).toBe(201);
    const sixth = await owner.post('/api/players', body('P5'));
    expect(sixth.status, JSON.stringify(sixth.body)).toBe(409);
    // Nothing half-made: the refused player was not created.
    const players = (await owner.get<Player[]>(`/api/tournaments/${T}/players`)).body;
    expect(players.map(p => p.full_name).sort()).toEqual(['Captain of Tiny FC', 'P1', 'P2', 'P3', 'P4']);
  });

  it('a player bought at auction keeps the team the sale gave them', async () => {
    const owner = await signUp('squad-sold');
    const T = (await createTournament(owner)).tournament.id;
    const { team, captain } = await addTeamWithCaptain(owner, T, 'Buyers FC');
    const { team: other } = await addTeamWithCaptain(owner, T, 'Rivals FC');
    const p = await addPlayer(owner, T);
    const nom = await owner.post<{ starting_bid: number }>(`/api/tournaments/${T}/auction/nominate`, { player_id: p.id });
    expect(nom.status).toBe(200);
    expect((await captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: p.id, team_id: team.id, amount: nom.body.starting_bid })).status).toBe(200);
    expect((await owner.post(`/api/tournaments/${T}/auction/sell`, { player_id: p.id })).status).toBe(200);

    const move = await owner.patch(`/api/players/${p.id}`, { team_id: other.id });
    expect(move.status, JSON.stringify(move.body)).toBe(409);
    expect((await owner.patch(`/api/players/${p.id}`, { registration_status: 'pre_registered' })).status).toBe(409);
    // Ordinary edits still work, and the jersey follows.
    expect((await owner.patch(`/api/players/${p.id}`, { player_number: 11 })).status).toBe(200);
    expect((await squads(owner, T))[team.id]).toEqual([`${p.id}:auction_acquired:11`]);

    // Leave nothing live: the platform-wide live-auction cap is shared by every API test.
    expect((await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'paused' })).status).toBe(200);
  });
});
