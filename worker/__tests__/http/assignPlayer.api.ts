/**
 * Assign to team (POST /api/tournaments/:id/auction/assign_player): the admin puts a player on a
 * team directly, without an auction. From the pool (upcoming / unsold / passed) or a registered
 * player in no team and not in the catalogue; never in the ring or sold. An optional price is
 * charged to the purse ('adjustment'); taking the player off the team on the Players page refunds it.
 */
import { describe, expect, it } from 'vitest';
import type { AuctionPlayer, Player, Team, TeamMember, TeamWallet } from '../../../src/types/database.types';
import { addPlayer, addTeamWithCaptain, anon, createTournament, signUp, type Client } from './harness';
import { lit, sql } from './localD1';

type TeamFull = Team & { members?: TeamMember[]; wallet?: TeamWallet };
type Body = Record<string, unknown> & { code?: string };

const poolOf = async (c: Client, T: string) => (await c.get<AuctionPlayer[]>(`/api/tournaments/${T}/auction-players`)).body;
const teamsOf = async (c: Client, T: string): Promise<TeamFull[]> => {
  const r = await c.get<TeamFull[] | { teams: TeamFull[] }>(`/api/tournaments/${T}/teams`);
  return Array.isArray(r.body) ? r.body : r.body.teams;
};
const teamOf = async (c: Client, T: string, id: string) => (await teamsOf(c, T)).find(t => t.id === id)!;
const memberOf = async (c: Client, T: string, teamId: string, playerId: string) => (await teamOf(c, T, teamId)).members?.find(m => m.player_id === playerId);
const playerOf = async (c: Client, T: string, id: string) => (await c.get<Player[]>(`/api/tournaments/${T}/players`)).body.find(p => p.id === id)!;
const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) => c.post<Body>(`/api/tournaments/${T}/auction/${op}`, body);
const assign = (c: Client, T: string, playerId: string, teamId: string, price?: number) =>
  cmd(c, T, 'assign_player', { player_id: playerId, team_id: teamId, ...(price === undefined ? {} : { price }) });
/** Finish the auction so it stops counting against the platform's live-auction cap (other test files). */
const finish = async (c: Client, T: string) => expect((await cmd(c, T, 'status', { status: 'completed' })).status).toBe(200);
const ledger = (teamId: string) =>
  sql<{ transaction_type: string; amount: number; reference_id: string; description: string }>(
    `SELECT transaction_type, amount, reference_id, description FROM token_transactions WHERE team_id = ${lit(teamId)} AND transaction_type <> 'initial_allocation' ORDER BY created_at, rowid`,
  );

