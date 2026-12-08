/**
 * Two organisers running live auctions at the same time (docs/design/MULTI_TENANT.md section
 * 8.3, part 1). No browser: sign-up, create, CSV-import endpoints, realtime sockets, and two
 * auctions driven in parallel. Asserts that sockets, bids, wallets and squads stay per tournament.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { Auction, Bid, Team } from '../../../src/types/database.types';
import type { TournamentBundle } from '../../../src/types/tenancy';
import { type Client, anon, captain, createTournament, signUp } from './harness';

interface Pushed {
  type: string;
  topic?: string;
  epoch?: string;
  seq?: number;
  snapshot?: { tournament: { id: string }; auction: Auction | null; bids: Bid[]; auctionPlayers: { player_id: string; status: string }[] };
}

/** A socket that records every message it gets. */
class Listener {
  readonly messages: Pushed[] = [];
  readonly ws: WebSocket;
  readonly open: Promise<void>;
  constructor(client: Client, tournamentId: string, readonly label: string) {
    this.ws = client.ws(`/api/realtime/${tournamentId}?topics=auction`);
    this.open = new Promise((ok, fail) => {
      this.ws.addEventListener('open', () => ok(), { once: true });
      this.ws.addEventListener('error', () => fail(new Error(`${label}: socket error`)), { once: true });
    });
    this.ws.addEventListener('message', e => {
      try {
        this.messages.push(JSON.parse(String(e.data)) as Pushed);
      } catch {
        // 'pong' and other non-JSON frames
      }
    });
  }
  snapshots() {
    return this.messages.filter(m => m.type === 'update' && m.snapshot);
  }
  async until(pred: (m: Pushed) => boolean, what: string, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.messages.some(pred)) return;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error(`${this.label}: no message where ${what} within ${ms} ms`);
  }
}

const TEAM_HEADERS = ['name', 'short_code', 'primary_color', 'secondary_color', 'captain_name', 'captain_email'];
const PLAYER_HEADERS = ['full_name', 'position', 'registration_status', 'starting_bid'];

interface Side {
  label: string;
  owner: Client;
  bundle: TournamentBundle;
  teams: { id: string; name: string }[];
  captains: { client: Client; teamId: string; userId: string }[];
  playerIds: string[];
  sockets: Listener[];
}

/** Sign up, create a public tournament, import 4 teams (each with a captain) and 8 players, sign the captains in. */
async function setUp(label: string): Promise<Side> {
  const owner = await signUp(label);
  const bundle = await createTournament(owner, {
    is_public: true,
    settings: { token_budget_per_team: 5000, min_starting_bid: 10, bid_increment: 10, max_squad_size: 10, min_squad_size: 5 },
  });
  const T = bundle.tournament.id;
  const teamRecords = ['Red', 'Blue', 'Green', 'Gold'].map((c, i) => ({
    line: i + 2,
    values: { name: `${label} ${c}`, short_code: `${c[0]}${i}`, primary_color: '#dc2626', secondary_color: '#fef2f2', captain_name: `${label} captain ${i + 1}`, captain_email: '' },
  }));
  const teams = await owner.post<{ teams: { id: string; name: string }[]; invites: { team_id: string; captain_user_id: string; url: string }[] }>(
    '/api/admin/import/teams',
    { tournament_id: T, headers: TEAM_HEADERS, records: teamRecords },
  );
  expect(teams.status, JSON.stringify(teams.body)).toBe(201);
  expect(teams.body.invites).toHaveLength(4);
  const playerRecords = Array.from({ length: 8 }, (_, i) => ({
    line: i + 2,
    values: { full_name: `${label} Player ${i + 1}`, position: ['GK', 'DEF', 'MID', 'FWD'][i % 4], registration_status: 'auction_pool', starting_bid: '' },
  }));
  const players = await owner.post<{ created: number; auction_pool: number }>('/api/admin/import/players', {
    tournament_id: T,
    headers: PLAYER_HEADERS,
    records: playerRecords,
  });
  expect(players.status, JSON.stringify(players.body)).toBe(201);
  expect(players.body.auction_pool).toBe(8);
  const captains = await Promise.all(
    teams.body.invites.map(async inv => ({ client: await captain(inv.url.split('#')[1]), teamId: inv.team_id, userId: inv.captain_user_id })),
  );
  const pool = await owner.get<{ player_id: string }[]>(`/api/tournaments/${T}/auction-players`);
  return { label, owner, bundle, teams: teams.body.teams, captains, playerIds: pool.body.map(p => p.player_id), sockets: [] };
}

