/**
 * Auction automation (auto sell / auto draw, run by the AuctionRoom's alarm with no screen open),
 * the 20 s / 15 s bid clock, and the unsold-player tools (back to auction, randomiser).
 * Real timers: these tests wait for the alarm, so they use the shortest clocks allowed.
 */
import { describe, expect, it } from 'vitest';
import type { Auction, AuctionPlayer, Team, TeamMember, TeamWallet } from '../../../src/types/database.types';
import { addPlayer, addTeamWithCaptain, createTournament, signUp, type Client } from './harness';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

const auctionOf = async (c: Client, T: string) => (await c.get<Auction>(`/api/tournaments/${T}/auction`)).body;
const poolOf = async (c: Client, T: string) => (await c.get<AuctionPlayer[]>(`/api/tournaments/${T}/auction-players`)).body;
type TeamFull = Team & { members?: TeamMember[]; wallet?: TeamWallet };
const teamsOf = async (c: Client, T: string): Promise<TeamFull[]> => {
  const r = await c.get<TeamFull[] | { teams: TeamFull[] }>(`/api/tournaments/${T}/teams`);
  return Array.isArray(r.body) ? r.body : r.body.teams;
};
const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) => c.post<Record<string, unknown>>(`/api/tournaments/${T}/auction/${op}`, body);

async function setup(label: string, players = 3) {
  const owner = await signUp(label);
  const T = (await createTournament(owner)).tournament.id;
  // Shortest clocks: 10 s to open, 5 s after a bid.
  expect((await owner.patch(`/api/tournaments/${T}/settings`, { timer_seconds: 10, bid_reset_seconds: 5 })).status).toBe(200);
  const a = await addTeamWithCaptain(owner, T, 'Auto A');
  const b = await addTeamWithCaptain(owner, T, 'Auto B');
  const ids: string[] = [];
  for (let i = 0; i < players; i++) ids.push((await addPlayer(owner, T)).id);
  return { owner, T, a, b, ids };
}

describe('bid clock settings', () => {
  it('saves the opening and after-bid clocks; new tournaments open at 20 s and reset to 15 s', async () => {
    const owner = await signUp('clock');
    const T = (await createTournament(owner)).tournament.id;
    const fresh = await auctionOf(owner, T);
    expect(fresh.timer_seconds).toBe(20);
    expect(fresh.bid_reset_seconds).toBe(15);
    expect(fresh.auto_sell).toBe(false);
    expect(fresh.auto_draw).toBe(false);
    expect((await owner.patch(`/api/tournaments/${T}/settings`, { bid_reset_seconds: 12 })).status).toBe(200);
    expect((await auctionOf(owner, T)).bid_reset_seconds).toBe(12);
    expect((await owner.patch(`/api/tournaments/${T}/settings`, { bid_reset_seconds: 2 })).status).toBe(400);
  });
});

describe('auto sell and auto draw', () => {
  it('sells to the leader when the after-bid clock runs out, then draws the next player on its own', async () => {
    const { owner, T, a, ids } = await setup('auto', 3);
    const on = await cmd(owner, T, 'automation', { auto_sell: true, auto_draw: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body).toMatchObject({ auto_sell: true, auto_draw: true });

    const nom = await cmd(owner, T, 'nominate', { random: true });
    expect(nom.status).toBe(200);
    const first = String(nom.body.player_id);
    const bid = await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: first, team_id: a.team.id, amount: Number(nom.body.starting_bid) });
    expect(bid.status).toBe(200);
    const bidAt = Date.now();

    // Sold by the room ~5 s after the bid (the after-bid clock), well before the 10 s opening clock.
    await waitFor('auto sale', async () => (await poolOf(owner, T)).find(p => p.player_id === first && p.status === 'sold'), 12_000);
    const soldAfter = Date.now() - bidAt;
    expect(soldAfter).toBeGreaterThan(4_500);
    expect(soldAfter).toBeLessThan(9_000);
    const pool = await poolOf(owner, T);
    expect(pool.find(p => p.player_id === first)).toMatchObject({ winning_team_id: a.team.id, final_price: Number(nom.body.starting_bid) });

    // ~8 s later the next player is drawn without anyone pressing anything.
    const next = await waitFor('auto draw', async () => {
      const au = await auctionOf(owner, T);
      return au.current_player_id && au.current_player_id !== first ? au.current_player_id : null;
    }, 15_000);
    expect(ids).toContain(next);

    // No bids on this one: the room marks it unsold when the 10 s opening clock runs out.
    await waitFor('auto unsold', async () => (await poolOf(owner, T)).find(p => p.player_id === next && p.status === 'unsold'), 15_000);

    // Leave nothing running: automation off, auction paused.
    expect((await cmd(owner, T, 'automation', { auto_sell: false, auto_draw: false })).status).toBe(200);
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
  }, 60_000);

  it('does nothing while paused, and only admins may switch it', async () => {
    const { owner, T, a } = await setup('auto-pause', 1);
    expect((await cmd(owner, T, 'automation', { auto_sell: true })).status).toBe(200);
    const nom = await cmd(owner, T, 'nominate', { random: true });
    const player = String(nom.body.player_id);
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
    await sleep(11_500);
    expect((await poolOf(owner, T)).find(p => p.player_id === player)?.status).toBe('in_ring');
    expect((await a.captain.post(`/api/tournaments/${T}/auction/automation`, { auto_sell: false })).status).toBe(403);
    expect((await cmd(owner, T, 'automation', {})).status).toBe(400);
    expect((await cmd(owner, T, 'automation', { auto_sell: 'yes' })).status).toBe(400);
    expect((await cmd(owner, T, 'automation', { auto_sell: false })).status).toBe(200);
  }, 30_000);
});

