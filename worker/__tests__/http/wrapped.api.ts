/**
 * Auction Wrapped (GET /api/tournaments/:id/wrapped): stats of a real auction run through the API,
 * the auction's visibility rules (public: anyone; private: members only; unknown: 404) and the
 * cache headers (public: 60 s, private: no-store). The auction ends `completed` so it never counts
 * against the platform's live-auction cap.
 */
import { describe, expect, it } from 'vitest';
import type { WrappedStats } from '../../../src/features/auction/wrapped/contract';
import { addPlayer, addTeamWithCaptain, anon, createTournament, signUp, type Client } from './harness';

const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) =>
  c.post<Record<string, unknown> & { code?: string }>(`/api/tournaments/${T}/auction/${op}`, body);

describe('GET /api/tournaments/:id/wrapped', () => {
  it('computes the stats of a finished auction, with the auction visibility and cache headers', async () => {
    const owner = await signUp('wrapped');
    // Private while it runs (private answers are never cached), public once it is over.
    const bundle = await createTournament(owner, { is_public: false });
    const T = bundle.tournament.id;
    const inc = bundle.settings.bid_increment;
    const a = await addTeamWithCaptain(owner, T, 'Wrapped A');
    const b = await addTeamWithCaptain(owner, T, 'Wrapped B');
    const [p1, p2, p3] = [await addPlayer(owner, T, 'Wrap One'), await addPlayer(owner, T, 'Wrap Two'), await addPlayer(owner, T, 'Wrap Three')];

    // Before any sale: an empty story (no stats invented). Strangers: 404 like the auction reads.
    expect((await anon().get(`/api/tournaments/${T}/wrapped`)).status).toBe(404);
    const empty = await owner.get<WrappedStats>(`/api/tournaments/${T}/wrapped`);
    expect(empty.headers.get('cache-control')).toBe('private, no-store');
    expect(empty.status).toBe(200);
    expect(empty.body.totals.playersSold).toBe(0);
    expect(empty.body.topSigning).toBeNull();
    expect(empty.body.finished).toBe(false);

    try {
      const bid = (c: Client, team: string, player: string, amount: number) =>
        c.post(`/api/tournaments/${T}/auction/bid`, { player_id: player, team_id: team, amount });

      // Lot 1: A, B, A -> A buys p1 at start + 2 inc
      const n1 = await cmd(owner, T, 'nominate', { player_id: p1.id });
      expect(n1.status, JSON.stringify(n1.body)).toBe(200);
      const s1 = Number(n1.body.starting_bid);
      expect((await bid(a.captain, a.team.id, p1.id, s1)).status).toBe(200);
      expect((await bid(b.captain, b.team.id, p1.id, s1 + inc)).status).toBe(200);
      expect((await bid(a.captain, a.team.id, p1.id, s1 + 3 * inc)).status).toBe(200);
      expect((await cmd(owner, T, 'sell', { player_id: p1.id })).status).toBe(200);

      // Lot 2: B alone -> B buys p2 at the start price
      const n2 = await cmd(owner, T, 'nominate', { player_id: p2.id });
      const s2 = Number(n2.body.starting_bid);
      expect((await bid(b.captain, b.team.id, p2.id, s2)).status).toBe(200);
      expect((await cmd(owner, T, 'sell', { player_id: p2.id })).status).toBe(200);

      // Lot 3: no bids -> unsold
      expect((await cmd(owner, T, 'nominate', { player_id: p3.id })).status).toBe(200);
      expect((await cmd(owner, T, 'unsold', { player_id: p3.id })).status).toBe(200);
    } finally {
      expect((await cmd(owner, T, 'status', { status: 'completed' })).status).toBe(200);
    }

    // Anyone reads a public tournament's Wrapped; cached for a minute.
    expect((await owner.patch(`/api/tournaments/${T}`, { is_public: true })).status).toBe(200);
    const pub = await anon().get<WrappedStats>(`/api/tournaments/${T}/wrapped`);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(pub.headers.get('cache-control')).toBe('public, max-age=60');
    const w = pub.body;
    const s1 = w.topSigning!.price - 3 * inc;
    expect(w.tournament).toMatchObject({ id: T, slug: bundle.tournament.slug, name: bundle.tournament.name });
    expect(w.finished).toBe(true);
    expect(w.totals).toMatchObject({ playersSold: 2, randomised: 0, unsold: 1, bids: 4 });
    expect(w.totals.spent).toBe(w.topSigning!.price + w.bargain!.price);
    expect(w.topSigning).toMatchObject({ player: { id: p1.id, name: 'Wrap One' }, team: { id: a.team.id }, bids: 3 });
    expect(w.bargain).toMatchObject({ player: { id: p2.id }, team: { id: b.team.id } });
    expect(w.mostCompetitive).toMatchObject({ player: { id: p1.id }, bids: 3, clubs: 2, startPrice: s1, price: s1 + 3 * inc, team: { id: a.team.id } });
    expect(w.mostActive).toMatchObject({ bids: 2 });
    expect(w.rivalry).toMatchObject({ lots: 1, bidsBetween: 3 });
    expect([w.rivalry!.a.id, w.rivalry!.b.id].sort()).toEqual([a.team.id, b.team.id].sort());
    expect(w.biggestJump).toMatchObject({ player: { id: p1.id }, team: { id: a.team.id }, from: s1 + inc, to: s1 + 3 * inc });
    expect(w.longestLot?.player.id).toBe(p1.id);
    expect(w.quickestSale).not.toBeNull();
    expect(w.squads.map(s => s.team.id)).toEqual([a.team.id, b.team.id]);
    expect(w.squads.reduce((n, s) => n + s.spent, 0)).toBe(w.totals.spent);
    expect(w.biggestSpender).toMatchObject({ team: { id: a.team.id }, signings: 1 });
    expect(JSON.stringify(w)).not.toMatch(/rating|email|phone/i);

    // Private again: members only, never cached (the visibility check runs before the edge cache).
    expect((await owner.patch(`/api/tournaments/${T}`, { is_public: false })).status).toBe(200);
    expect((await anon().get(`/api/tournaments/${T}/wrapped`)).status).toBe(404);
    expect((await anon().get(`/api/tournaments/${T}/auction`)).status).toBe(404);
    const stranger = await signUp('wrapped-stranger');
    expect((await stranger.get(`/api/tournaments/${T}/wrapped`)).status).toBe(404);
    const mine = await owner.get<WrappedStats>(`/api/tournaments/${T}/wrapped`);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    expect(mine.body.totals.playersSold).toBe(2);
    const cap = await a.captain.get<WrappedStats>(`/api/tournaments/${T}/wrapped`);
    expect(cap.status).toBe(200);
  });

  it('404 for an unknown tournament', async () => {
    const r = await anon().get(`/api/tournaments/${crypto.randomUUID()}/wrapped`);
    expect(r.status).toBe(404);
  });
});