const ROUNDS = 2; // players sold per tournament
const BIDS_PER_ROUND = 10; // 20 bids per tournament in total

/** One round: nominate, BIDS_PER_ROUND bids rotating through the captains, sell. Returns the sale. */
async function round(s: Side, playerId: string, startAt: number): Promise<{ teamId: string; price: number; bids: number }> {
  const T = s.bundle.tournament.id;
  const nom = await s.owner.post<{ starting_bid: number }>(`/api/tournaments/${T}/auction/nominate`, { player_id: playerId, starting_bid: startAt });
  expect(nom.status, JSON.stringify(nom.body)).toBe(200);
  let amount = nom.body.starting_bid;
  let leader = '';
  let placed = 0;
  for (let i = 0; i < BIDS_PER_ROUND; i++) {
    const cap = s.captains[i % s.captains.length];
    const r = await cap.client.post(`/api/tournaments/${T}/auction/bid`, { player_id: playerId, team_id: cap.teamId, amount });
    expect(r.status, `${s.label} bid ${i}: ${JSON.stringify(r.body)}`).toBe(200);
    leader = cap.teamId;
    placed++;
    amount += 10;
    // Let the other tournament's requests interleave with this one's.
    await new Promise(r => setImmediate(r));
  }
  const sold = await s.owner.post<{ winning_team_id: string; final_price: number }>(`/api/tournaments/${T}/auction/sell`, { player_id: playerId });
  expect(sold.status, JSON.stringify(sold.body)).toBe(200);
  expect(sold.body.winning_team_id).toBe(leader);
  return { teamId: leader, price: sold.body.final_price, bids: placed };
}

