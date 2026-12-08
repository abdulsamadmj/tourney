/**
 * Randomiser round ("open pack", turn by turn), squad reveal and removing players from the auction
 * (docs/design/ROUNDS_AND_REVEAL.md): the AuctionRoom commands on POST /api/tournaments/:id/auction/:op
 * and the phase fields on GET /api/tournaments/:id/auction.
 */
import { describe, expect, it } from 'vitest';
import type { Auction, AuctionPlayer, Player, RandomiserPick, RandomiserRoundState, SquadRevealState, Team, TeamMember, TeamWallet } from '../../../src/types/database.types';
import type { CreateTournamentInput } from '../../../src/types/tenancy';
import { addPlayer, addTeamWithCaptain, createTournament, signUp, type Client } from './harness';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const auctionOf = async (c: Client, T: string) => (await c.get<Auction>(`/api/tournaments/${T}/auction`)).body;
const poolOf = async (c: Client, T: string) => (await c.get<AuctionPlayer[]>(`/api/tournaments/${T}/auction-players`)).body;
type TeamFull = Team & { members?: TeamMember[]; wallet?: TeamWallet };
const teamsOf = async (c: Client, T: string): Promise<TeamFull[]> => {
  const r = await c.get<TeamFull[] | { teams: TeamFull[] }>(`/api/tournaments/${T}/teams`);
  return Array.isArray(r.body) ? r.body : r.body.teams;
};
type Body = Record<string, unknown> & { code?: string; state?: RandomiserRoundState & SquadRevealState; pick?: RandomiserPick };
const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) => c.post<Body>(`/api/tournaments/${T}/auction/${op}`, body);

