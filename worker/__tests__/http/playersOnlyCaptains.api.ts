/**
 * Migration 0021 on the local D1 (wrangler), then the Worker on what it produced
 * (docs/design/CAPTAIN_AS_PLAYER.md). globalSetup built this database the way production got there:
 * 0001-0020, production-shaped rows in the 0020 shape (two 8-team cups whose captains have open
 * sign-in links and sessions, bids by captains, a former captain sold to another team, a former
 * captain on no team, a referee, a player login; worker/__tests__/captainFixture.ts), the 0020
 * backfill, the 0021 preflight, `wrangler d1 migrations apply` (0021), then the 0021 checks.
 *
 * Here: what the preflight and checks printed, then the captains' OLD links against the new Worker:
 * they sign in as captains of their team (the flag), see their squad's phones, bid; the bid history
 * is intact and named after the players; a former captain's link signs them in as a player; the
 * player login made before 0021 still works.
 */
import { describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import type { Bid, Player, Team } from '../../../src/types/database.types';
import type { SessionPayload } from '../../../src/types/tenancy';
import { CUP_CAPTAINS, PHONES } from '../captainFixture';
import { Client, anon, login } from './harness';

const prod = inject('apiProduction');
const migration = inject('apiMigration0021');
const fx = prod.fx;

type Row = Record<string, unknown>;

/** Signs in with a sign-in link token; the answer (with `redirect`) and the client. */
async function signIn(token: string): Promise<{ client: Client; body: SessionPayload & { redirect: string } }> {
  const client = new Client();
  const r = await client.post<SessionPayload & { redirect: string }>('/api/auth/invite', { token });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { client, body: r.body };
}
const token = (name: string) => {
  const t = fx.captainLinks[name]?.token;
  if (!t) throw new Error(`no token for ${name}`);
  return t;
};

describe('0021 on the local D1', () => {
  it('was applied by wrangler after 0020', () => {
    expect(migration.applied).toMatch(/0021_players_only_captains\.sql/);
  });

  it('preflight and checks: same totals, every problem list empty, the new schema', () => {
    const [prePerT, preTotals, unlinked, , former, logins, bidsNoPerson] = migration.preflight;
    expect([unlinked, former, bidsNoPerson]).toEqual([[], [], []]);
    expect(logins.map(r => [r.will, r.player])).toEqual([['3d_login_becomes_account', 'FC Barca squad 2']]);
    const [perT, totals, fks, schema, noSquad, twoCaptains, orphans, personProfile, refPlayer, badProfile, noCaptain, noAccount, noPerson, fkCheck] = migration.checks;
    const ours = (rows: Row[]) =>
      rows.filter(r => ['spacebar-cup', 'bar-cup', 'edge-cup'].includes(String(r.tournament))).map(r => ({ ...r, players: undefined, squad_rows: undefined, teams_with_captain: undefined }));
    expect(ours(perT)).toEqual(ours(prePerT));
    expect(Object.fromEntries(perT.map(r => [r.tournament, r.teams_with_captain]))).toMatchObject({ 'spacebar-cup': 8, 'bar-cup': 8, 'edge-cup': 3 });
    expect({ ...totals[0], captain_profiles: 0, player_logins: 0 }).toEqual({ ...preTotals[0], captain_profiles: 0, player_logins: 0 });
    expect(fks).toEqual([
      { table: 'bids', column: 'captain_user_id', refers_to: 'auth_users' },
      { table: 'players', column: 'user_id', refers_to: 'auth_users' },
    ]);
    expect(schema[0]).toMatchObject({ teams_captain_column: 0, player_accounts_table: 0, profile_captain_columns: 0 });
    expect(String(schema[0].triggers).split(' ')).toHaveLength(5);
    expect([noSquad, twoCaptains, orphans, personProfile, refPlayer, badProfile, noAccount, noPerson, fkCheck]).toEqual([[], [], [], [], [], [], [], [], []]);
    expect(noCaptain.map(r => r.team)).toEqual(['Edge Four']);
  });
});

describe("a captain's link from before 0021", () => {
  it('signs in as the captain of their team: the player behind it, the team from the flag', async () => {
    const { body } = await signIn(token('Mohammed Shan'));
    expect(body.redirect).toBe('/t/spacebar-cup/captain/squad');
    expect(body.profile).toMatchObject({ id: fx.captains['Mohammed Shan'], role: 'captain', display_name: 'Mohammed Shan', tournament_id: prod.cup.id });
    expect(body.captainTeam?.name).toBe('AJAX Thrikkakara');
    expect(body.captainTournament).toMatchObject({ id: prod.cup.id, slug: 'spacebar-cup' });
    expect(body.player).toMatchObject({ full_name: 'Mohammed Shan', team_id: fx.teams['AJAX Thrikkakara'] });
    expect(body.memberships).toEqual([]);
  });

  it('every cup captain of both cups still signs in as captain (the open session too)', async () => {
    for (const c of [...CUP_CAPTAINS.map(r => r.captain), ...CUP_CAPTAINS.map(r => `${r.captain} B`)]) {
      const { body } = await signIn(token(c));
      expect(body.profile?.role, c).toBe('captain');
      expect(body.captainTeam?.id, c).toBe(fx.teams[CUP_CAPTAINS.find(r => c.startsWith(r.captain))!.team + (c.endsWith(' B') ? ' B' : '')]);
    }
  });

  it("sees its own squad's phones, not the other teams'", async () => {
    const { client } = await signIn(token('Arun Baby'));
    const teams = (await client.get<Team[]>(`/api/tournaments/${prod.cup.id}/teams`)).body;
    const own = teams.find(t => t.id === fx.teams['FC Barca'])!;
    const arun = own.members!.find(m => m.player?.full_name === 'arun baby')!;
    expect(arun.player!.phone).toBe(PHONES.arunPlayer);
    const other = teams.find(t => t.id === fx.teams['AJAX Thrikkakara'])!;
    expect(other.members!.every(m => !('phone' in (m.player ?? {})))).toBe(true);
    // The derived captain of each team is the flagged player.
    expect(own).toMatchObject({ captain_user_id: fx.captains['Arun Baby'], captain_player_id: arun.player_id });
    // The players list too: own squad only.
    const players = (await client.get<Player[]>(`/api/tournaments/${prod.cup.id}/players`)).body;
    expect(players.find(p => p.full_name === 'Mohammed Shan')).not.toHaveProperty('phone');
    expect(players.find(p => p.full_name === 'arun baby')!.phone).toBe(PHONES.arunPlayer);
  });

  it('can bid for their team, and only theirs', async () => {
    const owner = await login(prod.owner);
    const T = prod.bar.id;
    const pool = await owner.post<Player>('/api/players', { tournament_id: T, full_name: 'Bar Pool One', position: 'MID' });
    expect(pool.status, JSON.stringify(pool.body)).toBe(201);
    expect((await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'active' })).status).toBe(200);
    const nom = await owner.post<{ starting_bid: number }>(`/api/tournaments/${T}/auction/nominate`, { player_id: pool.body.id });
    expect(nom.status, JSON.stringify(nom.body)).toBe(200);
    const { client: kiran } = await signIn(token('Kiran B'));
    const mine = fx.teams['Fc Kaattaadi B'];
    const bid = await kiran.post<{ success: boolean }>(`/api/tournaments/${T}/auction/bid`, { player_id: pool.body.id, team_id: mine, amount: nom.body.starting_bid });
    expect(bid.status, JSON.stringify(bid.body)).toBe(200);
    const theirs = await kiran.post<{ code: string }>(`/api/tournaments/${T}/auction/bid`, { player_id: pool.body.id, team_id: fx.teams['Switch FC B'], amount: nom.body.starting_bid + 50 });
    expect([theirs.status, theirs.body.code]).toEqual([403, 'not_team_captain']);
    const auction = (await owner.get<{ id: string }>(`/api/tournaments/${T}/auction`)).body;
    const bids = (await owner.get<Bid[]>(`/api/auctions/${auction.id}/bids?limit=200`)).body;
    expect(bids[0]).toMatchObject({ team_id: mine, captain_user_id: fx.captains['Kiran B'], captain: { display_name: 'Kiran B' } });
    expect((await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'paused' })).status).toBe(200);
  });

  it('bid history is intact: every bid, its account, named after the captain player', async () => {
    const owner = await login(prod.owner);
    const auction = (await owner.get<{ id: string }>(`/api/tournaments/${prod.cup.id}/auction`)).body;
    const bids = (await owner.get<Bid[]>(`/api/auctions/${auction.id}/bids?limit=200`)).body;
    expect(bids).toHaveLength(17);
    const byTeam = new Map(CUP_CAPTAINS.map(r => [fx.teams[r.team], r]));
    for (const b of bids) {
      const row = byTeam.get(b.team_id)!;
      // Rahul's sale was bid by Switch FC's captain.
      expect(b.captain_user_id).toBe(fx.captains[row.captain]);
      expect(b.captain?.display_name?.trim().toLowerCase()).toBe(row.player.trim().toLowerCase());
    }
  });
});

