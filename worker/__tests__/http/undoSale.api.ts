/**
 * Undo sale (POST /api/tournaments/:id/auction/undo_sale): a sold player, bought in the live
 * auction or placed by the randomiser, leaves the team, the price goes back to the purse and the
 * player is unsold again. Admin only; live auction or after the reveal.
 */
import { describe, expect, it } from 'vitest';
import type { AuctionPlayer, Team, TeamMember, TeamWallet } from '../../../src/types/database.types';
import { addPlayer, addTeamWithCaptain, createTournament, signUp, type Client } from './harness';

const poolOf = async (c: Client, T: string) => (await c.get<AuctionPlayer[]>(`/api/tournaments/${T}/auction-players`)).body;
type TeamFull = Team & { members?: TeamMember[]; wallet?: TeamWallet };
const teamsOf = async (c: Client, T: string): Promise<TeamFull[]> => {
  const r = await c.get<TeamFull[] | { teams: TeamFull[] }>(`/api/tournaments/${T}/teams`);
  return Array.isArray(r.body) ? r.body : r.body.teams;
};
const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) =>
  c.post<Record<string, unknown> & { code?: string }>(`/api/tournaments/${T}/auction/${op}`, body);
/** Finish the auction so it stops counting against the platform's live-auction cap (other test files). */
const finish = async (c: Client, T: string) => expect((await cmd(c, T, 'status', { status: 'completed' })).status).toBe(200);
const teamOf = async (c: Client, T: string, id: string) => (await teamsOf(c, T)).find(t => t.id === id)!;

describe('undo sale', () => {
  it('refunds the team, takes the player off the squad and makes them unsold; then they can be auctioned again', async () => {
    const owner = await signUp('undo');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Undo A');
    const p = (await addPlayer(owner, T)).id;
    const other = (await addPlayer(owner, T)).id;

    // Not sold yet.
    expect((await cmd(owner, T, 'undo_sale', { player_id: p })).body.code).toBe('not_sold');

    const nom = await cmd(owner, T, 'nominate', { player_id: p });
    expect(nom.status).toBe(200);
    const price = Number(nom.body.starting_bid);
    expect((await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: p, team_id: a.team.id, amount: price })).status).toBe(200);
    expect((await cmd(owner, T, 'sell', { player_id: p })).status).toBe(200);
    const sold = await teamOf(owner, T, a.team.id);
    expect(sold.members?.some(m => m.player_id === p)).toBe(true);
    expect(sold.wallet?.spent_tokens).toBe(price);

    // Admin only; a body is required.
    expect((await cmd(a.captain, T, 'undo_sale', { player_id: p })).status).toBe(403);
    expect((await cmd(owner, T, 'undo_sale', {})).status).toBe(400);
    expect((await cmd(owner, T, 'undo_sale', { player_id: other })).body.code).toBe('not_sold');

    const undo = await cmd(owner, T, 'undo_sale', { player_id: p });
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(undo.body).toMatchObject({ player_id: p, team_id: a.team.id, refunded: price, status: 'unsold' });
    const after = await teamOf(owner, T, a.team.id);
    expect(after.members?.some(m => m.player_id === p)).toBe(false);
    expect(after.wallet?.spent_tokens).toBe(0);
    expect((await poolOf(owner, T)).find(r => r.player_id === p)).toMatchObject({ status: 'unsold', final_price: null, winning_team_id: null });
    // Twice: nothing left to undo.
    expect((await cmd(owner, T, 'undo_sale', { player_id: p })).body.code).toBe('not_sold');

    // The player can now be edited like any auction player, and goes back to the auction.
    expect((await cmd(owner, T, 'requeue')).status).toBe(200);
    expect((await poolOf(owner, T)).find(r => r.player_id === p)?.status).toBe('upcoming');
    await finish(owner, T);
  });

  it('undoes a randomiser placement (free, nothing refunded), and is refused mid-round', async () => {
    const owner = await signUp('undo-rnd');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Undo R');
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const id = (await addPlayer(owner, T)).id;
      expect((await cmd(owner, T, 'nominate', { player_id: id })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: id })).status).toBe(200);
      ids.push(id);
    }
    expect((await cmd(owner, T, 'round_start')).status).toBe(200);
    const pick = await cmd(owner, T, 'open_pack', { team_id: a.team.id });
    expect(pick.status, JSON.stringify(pick.body)).toBe(200);
    const placed = (await poolOf(owner, T)).find(r => r.status === 'sold')!;
    expect(placed.allocation).toBe('random');

    expect((await cmd(owner, T, 'undo_sale', { player_id: placed.player_id })).body.code).toBe('wrong_phase');
    expect((await cmd(owner, T, 'round_end')).status).toBe(200);

    const undo = await cmd(owner, T, 'undo_sale', { player_id: placed.player_id });
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(undo.body.refunded).toBe(0);
    const row = (await poolOf(owner, T)).find(r => r.player_id === placed.player_id)!;
    expect(row).toMatchObject({ status: 'unsold', winning_team_id: null });
    expect(row.allocation ?? null).toBeNull();
    expect((await teamOf(owner, T, a.team.id)).members?.some(m => m.player_id === placed.player_id)).toBe(false);
    await finish(owner, T);
  });

  it('frees a sold player for the Players page: team change is refused before the undo and allowed after', async () => {
    const owner = await signUp('undo-edit');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Undo E');
    const b = await addTeamWithCaptain(owner, T, 'Undo F');
    const p = (await addPlayer(owner, T)).id;
    const nom = await cmd(owner, T, 'nominate', { player_id: p });
    await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: p, team_id: a.team.id, amount: Number(nom.body.starting_bid) });
    expect((await cmd(owner, T, 'sell', { player_id: p })).status).toBe(200);

    const refused = await owner.patch(`/api/players/${p}`, { registration_status: 'pre_registered', team_id: b.team.id });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('Undo sale');

    expect((await cmd(owner, T, 'undo_sale', { player_id: p })).status).toBe(200);
    const moved = await owner.patch(`/api/players/${p}`, { registration_status: 'pre_registered', team_id: b.team.id });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await teamOf(owner, T, b.team.id)).members?.some(m => m.player_id === p)).toBe(true);
    await finish(owner, T);
  });
});