/** n players already in the squad of `teamId` (pre-registered, not in the auction). */
async function preRegister(owner: Client, T: string, teamId: string, n: number) {
  for (let i = 0; i < n; i++) {
    const r = await owner.post('/api/players', { tournament_id: T, full_name: `Pre ${teamId.slice(0, 4)} ${i}`, position: 'DEF', registration_status: 'pre_registered', team_id: teamId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
}

/** n auction players, each nominated then marked unsold. */
async function unsoldPlayers(owner: Client, T: string, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = (await addPlayer(owner, T)).id;
    expect((await cmd(owner, T, 'nominate', { player_id: id })).status).toBe(200);
    expect((await cmd(owner, T, 'unsold', { player_id: id })).status).toBe(200);
    ids.push(id);
  }
  return ids;
}

async function tournament(label: string, settings?: CreateTournamentInput['settings']) {
  const owner = await signUp(label);
  const T = (await createTournament(owner, settings ? { settings } : {})).tournament.id;
  return { owner, T };
}

describe('randomiser round', () => {
  it('teams open packs in turn, fewest members first; captains only on their turn; admins on behalf; skip; done when the pool is empty', async () => {
    const { owner, T } = await tournament('rounds');
    const a = await addTeamWithCaptain(owner, T, 'Round A');
    const b = await addTeamWithCaptain(owner, T, 'Round B');
    const c = await addTeamWithCaptain(owner, T, 'Round C');
    await preRegister(owner, T, a.team.id, 2);
    await preRegister(owner, T, c.team.id, 1);
    const ids = await unsoldPlayers(owner, T, 4);
    const walletsBefore = Object.fromEntries((await teamsOf(owner, T)).map(t => [t.id, t.wallet?.spent_tokens ?? 0]));

    // Admin only; ring must be empty; the live auction phase only.
    expect((await cmd(a.captain, T, 'round_start')).status).toBe(403);
    const fresh = (await addPlayer(owner, T)).id;
    expect((await cmd(owner, T, 'nominate', { player_id: fresh })).status).toBe(200);
    expect((await cmd(owner, T, 'round_start')).body.code).toBe('ring_busy');
    expect((await cmd(owner, T, 'unsold', { player_id: fresh })).status).toBe(200);
    expect((await cmd(owner, T, 'remove_player', { player_id: fresh })).status).toBe(200);

    const start = await cmd(owner, T, 'round_start');
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    // B has 0, C has 1, A has 2.
    expect(start.body.state).toMatchObject({ kind: 'randomiser', order: [b.team.id, c.team.id, a.team.id], turn: 0, round: 1, done: false, picks: [] });
    const live = await auctionOf(owner, T);
    expect(live.phase).toBe('randomiser');
    expect(live.phase_state).toMatchObject({ kind: 'randomiser', order: [b.team.id, c.team.id, a.team.id], turn: 0 });
    // The public read shows the same.
    expect((await auctionOf(a.captain, T)).phase).toBe('randomiser');

    // The live auction is closed during the round.
    for (const [op, body] of [
      ['nominate', { player_id: ids[0] }],
      ['nominate', { random: true }],
      ['sell', { player_id: ids[0] }],
      ['unsold', { player_id: ids[0] }],
      ['randomise', {}],
      ['requeue', {}],
      ['round_start', {}],
      ['reveal_goto', { index: 0 }],
    ] as const) {
      const r = await cmd(owner, T, op, body);
      expect([op, r.status, r.body.code]).toEqual([op, 409, op === 'nominate' && 'random' in body ? r.body.code : 'wrong_phase']);
    }
    const bid = await cmd(b.captain, T, 'bid', { player_id: ids[0], team_id: b.team.id, amount: 100 });
    expect([bid.status, bid.body.code]).toEqual([409, 'wrong_phase']);

    // Not your turn: A's captain for A, or for B (whose turn it is).
    expect((await cmd(a.captain, T, 'open_pack', { team_id: a.team.id })).body.code).toBe('not_your_turn');
    const other = await cmd(a.captain, T, 'open_pack', { team_id: b.team.id });
    expect([other.status, other.body.code]).toEqual([403, 'not_your_turn']);
    expect((await cmd(owner, T, 'open_pack', {})).status).toBe(400);

    // B's captain opens B's pack.
    const p1 = await cmd(b.captain, T, 'open_pack', { team_id: b.team.id });
    expect(p1.status, JSON.stringify(p1.body)).toBe(200);
    expect(p1.body.pick).toMatchObject({ seq: 1, team_id: b.team.id, by: 'captain' });
    expect(ids).toContain(p1.body.pick!.player_id);
    expect(p1.body.state).toMatchObject({ turn: 1, round: 1, done: false });

    // Admin for the wrong team: refused; for C (on behalf): fine.
    const stale = await cmd(owner, T, 'open_pack', { team_id: b.team.id });
    expect([stale.status, stale.body.code]).toEqual([409, 'not_your_turn']);
    const p2 = await cmd(owner, T, 'open_pack', { team_id: c.team.id });
    expect(p2.body.pick).toMatchObject({ seq: 2, team_id: c.team.id, by: 'admin' });
    expect(p2.body.state).toMatchObject({ turn: 2, round: 1 });

    // A is not there: skip (admin only). The lap wraps: B again, lap 2.
    expect((await cmd(a.captain, T, 'round_skip')).status).toBe(403);
    const skip = await cmd(owner, T, 'round_skip');
    expect(skip.body.state).toMatchObject({ turn: 0, round: 2, done: false });
    expect(skip.body.state!.picks).toHaveLength(2);

    const p3 = await cmd(b.captain, T, 'open_pack', { team_id: b.team.id });
    expect(p3.body.pick).toMatchObject({ seq: 3, team_id: b.team.id });
    expect(p3.body.state).toMatchObject({ turn: 1, round: 2, done: false });
    const p4 = await cmd(c.captain, T, 'open_pack', { team_id: c.team.id });
    expect(p4.body.pick).toMatchObject({ seq: 4, team_id: c.team.id, by: 'captain' });
    // No unsold player left: the round is done.
    expect(p4.body.state!.done).toBe(true);
    expect((await cmd(owner, T, 'open_pack', { team_id: a.team.id })).body.code).toBe('round_done');
    expect((await cmd(owner, T, 'round_skip')).body.code).toBe('round_done');

    // Free placements, marked random, every player once.
    const pool = await poolOf(owner, T);
    const picked = [p1, p2, p3, p4].map(r => r.body.pick!.player_id);
    expect(new Set(picked).size).toBe(4);
    for (const r of [p1, p2, p3, p4]) {
      expect(pool.find(p => p.player_id === r.body.pick!.player_id)).toMatchObject({
        status: 'sold',
        final_price: 0,
        allocation: 'random',
        winning_team_id: r.body.pick!.team_id,
      });
    }
    const teams = await teamsOf(owner, T);
    const size = (id: string) => teams.find(t => t.id === id)?.members?.length;
    // Each squad also holds its captain (a captain is a player).
    expect([size(a.team.id), size(b.team.id), size(c.team.id)]).toEqual([3, 3, 4]);
    for (const t of teams) expect(t.wallet?.spent_tokens ?? 0).toBe(walletsBefore[t.id]);
    const state = (await auctionOf(owner, T)).phase_state as RandomiserRoundState;
    expect(state.picks.map(p => p.seq)).toEqual([1, 2, 3, 4]);
    expect(state.done).toBe(true);

    // End: back to the live auction; the picks stay as data.
    expect((await cmd(b.captain, T, 'round_end')).status).toBe(403);
    expect((await cmd(owner, T, 'round_end')).status).toBe(200);
    const after = await auctionOf(owner, T);
    expect(after.phase).toBe('auction');
    expect(after.phase_state).toBeNull();
    expect((await cmd(owner, T, 'round_end')).body.code).toBe('wrong_phase');
    expect((await poolOf(owner, T)).filter(p => p.allocation === 'random')).toHaveLength(4);
    expect((await cmd(owner, T, 'round_start')).body.code).toBe('nothing_unsold');
  });

  it('skips full teams, is done when every team is full, and auto draw stays off during the round', async () => {
    const { owner, T } = await tournament('rounds-full', { min_squad_size: 5, max_squad_size: 5 });
    const a = await addTeamWithCaptain(owner, T, 'Full A');
    const b = await addTeamWithCaptain(owner, T, 'Full B');
    // With their captains: A full (5), B one short (4).
    await preRegister(owner, T, a.team.id, 4);
    await preRegister(owner, T, b.team.id, 3);
    await unsoldPlayers(owner, T, 3);

    const start = await cmd(owner, T, 'round_start');
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body.state!.order).toEqual([b.team.id]);

    // An upcoming player in the pool and auto draw on: nothing is drawn while the round runs.
    expect((await cmd(owner, T, 'status', { status: 'active' })).status).toBe(200);
    await addPlayer(owner, T);
    expect((await cmd(owner, T, 'automation', { auto_draw: true, auto_sell: true })).status).toBe(200);

    const p = await cmd(b.captain, T, 'open_pack', { team_id: b.team.id });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.state!.done).toBe(true);
    expect((await poolOf(owner, T)).filter(x => x.status === 'unsold')).toHaveLength(2);

    await sleep(9_500); // past the 8 s auto-draw gap
    expect((await auctionOf(owner, T)).current_player_id).toBeNull();
    expect((await cmd(owner, T, 'automation', { auto_draw: false, auto_sell: false })).status).toBe(200);

    expect((await cmd(owner, T, 'round_end')).status).toBe(200);
    expect((await cmd(owner, T, 'round_start')).body.code).toBe('no_open_spots');
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
  }, 40_000);
});