describe('unsold players', () => {
  it('back to auction returns them to the pool', async () => {
    const { owner, T, ids } = await setup('requeue', 2);
    expect((await cmd(owner, T, 'requeue')).status).toBe(409);
    for (const id of ids) {
      expect((await cmd(owner, T, 'nominate', { player_id: id })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: id })).status).toBe(200);
    }
    const r = await cmd(owner, T, 'requeue');
    expect(r.status).toBe(200);
    expect(r.body.requeued).toBe(2);
    expect((await poolOf(owner, T)).every(p => p.status === 'upcoming' && !p.auctioned_at)).toBe(true);
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
  });

  it('the randomiser fills open spots evenly, free, marked as random', async () => {
    const { owner, T, a, b, ids } = await setup('randomise', 5);
    // One real sale to team A first.
    const nom = await cmd(owner, T, 'nominate', { player_id: ids[0] });
    await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: ids[0], team_id: a.team.id, amount: Number(nom.body.starting_bid) });
    expect((await cmd(owner, T, 'sell', { player_id: ids[0] })).status).toBe(200);
    for (const id of ids.slice(1)) {
      expect((await cmd(owner, T, 'nominate', { player_id: id })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: id })).status).toBe(200);
    }
    const walletsBefore = Object.fromEntries((await teamsOf(owner, T)).map(t => [t.id, t.wallet?.spent_tokens ?? 0]));

    // Ring busy: refused.
    await cmd(owner, T, 'requeue');
    expect((await cmd(owner, T, 'nominate', { player_id: ids[1] })).status).toBe(200);
    expect((await cmd(owner, T, 'randomise')).status).toBe(409);
    expect((await cmd(owner, T, 'unsold', { player_id: ids[1] })).status).toBe(200);
    for (const id of ids.slice(2)) {
      expect((await cmd(owner, T, 'nominate', { player_id: id })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: id })).status).toBe(200);
    }
    expect((await a.captain.post(`/api/tournaments/${T}/auction/randomise`, {})).status).toBe(403);

    const r = await cmd(owner, T, 'randomise');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const allocated = r.body.allocated as { player_id: string; team_id: string }[];
    expect(allocated).toHaveLength(4);
    expect(r.body.left_unsold).toBe(0);
    // A had 2 (its captain and the sale), B had 1 (its captain): 4 more makes 3 + 4 or 4 + 3...
    // evenly: B gets one first, then they alternate.
    const teams = await teamsOf(owner, T);
    const sizes = teams.map(t => t.members?.length ?? 0).sort();
    expect(sizes).toEqual([3, 4].sort());
    expect(teams.find(t => t.id === b.team.id)?.members?.length).toBeGreaterThanOrEqual(3);
    // Free: wallets unchanged; rows marked random, price 0, in reveal order.
    for (const t of teams) expect(t.wallet?.spent_tokens ?? 0).toBe(walletsBefore[t.id]);
    const pool = await poolOf(owner, T);
    const rows = pool.filter(p => p.allocation === 'random');
    expect(rows).toHaveLength(4);
    expect(rows.every(p => p.status === 'sold' && p.final_price === 0 && p.winning_team_id)).toBe(true);
    expect(pool.find(p => p.player_id === ids[0])?.allocation ?? null).toBeNull();
    const order = allocated.map(x => Date.parse(pool.find(p => p.player_id === x.player_id)!.auctioned_at!));
    expect([...order].sort((x, y) => x - y)).toEqual(order);

    // Nothing left to place.
    expect((await cmd(owner, T, 'randomise')).status).toBe(409);
    expect((await cmd(owner, T, 'status', { status: 'paused' })).status).toBe(200);
  }, 30_000);
});