describe('other links from before 0021', () => {
  it("a former captain's link signs them in as a player: their page, no captain rights", async () => {
    const { client, body } = await signIn(token('Rahul Raj K'));
    expect(body.redirect).toBe('/t/spacebar-cup/me');
    expect(body.profile).toBeNull();
    expect(body.player).toMatchObject({ full_name: 'Rahul Raj K', team_id: fx.teams['Switch FC'] });
    // No phones (not a captain any more), no bidding.
    const teams = (await client.get<Team[]>(`/api/tournaments/${prod.cup.id}/teams`)).body;
    expect(teams.flatMap(t => t.members ?? []).every(m => !('phone' in (m.player ?? {})))).toBe(true);
    const r = await client.post(`/api/tournaments/${prod.bar.id}/auction/bid`, { player_id: fx.players['Pool 1'], team_id: fx.teams['Switch FC'], amount: 50 });
    expect(r.status).toBe(403);
    const aiwin = await signIn(token('Aiwin Manuel Benny'));
    expect(aiwin.body.player).toMatchObject({ full_name: 'Aiwin Manuel Benny', team_id: null });
  });

  it("a player login made before 0021 (0019 player_accounts) still signs the player in", async () => {
    const t = fx.matchday!.squadToken!;
    const { body } = await signIn(t);
    expect(body.redirect).toBe('/t/spacebar-cup/me');
    expect(body.profile).toBeNull();
    expect(body.player).toMatchObject({ full_name: 'FC Barca squad 2', team_id: fx.teams['FC Barca'] });
  });

  it('the Players page lists those accounts: captains as captain, others as player', async () => {
    const owner = await login(prod.owner);
    const links = (await owner.get<{ player_id: string; kind: string }[]>(`/api/admin/player-links?tournament_id=${prod.cup.id}`)).body;
    const kinds = new Map(links.map(l => [l.player_id, l.kind]));
    expect(kinds.get(fx.players['FC Barca squad 2'])).toBe('player');
    expect(kinds.get(fx.players['Mohammed Shan'])).toBe('captain');
    const captains = (await owner.get<{ display_name: string; team_name: string; invite: { state: string } | null }[]>(`/api/admin/captains?tournament_id=${prod.cup.id}`)).body;
    expect(captains).toHaveLength(8);
    expect(captains.every(c => c.invite?.state === 'active')).toBe(true);
    expect((await anon().get(`/api/admin/captains?tournament_id=${prod.cup.id}`)).status).toBe(401);
  });
});