describe('remove player', () => {
  it('takes upcoming / unsold players out of the auction, never in the ring or sold; the player stays registered', async () => {
    const { owner, T } = await tournament('remove');
    const a = await addTeamWithCaptain(owner, T, 'Remove A');
    const upcoming = (await addPlayer(owner, T)).id;
    const [unsold] = await unsoldPlayers(owner, T, 1);
    const ring = (await addPlayer(owner, T)).id;
    const sold = (await addPlayer(owner, T)).id;
    const nom = await cmd(owner, T, 'nominate', { player_id: sold });
    expect((await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: sold, team_id: a.team.id, amount: Number(nom.body.starting_bid) })).status).toBe(200);
    expect((await cmd(owner, T, 'sell', { player_id: sold })).status).toBe(200);

    expect((await cmd(a.captain, T, 'remove_player', { player_id: upcoming })).status).toBe(403);
    expect((await cmd(owner, T, 'remove_player', {})).status).toBe(400);
    const r1 = await cmd(owner, T, 'remove_player', { player_id: upcoming });
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect((await cmd(owner, T, 'remove_player', { player_id: unsold })).status).toBe(200);
    const again = await cmd(owner, T, 'remove_player', { player_id: upcoming });
    expect([again.status, again.body.code]).toEqual([404, 'player_not_in_catalogue']);

    expect((await cmd(owner, T, 'nominate', { player_id: ring })).status).toBe(200);
    const inRing = await cmd(owner, T, 'remove_player', { player_id: ring });
    expect([inRing.status, inRing.body.code]).toEqual([409, 'player_locked']);
    const soldOne = await cmd(owner, T, 'remove_player', { player_id: sold });
    expect([soldOne.status, soldOne.body.code]).toEqual([409, 'player_locked']);

    const pool = (await poolOf(owner, T)).map(p => p.player_id);
    expect(pool).not.toContain(upcoming);
    expect(pool).not.toContain(unsold);
    expect(pool).toEqual(expect.arrayContaining([ring, sold]));
    const players = (await owner.get<Player[]>(`/api/tournaments/${T}/players`)).body.map(p => p.id);
    expect(players).toEqual(expect.arrayContaining([upcoming, unsold]));
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
  });

  it('removing the last unsold player mid-round ends the round', async () => {
    const { owner, T } = await tournament('remove-round');
    const a = await addTeamWithCaptain(owner, T, 'RR A');
    await addTeamWithCaptain(owner, T, 'RR B');
    const [x, y] = await unsoldPlayers(owner, T, 2);
    expect((await cmd(owner, T, 'round_start')).status).toBe(200);
    expect((await cmd(owner, T, 'remove_player', { player_id: x })).status).toBe(200);
    expect(((await auctionOf(owner, T)).phase_state as RandomiserRoundState).done).toBe(false);
    expect((await cmd(owner, T, 'remove_player', { player_id: y })).status).toBe(200);
    expect(((await auctionOf(owner, T)).phase_state as RandomiserRoundState).done).toBe(true);
    expect((await cmd(a.captain, T, 'open_pack', { team_id: a.team.id })).body.code).toBe('round_done');
    expect((await cmd(owner, T, 'round_end')).status).toBe(200);
  });
});

