/**
 * Auction replay (GET /api/tournaments/:id/replay): the timeline of a real auction run through the
 * API (lots, every bid, results, an undone sale that was re-auctioned), the auction's visibility
 * (public: anyone; private: members only; unknown: 404) and the cache headers (completed: a day
 * at the edge; running: 30 s; private: no-store). The auction ends `completed` so it never counts
 * against the platform's live-auction cap.
 */
import { describe, expect, it } from 'vitest';
import type { ReplayTimeline } from '../../../src/lib/auction/replay';
import { addPlayer, addTeamWithCaptain, anon, createTournament, signUp, type Client } from './harness';

const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) =>
  c.post<Record<string, unknown> & { code?: string }>(`/api/tournaments/${T}/auction/${op}`, body);

describe('GET /api/tournaments/:id/replay', () => {
  it('replays a finished auction with every bid, an undone sale and an unsold lot, with the auction visibility and cache headers', async () => {
    const owner = await signUp('replay');
    const bundle = await createTournament(owner, { is_public: false });
    const T = bundle.tournament.id;
    const inc = bundle.settings.bid_increment;
    const a = await addTeamWithCaptain(owner, T, 'Replay A');
    const b = await addTeamWithCaptain(owner, T, 'Replay B');
    const [p1, p2, p3] = [await addPlayer(owner, T, 'Replay One'), await addPlayer(owner, T, 'Replay Two'), await addPlayer(owner, T, 'Replay Three')];

    // Strangers: 404 like the auction reads. Before any lot: an empty timeline.
    expect((await anon().get(`/api/tournaments/${T}/replay`)).status).toBe(404);
    const empty = await owner.get<ReplayTimeline>(`/api/tournaments/${T}/replay`);
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.headers.get('cache-control')).toBe('private, no-store');
    expect(empty.body.lots).toEqual([]);
    expect(empty.body.auction.finished).toBe(false);

    let s1 = 0;
    try {
      const bid = (c: Client, team: string, player: string, amount: number) =>
        c.post(`/api/tournaments/${T}/auction/bid`, { player_id: player, team_id: team, amount });

      // Lot 1: A, B -> B buys p1; the sale is undone.
      const n1 = await cmd(owner, T, 'nominate', { player_id: p1.id });
      expect(n1.status, JSON.stringify(n1.body)).toBe(200);
      s1 = Number(n1.body.starting_bid);
      expect((await bid(a.captain, a.team.id, p1.id, s1)).status).toBe(200);
      expect((await bid(b.captain, b.team.id, p1.id, s1 + inc)).status).toBe(200);
      expect((await cmd(owner, T, 'sell', { player_id: p1.id })).status).toBe(200);
      const undo = await cmd(owner, T, 'undo_sale', { player_id: p1.id });
      expect(undo.status, JSON.stringify(undo.body)).toBe(200);

      // Lot 2: p2, no bids -> unsold
      expect((await cmd(owner, T, 'nominate', { player_id: p2.id })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: p2.id })).status).toBe(200);

      // Lot 3: p1 back in the ring, A alone -> A buys p1 at the start price
      const n3 = await cmd(owner, T, 'nominate', { player_id: p1.id });
      expect(n3.status, JSON.stringify(n3.body)).toBe(200);
      expect((await bid(a.captain, a.team.id, p1.id, Number(n3.body.starting_bid))).status).toBe(200);
      expect((await cmd(owner, T, 'sell', { player_id: p1.id })).status).toBe(200);

    } finally {
      expect((await cmd(owner, T, 'status', { status: 'completed' })).status).toBe(200);
    }

    // Members read the private replay, never cached.
    const mine = await owner.get<ReplayTimeline>(`/api/tournaments/${T}/replay`);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    const cap = await b.captain.get<ReplayTimeline>(`/api/tournaments/${T}/replay`);
    expect(cap.status).toBe(200);
    const stranger = await signUp('replay-stranger');
    expect((await stranger.get(`/api/tournaments/${T}/replay`)).status).toBe(404);

    const tl = mine.body;
    expect(tl.version).toBe(1);
    expect(tl.tournament).toMatchObject({ id: T, slug: bundle.tournament.slug, name: bundle.tournament.name });
    expect(tl.auction).toMatchObject({ status: 'completed', finished: true });
    expect(tl.settings.timer_seconds).toBeGreaterThan(0);
    expect(tl.settings.bid_reset_seconds).toBeGreaterThan(0);

    // Lots: the undone sale, the unsold lot, the re-auction
    expect(tl.lots.map(l => [l.n, l.player_id, l.outcome, l.team_id, l.bids])).toEqual([
      [1, p1.id, 'undone', b.team.id, 2],
      [2, p2.id, 'unsold', null, 0],
      [3, p1.id, 'sold', a.team.id, 1],
    ]);
    expect(tl.lots[0].price).toBe(s1 + inc);
    // Every bid, in order, with the results
    expect(tl.events.filter(e => e.type === 'bid').map(e => (e.type === 'bid' ? [e.team_id, e.amount] : null))).toEqual([
      [a.team.id, s1],
      [b.team.id, s1 + inc],
      [a.team.id, tl.lots[2].price],
    ]);
    const kinds = tl.events.map(e => e.type);
    expect(kinds.filter(k => k === 'sold')).toHaveLength(2);
    expect(kinds).toContain('undo');
    expect(kinds).toContain('unsold');
    expect(kinds[kinds.length - 1]).toBe('end');
    const times = tl.events.map(e => e.t);
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    // Teams with purse, squads' players, the catalogue
    expect(tl.teams.map(t => t.id).sort()).toEqual([a.team.id, b.team.id].sort());
    expect(tl.teams.every(t => t.allocated_tokens != null)).toBe(true);
    expect(tl.players.map(p => p.id)).toEqual(expect.arrayContaining([p1.id, p2.id, p3.id]));
    expect(tl.catalogue.find(r => r.player_id === p3.id)?.status).toBe('upcoming');
    expect(JSON.stringify(tl)).not.toMatch(/email|phone|rating/i);

    // Public once it is over: anyone, cached a day at the edge.
    expect((await owner.patch(`/api/tournaments/${T}`, { is_public: true })).status).toBe(200);
    const pub = await anon().get<ReplayTimeline>(`/api/tournaments/${T}/replay`);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(pub.headers.get('cache-control')).toBe('public, max-age=600, s-maxage=86400');
    expect(pub.body.lots).toHaveLength(3);
  });

  it('a public auction that is not over is cached for 30 s only', async () => {
    const owner = await signUp('replay-live');
    const bundle = await createTournament(owner, { is_public: true });
    const r = await anon().get<ReplayTimeline>(`/api/tournaments/${bundle.tournament.id}/replay`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.headers.get('cache-control')).toBe('public, max-age=30');
    expect(r.body.auction.finished).toBe(false);
    expect(r.body.lots).toEqual([]);
  });

  it('404 for an unknown tournament', async () => {
    const r = await anon().get(`/api/tournaments/${crypto.randomUUID()}/replay`);
    expect(r.status).toBe(404);
  });
});