describe('two live auctions at the same time (section 8.3 part 1)', () => {
  let A: Side;
  let B: Side;

  afterAll(async () => {
    for (const s of [A, B]) {
      if (!s) continue;
      for (const l of s.sockets) l.ws.close();
      // Free the platform-wide live-auction slots for the other API test files.
      await s.owner.post(`/api/tournaments/${s.bundle.tournament.id}/auction/status`, { status: 'completed' });
    }
  });

  it('keeps sockets, bids, wallets and squads per tournament', { timeout: 120_000 }, async () => {
    [A, B] = await Promise.all([setUp('Alpha'), setUp('Bravo')]);
    expect(A.bundle.tournament.id).not.toBe(B.bundle.tournament.id);

    // Owner socket and a signed-out spectator socket on each tournament.
    for (const s of [A, B]) {
      s.sockets.push(new Listener(s.owner, s.bundle.tournament.id, `${s.label} owner`));
      s.sockets.push(new Listener(anon(), s.bundle.tournament.id, `${s.label} spectator`));
    }
    await Promise.all([...A.sockets, ...B.sockets].map(l => l.open));

    // Both auctions live, then both driven in parallel.
    const [ra, rb] = await Promise.all(
      [A, B].map(async s => {
        const T = s.bundle.tournament.id;
        expect((await s.owner.post(`/api/tournaments/${T}/auction/status`, { status: 'active' })).status).toBe(200);
        const sales = [];
        for (let i = 0; i < ROUNDS; i++) sales.push(await round(s, s.playerIds[i], 50 + i * 5));
        return sales;
      }),
    );

    // Every socket sees the final sale of its own tournament.
    for (const [s, sales] of [[A, ra], [B, rb]] as const) {
      const last = s.playerIds[ROUNDS - 1];
      for (const l of s.sockets) {
        await l.until(m => !!m.snapshot?.auctionPlayers.some(p => p.player_id === last && p.status === 'sold'), `${last} is sold`);
      }
      expect(sales.reduce((n, x) => n + x.bids, 0)).toBe(ROUNDS * BIDS_PER_ROUND);
    }

    for (const s of [A, B]) {
      const own = s.bundle.tournament.id;
      for (const l of s.sockets) {
        const snaps = l.snapshots();
        expect(snaps.length, `${l.label} got snapshots`).toBeGreaterThan(0);
        // Only its own tournament, ever.
        expect(snaps.every(m => m.snapshot!.tournament.id === own), `${l.label} only saw ${own}`).toBe(true);
        // Strictly increasing seq per room (one epoch per room instance).
        const byEpoch = new Map<string, number[]>();
        for (const m of snaps) byEpoch.set(m.epoch!, [...(byEpoch.get(m.epoch!) ?? []), m.seq!]);
        for (const seqs of byEpoch.values()) for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
        // No bid in any snapshot belongs to the other tournament.
        expect(snaps.every(m => m.snapshot!.bids.every(b => b.tournament_id === own))).toBe(true);
      }
    }

    // Data: bids, wallets and squads match each tournament's own sales.
    for (const [s, other, sales] of [[A, B, ra], [B, A, rb]] as const) {
      const T = s.bundle.tournament.id;
      const auction = (await s.owner.get<Auction>(`/api/tournaments/${T}/auction`)).body;
      const bids = (await s.owner.get<Bid[]>(`/api/auctions/${auction.id}/bids?limit=200`)).body;
      expect(bids).toHaveLength(ROUNDS * BIDS_PER_ROUND);
      expect(bids.every(b => b.tournament_id === T)).toBe(true);
      const mine = new Set(s.captains.map(c => c.userId));
      const theirs = new Set(other.captains.map(c => c.userId));
      expect(bids.every(b => mine.has(b.captain_user_id!) && !theirs.has(b.captain_user_id!))).toBe(true);
      expect(new Set(bids.map(b => b.team_id)).size).toBe(4);

      const teams = (await s.owner.get<Team[]>(`/api/tournaments/${T}/teams`)).body;
      expect(teams).toHaveLength(4);
      for (const t of teams) {
        const won = sales.filter(x => x.teamId === t.id);
        expect(t.wallet?.spent_tokens ?? 0).toBe(won.reduce((n, x) => n + x.price, 0));
        // The squad: what the team won, plus its captain (a captain is a player on the squad).
        expect((t.members ?? []).filter(m => m.assignment_type !== 'captain').map(m => m.player_id).sort()).toEqual(
          s.playerIds.slice(0, ROUNDS).filter((_, i) => sales[i].teamId === t.id).sort(),
        );
        expect((t.members ?? []).filter(m => m.assignment_type === 'captain')).toHaveLength(1);
      }
    }

    // A's captain cannot bid in B (row 17 under load); B's totals are unchanged by the attempt.
    const TB = B.bundle.tournament.id;
    const before = (await B.owner.get<Team[]>(`/api/tournaments/${TB}/teams`)).body.map(t => [t.id, t.wallet?.spent_tokens]);
    const nom = await B.owner.post(`/api/tournaments/${TB}/auction/nominate`, { player_id: B.playerIds[ROUNDS] });
    expect(nom.status).toBe(200);
    for (const teamId of [A.captains[0].teamId, B.captains[0].teamId]) {
      const r = await A.captains[0].client.post(`/api/tournaments/${TB}/auction/bid`, { player_id: B.playerIds[ROUNDS], team_id: teamId, amount: 500 });
      expect(r.status).toBe(403);
    }
    const auctionB = (await B.owner.get<Auction>(`/api/tournaments/${TB}/auction`)).body;
    expect(auctionB.current_bidder_team_id).toBeNull();
    expect(auctionB.bid_count).toBe(0);
    expect((await B.owner.get<Team[]>(`/api/tournaments/${TB}/teams`)).body.map(t => [t.id, t.wallet?.spent_tokens])).toEqual(before);
    expect((await B.owner.get<Bid[]>(`/api/auctions/${auctionB.id}/bids?limit=200`)).body).toHaveLength(ROUNDS * BIDS_PER_ROUND);
  });
});