describe('squad reveal', () => {
  it('start (order), goto, replay, end; the auction is closed meanwhile; done shows the final board', async () => {
    const { owner, T } = await tournament('reveal');
    const a = await addTeamWithCaptain(owner, T, 'Reveal A');
    const b = await addTeamWithCaptain(owner, T, 'Reveal B');
    const c = await addTeamWithCaptain(owner, T, 'Reveal C');
    const [u] = await unsoldPlayers(owner, T, 1);

    // Not while the randomiser round is still running (allowed once it is done).
    expect((await cmd(owner, T, 'round_start')).status).toBe(200);
    expect((await cmd(owner, T, 'reveal_start')).body.code).toBe('wrong_phase');
    expect((await cmd(owner, T, 'remove_player', { player_id: u })).status).toBe(200);
    expect((await cmd(owner, T, 'round_end')).status).toBe(200);

    // Admin only, ring empty, valid order.
    expect((await cmd(a.captain, T, 'reveal_start')).status).toBe(403);
    const lot = (await addPlayer(owner, T)).id;
    expect((await cmd(owner, T, 'nominate', { player_id: lot })).status).toBe(200);
    expect((await cmd(owner, T, 'reveal_start')).body.code).toBe('ring_busy');
    expect((await cmd(owner, T, 'unsold', { player_id: lot })).status).toBe(200);
    expect((await cmd(owner, T, 'reveal_start', { order: 'abc' })).status).toBe(400);
    const dup = await cmd(owner, T, 'reveal_start', { order: [a.team.id, a.team.id] });
    expect([dup.status, dup.body.code]).toEqual([400, 'invalid_order']);
    const foreign = await cmd(owner, T, 'reveal_start', { order: [a.team.id, 'not-a-team'] });
    expect([foreign.status, foreign.body.code]).toEqual([400, 'invalid_order']);

    // Default order: every team, fair random.
    const start = await cmd(owner, T, 'reveal_start');
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect([...start.body.state!.order].sort()).toEqual([a.team.id, b.team.id, c.team.id].sort());
    expect(start.body.state).toMatchObject({ kind: 'squad_reveal', index: 0 });
    const live = await auctionOf(owner, T);
    expect(live.phase).toBe('squad_reveal');
    expect(live.phase_state).toMatchObject({ kind: 'squad_reveal', index: 0, step_at: start.body.state!.step_at });

    for (const [op, body] of [
      ['reveal_start', {}],
      ['round_start', {}],
      ['nominate', { player_id: lot }],
      ['requeue', {}],
    ] as const) {
      const r = await cmd(owner, T, op, body);
      expect([op, r.status, r.body.code]).toEqual([op, 409, 'wrong_phase']);
    }

    expect((await cmd(a.captain, T, 'reveal_goto', { index: 1 })).status).toBe(403);
    const g1 = await cmd(owner, T, 'reveal_goto', { index: 1 });
    expect(g1.body.state).toMatchObject({ index: 1, order: start.body.state!.order });
    await sleep(20);
    const replay = await cmd(owner, T, 'reveal_goto', { index: 1 });
    expect(replay.body.state!.index).toBe(1);
    expect(Date.parse(replay.body.state!.step_at)).toBeGreaterThan(Date.parse(g1.body.state!.step_at));
    expect((await cmd(owner, T, 'reveal_goto', { index: 3 })).body.code).toBe('invalid_index');
    expect((await cmd(owner, T, 'reveal_goto', { index: -1 })).status).toBe(400);
    expect((await cmd(owner, T, 'reveal_goto', {})).status).toBe(400);
    expect(((await auctionOf(owner, T)).phase_state as SquadRevealState).index).toBe(1);

    expect((await cmd(b.captain, T, 'reveal_end')).status).toBe(403);
    expect((await cmd(owner, T, 'reveal_end')).status).toBe(200);
    const done = await auctionOf(owner, T);
    expect(done.phase).toBe('done');
    expect(done.phase_state).toBeNull();
    expect((await cmd(owner, T, 'nominate', { player_id: lot })).body.code).toBe('wrong_phase');
    expect((await cmd(owner, T, 'reveal_end')).body.code).toBe('wrong_phase');

    // The reveal can run again from done, in a chosen order.
    const again = await cmd(owner, T, 'reveal_start', { order: [c.team.id, a.team.id] });
    expect(again.body.state).toMatchObject({ order: [c.team.id, a.team.id], index: 0 });
    expect((await cmd(owner, T, 'reveal_end')).status).toBe(200);
    // The admin's way back from done to the live auction.
    expect((await cmd(owner, T, 'round_end')).status).toBe(200);
    expect((await auctionOf(owner, T)).phase).toBe('auction');
    expect((await cmd(owner, T, 'round_end')).body.code).toBe('wrong_phase');
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
  });
});