describe('assign to team', () => {
  it('assigns a pool player for free: out of the auction, pre-registered, on the squad; No team on the Players page undoes it', async () => {
    const owner = await signUp('assign');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Assign A');
    const p = (await addPlayer(owner, T)).id;
    const before = (await teamOf(owner, T, a.team.id)).wallet?.spent_tokens ?? 0;

    const r = await assign(owner, T, p, a.team.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ player_id: p, team_id: a.team.id, price: 0 });
    expect((await poolOf(owner, T)).some(row => row.player_id === p)).toBe(false);
    expect(await memberOf(owner, T, a.team.id, p)).toMatchObject({ assignment_type: 'pre_registered', acquisition_price: 0 });
    expect((await playerOf(owner, T, p)).registration_status).toBe('pre_registered');
    expect((await teamOf(owner, T, a.team.id)).wallet?.spent_tokens ?? 0).toBe(before);
    expect(ledger(a.team.id)).toEqual([]);

    // Already on a team: refused.
    expect((await assign(owner, T, p, a.team.id)).body.code).toBe('already_on_team');

    // The Players page takes them off the team (nothing to refund), and they can be assigned again.
    expect((await owner.patch(`/api/players/${p}`, { team_id: null })).status).toBe(200);
    expect(await memberOf(owner, T, a.team.id, p)).toBeUndefined();
    expect(ledger(a.team.id)).toEqual([]);
    // A registered player in no team and not in the catalogue can be assigned.
    expect((await assign(owner, T, p, a.team.id)).status).toBe(200);
    expect(await memberOf(owner, T, a.team.id, p)).toBeTruthy();
  });

  it('assigns an unsold player, and refuses players in the ring or sold', async () => {
    const owner = await signUp('assign-unsold');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Assign U');
    const unsold = (await addPlayer(owner, T)).id;
    const ring = (await addPlayer(owner, T)).id;
    try {
      expect((await cmd(owner, T, 'nominate', { player_id: unsold })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: unsold })).status).toBe(200);
      const r = await assign(owner, T, unsold, a.team.id);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect((await poolOf(owner, T)).some(row => row.player_id === unsold)).toBe(false);
      expect(await memberOf(owner, T, a.team.id, unsold)).toMatchObject({ assignment_type: 'pre_registered' });

      // In the ring.
      const nom = await cmd(owner, T, 'nominate', { player_id: ring });
      expect(nom.status).toBe(200);
      const inRing = await assign(owner, T, ring, a.team.id);
      expect([inRing.status, inRing.body.code]).toEqual([409, 'player_locked']);
      // Sold: Undo sale first.
      expect((await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: ring, team_id: a.team.id, amount: Number(nom.body.starting_bid) })).status).toBe(200);
      expect((await cmd(owner, T, 'sell', { player_id: ring })).status).toBe(200);
      const sold = await assign(owner, T, ring, a.team.id);
      expect([sold.status, sold.body.code]).toEqual([409, 'player_locked']);
      expect(JSON.stringify(sold.body)).toContain('Undo sale');
      // The sale is untouched.
      expect(await memberOf(owner, T, a.team.id, ring)).toMatchObject({ assignment_type: 'auction_acquired' });
    } finally {
      await finish(owner, T);
    }
  });

  it('charges a price to the purse (adjustment) and refunds it when the player leaves the team; a move takes the charge along', async () => {
    const owner = await signUp('assign-price');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Assign P');
    const b = await addTeamWithCaptain(owner, T, 'Assign Q');
    const p = await addPlayer(owner, T, 'Priced Player');

    const r = await assign(owner, T, p.id, a.team.id, 120);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ player_id: p.id, team_id: a.team.id, price: 120 });
    expect((await teamOf(owner, T, a.team.id)).wallet?.spent_tokens).toBe(120);
    expect(await memberOf(owner, T, a.team.id, p.id)).toMatchObject({ assignment_type: 'pre_registered', acquisition_price: 120 });
    const charged = ledger(a.team.id);
    expect(charged).toHaveLength(1);
    expect(charged[0]).toMatchObject({ transaction_type: 'adjustment', amount: 120, reference_id: p.id });
    expect(charged[0].description).toContain('Assigned by the admin');

    // Move to B on the Players page: A gets it back, B pays it.
    expect((await owner.patch(`/api/players/${p.id}`, { team_id: b.team.id })).status).toBe(200);
    expect((await teamOf(owner, T, a.team.id)).wallet?.spent_tokens).toBe(0);
    expect((await teamOf(owner, T, b.team.id)).wallet?.spent_tokens).toBe(120);
    expect(ledger(a.team.id).map(t => [t.transaction_type, t.amount])).toEqual([['adjustment', 120], ['refund', 120]]);
    expect(ledger(b.team.id).map(t => [t.transaction_type, t.amount])).toEqual([['adjustment', 120]]);

    // No team: B is refunded.
    expect((await owner.patch(`/api/players/${p.id}`, { team_id: null })).status).toBe(200);
    expect(await memberOf(owner, T, b.team.id, p.id)).toBeUndefined();
    expect((await teamOf(owner, T, b.team.id)).wallet?.spent_tokens).toBe(0);
    expect(ledger(b.team.id).map(t => [t.transaction_type, t.amount])).toEqual([['adjustment', 120], ['refund', 120]]);
    expect(ledger(b.team.id)[1].reference_id).toBe(p.id);
  });

  it('refuses a full squad, a price over the purse, captains, signed-out users and bad bodies', async () => {
    const owner = await signUp('assign-refuse');
    const T = (await createTournament(owner)).tournament.id;
    expect((await owner.patch(`/api/tournaments/${T}/settings`, { min_squad_size: 5, max_squad_size: 5 })).status).toBe(200);
    const a = await addTeamWithCaptain(owner, T, 'Assign Full');
    const b = await addTeamWithCaptain(owner, T, 'Assign Purse');
    // The captain is on the squad (a captain is a player): 4 more fill it.
    for (let i = 1; i <= 4; i++) {
      const r = await owner.post('/api/players', { tournament_id: T, full_name: `Full ${i}`, position: 'DEF', registration_status: 'pre_registered', team_id: a.team.id });
      expect(r.status).toBe(201);
    }
    const p = (await addPlayer(owner, T)).id;

    const full = await assign(owner, T, p, a.team.id);
    expect([full.status, full.body.code]).toEqual([409, 'squad_full']);

    const purse = (await teamOf(owner, T, b.team.id)).wallet!;
    const over = await assign(owner, T, p, b.team.id, purse.allocated_tokens - purse.spent_tokens + 1);
    expect([over.status, over.body.code]).toEqual([409, 'insufficient_tokens']);

    expect((await assign(b.captain, T, p, b.team.id)).status).toBe(403);
    expect((await assign(anon(), T, p, b.team.id)).status).toBe(401);
    expect((await assign(owner, T, p, b.team.id, -5)).status).toBe(400);
    expect((await assign(owner, T, p, b.team.id, 1.5)).status).toBe(400);
    expect((await cmd(owner, T, 'assign_player', { player_id: p })).status).toBe(400);

    // Nothing changed: still in the pool, on no team, purse untouched.
    expect((await poolOf(owner, T)).find(row => row.player_id === p)?.status).toBe('upcoming');
    // Only its captain (a captain is a player on the squad).
    expect(((await teamOf(owner, T, b.team.id)).members ?? []).map(m => m.player_id)).toEqual([b.playerId]);
    expect((await teamOf(owner, T, b.team.id)).wallet?.spent_tokens).toBe(purse.spent_tokens);
    expect(ledger(b.team.id)).toEqual([]);

    // The exact purse is fine.
    const exact = await assign(owner, T, p, b.team.id, purse.allocated_tokens - purse.spent_tokens);
    expect(exact.status, JSON.stringify(exact.body)).toBe(200);
    expect((await teamOf(owner, T, b.team.id)).wallet?.spent_tokens).toBe(purse.allocated_tokens);
  });

  it('is refused during the randomiser round', async () => {
    const owner = await signUp('assign-phase');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Assign R');
    const ids: string[] = [];
    try {
      for (let i = 0; i < 2; i++) {
        const id = (await addPlayer(owner, T)).id;
        expect((await cmd(owner, T, 'nominate', { player_id: id })).status).toBe(200);
        expect((await cmd(owner, T, 'unsold', { player_id: id })).status).toBe(200);
        ids.push(id);
      }
      expect((await cmd(owner, T, 'round_start')).status).toBe(200);
      const r = await assign(owner, T, ids[0], a.team.id);
      expect([r.status, r.body.code]).toEqual([409, 'wrong_phase']);
      expect((await cmd(owner, T, 'round_end')).status).toBe(200);
      expect((await assign(owner, T, ids[0], a.team.id)).status).toBe(200);
    } finally {
      await finish(owner, T);
    }
  });

  it('open auction screens get the new squad in the pushed snapshot', async () => {
    const owner = await signUp('assign-live');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Assign Live');
    const p = (await addPlayer(owner, T)).id;

    type Snap = { auctionPlayers: AuctionPlayer[]; teams: TeamFull[] };
    const snaps: Snap[] = [];
    const ws = a.captain.ws(`/api/realtime/${T}?topics=auction`);
    ws.addEventListener('message', e => {
      try {
        const m = JSON.parse(String(e.data)) as { reason?: string; snapshot?: Snap };
        if (m.snapshot && m.reason === 'assign_player') snaps.push(m.snapshot);
      } catch {
        // non-JSON frames
      }
    });
    await new Promise<void>((ok, fail) => {
      ws.addEventListener('open', () => ok(), { once: true });
      ws.addEventListener('error', () => fail(new Error('socket error')), { once: true });
    });
    try {
      expect((await assign(owner, T, p, a.team.id, 40)).status).toBe(200);
      const end = Date.now() + 15_000;
      while (!snaps.length && Date.now() < end) await new Promise(r => setTimeout(r, 50));
      expect(snaps.length).toBeGreaterThan(0);
      const snap = snaps[snaps.length - 1];
      expect(snap.auctionPlayers.some(row => row.player_id === p)).toBe(false);
      const team = snap.teams.find(t => t.id === a.team.id)!;
      expect(team.members?.find(m => m.player_id === p)).toMatchObject({ assignment_type: 'pre_registered', acquisition_price: 40 });
      expect(team.wallet?.spent_tokens).toBe(40);
    } finally {
      ws.close();
    }
  });
});
