/**
 * A captain is a player, and only a player (0021, docs/design/CAPTAIN_AS_PLAYER.md) through the
 * Worker (the migration itself: playersOnlyCaptains.api.ts):
 *   - make captain / change captain (POST /api/players/:id/captain) and the Teams page's PATCH;
 *   - create captain by name (POST /api/admin/captains) linking or adding the player;
 *   - one captain per team, one number per captain, privacy, duplicate, CSV import.
 */
import { describe, expect, it } from 'vitest';
import type { Player, Profile, Team } from '../../../src/types/database.types';
import type { TournamentBundle } from '../../../src/types/tenancy';
import type { PlayerSession } from '../../../src/types/tenancy';
import { Client, addPlayer, anon, captain, createTournament, signUp, type ApiResult } from './harness';
import { lit, sql } from './localD1';

type CaptainItem = { id: string; display_name: string; phone: string | null; player_id: string | null; team_id: string | null; invite: { state: string } | null };
type Made = { captain_user_id: string; player_id: string; team_id: string; team_name: string; created_account: boolean; previous_captain_user_id: string | null };
type Link = { captain_user_id: string; player_id?: string | null; display_name: string; url: string };
type Me = { profile: (Profile & { player_id?: string | null }) | null; captainTeam: Team | null; player?: PlayerSession | null };
type ErrorBody = { error: string; code: string };

const tokenOf = (url: string) => url.split('#')[1] ?? '';
const ok = <T,>(r: ApiResult<T>, status = 200): T => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};

async function owned() {
  const owner = await signUp(`cap-player-${crypto.randomUUID().slice(0, 6)}`);
  const bundle = await createTournament(owner);
  return { owner, T: bundle.tournament.id, slug: bundle.tournament.slug };
}

const players = async (c: Client, T: string) => ok(await c.get<Player[]>(`/api/tournaments/${T}/players`));
const teamOf = async (c: Client, teamId: string) => ok(await c.get<Team>(`/api/teams/${teamId}`));
const captainsOf = async (c: Client, T: string) => ok(await c.get<CaptainItem[]>(`/api/admin/captains?tournament_id=${T}`));

/** A team with pre-registered squad players. */
async function teamWithSquad(owner: Client, T: string, name: string, squad: string[]) {
  const team = ok(await owner.post<Team>('/api/teams', { tournament_id: T, name }), 201);
  const ids: string[] = [];
  for (const full_name of squad) {
    const p = ok(await owner.post<Player>('/api/players', { tournament_id: T, full_name, position: 'MID', registration_status: 'pre_registered', team_id: team.id }), 201);
    ids.push(p.id);
  }
  return { team, ids };
}

describe('make captain / change captain', () => {
  it('a squad player becomes captain; changing captain keeps the old account, its link and session, and re-uses it later', async () => {
    const { owner, T, slug } = await owned();
    const { team, ids } = await teamWithSquad(owner, T, 'Kaattaadi', ['Jasim', 'Kiran', 'Rahul']);
    const [jasim, kiran] = ids;

    const first = ok(await owner.post<Made>(`/api/players/${jasim}/captain`, {}));
    expect(first).toMatchObject({ player_id: jasim, team_id: team.id, created_account: true, previous_captain_user_id: null });
    expect((await teamOf(owner, team.id)).captain_user_id).toBe(first.captain_user_id);
    let ps = await players(owner, T);
    expect(ps.filter(p => p.is_captain).map(p => p.id)).toEqual([jasim]);
    expect(ps.find(p => p.id === jasim)?.user_id).toBe(first.captain_user_id);
    expect((await captainsOf(owner, T)).find(c => c.id === first.captain_user_id)).toMatchObject({ display_name: 'Jasim', player_id: jasim, team_id: team.id, invite: null });

    // Jasim's link (shared from the Teams page) and session.
    const link = ok(await owner.post<Link>(`/api/admin/captains/${first.captain_user_id}/invite/share`, {}), 201);
    expect(link.player_id).toBe(jasim);
    const jasimClient = await captain(tokenOf(link.url));
    expect(ok(await jasimClient.get<Me>('/api/auth/me')).captainTeam?.id).toBe(team.id);

    // Kiran takes over: Jasim keeps his account (and user_id) and is a player again.
    const second = ok(await owner.post<Made>(`/api/players/${kiran}/captain`, {}));
    expect(second).toMatchObject({ player_id: kiran, created_account: true, previous_captain_user_id: first.captain_user_id });
    ps = await players(owner, T);
    expect(ps.filter(p => p.is_captain).map(p => p.id)).toEqual([kiran]);
    expect(ps.find(p => p.id === jasim)).toMatchObject({ is_captain: false, user_id: first.captain_user_id });
    // Jasim's session is still a session (nothing revoked), now a player's: no captain team.
    const meJasim = ok(await jasimClient.get<Me>('/api/auth/me'));
    expect(meJasim.profile).toBeNull();
    expect(meJasim.captainTeam).toBeNull();
    expect(meJasim.player).toMatchObject({ player_id: jasim, team_id: team.id });
    expect(ok(await jasimClient.get<TournamentBundle>(`/api/tournament?slug=${slug}`)).viewer.team_id).toBeNull();
    // The Captains page lists Kiran only; Jasim's link shows on the Players page, still active.
    expect((await captainsOf(owner, T)).map(c => c.player_id)).toEqual([kiran]);
    const links = ok(await owner.get<{ player_id: string; kind: string; invite: { state: string } | null }[]>(`/api/admin/player-links?tournament_id=${T}`));
    expect(links.find(l => l.player_id === jasim)).toMatchObject({ kind: 'player', invite: { state: 'active' } });

    // Jasim again: his account and link are re-used.
    const third = ok(await owner.post<Made>(`/api/players/${jasim}/captain`, {}));
    expect(third).toMatchObject({ captain_user_id: first.captain_user_id, created_account: false, previous_captain_user_id: second.captain_user_id });
    expect(ok(await jasimClient.get<Me>('/api/auth/me')).captainTeam?.id).toBe(team.id);
    // Same again: nothing to do.
    expect(ok(await owner.post<Made>(`/api/players/${jasim}/captain`, {}))).toMatchObject({ captain_user_id: first.captain_user_id, previous_captain_user_id: null });
    // One captain per team, always.
    expect((await players(owner, T)).filter(p => p.is_captain).map(p => p.id)).toEqual([jasim]);
  });

  it('the captain bids for the team with their session; the replaced captain cannot', async () => {
    const { owner, T } = await owned();
    const { team, ids } = await teamWithSquad(owner, T, 'Bidders', ['Shan', 'Arun']);
    const a = ok(await owner.post<Made>(`/api/players/${ids[0]}/captain`, {}));
    const capA = await captain(tokenOf(ok(await owner.post<Link>(`/api/admin/captains/${a.captain_user_id}/invite/share`, {}), 201).url));
    const lot = await addPlayer(owner, T, 'Lot One');
    ok(await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'active' }));
    const nom = ok(await owner.post<{ starting_bid: number }>(`/api/tournaments/${T}/auction/nominate`, { player_id: lot.id }));
    ok(await capA.post(`/api/tournaments/${T}/auction/bid`, { player_id: lot.id, team_id: team.id, amount: nom.starting_bid }));
    ok(await owner.post<Made>(`/api/players/${ids[1]}/captain`, {}));
    const refused = await capA.post<ErrorBody>(`/api/tournaments/${T}/auction/bid`, { player_id: lot.id, team_id: team.id, amount: nom.starting_bid + 50 });
    // Live auctions are capped platform-wide: end this one before asserting.
    ok(await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'completed' }));
    expect(refused.status).toBe(403);
  });

  it('a player on no team names the team and joins its squad (leaving the auction pool); refusals', async () => {
    const { owner, T } = await owned();
    const { team } = await teamWithSquad(owner, T, 'Joiners', ['Squad One']);
    const other = await teamWithSquad(owner, T, 'Others', ['Elsewhere']);
    const pool = await addPlayer(owner, T, 'Pool Captain');

    expect((await owner.post<ErrorBody>(`/api/players/${pool.id}/captain`, {})).status).toBe(400);
    expect((await owner.post<ErrorBody>(`/api/players/${other.ids[0]}/captain`, { team_id: team.id })).status).toBe(409);
    const made = ok(await owner.post<Made>(`/api/players/${pool.id}/captain`, { team_id: team.id }));
    const t = await teamOf(owner, team.id);
    expect(t.captain_user_id).toBe(made.captain_user_id);
    expect(t.members?.find(m => m.player_id === pool.id)).toMatchObject({ assignment_type: 'captain', acquisition_price: 0 });
    expect((await players(owner, T)).find(p => p.id === pool.id)).toMatchObject({ registration_status: 'pre_registered', is_captain: true });
    const catalogue = ok(await owner.get<{ player_id: string }[]>(`/api/tournaments/${T}/auction-players`));
    expect(catalogue.some(a => a.player_id === pool.id)).toBe(false);

    // A captain stays on their team: moving them off, or back to the pool, is refused.
    expect((await owner.patch<ErrorBody>(`/api/players/${pool.id}`, { team_id: other.team.id })).status).toBe(409);
    expect((await owner.patch<ErrorBody>(`/api/players/${pool.id}`, { registration_status: 'auction_pool' })).status).toBe(409);
    // Editing other fields is fine; the captain's name is the player's (no profile to keep in step).
    ok(await owner.patch(`/api/players/${pool.id}`, { full_name: 'Pool Captain Renamed', team_id: team.id }));
    expect(sql(`SELECT id FROM profiles WHERE id = ${lit(made.captain_user_id)}`)).toEqual([]);
    expect((await captainsOf(owner, T)).find(c => c.id === made.captain_user_id)?.display_name).toBe('Pool Captain Renamed');

    // A withdrawn player on no team cannot captain; neither can someone who captains another team.
    const gone = ok(await owner.post<Player>('/api/players', { tournament_id: T, full_name: 'Gone', position: 'GK', registration_status: 'withdrawn' }), 201);
    expect((await owner.post<ErrorBody>(`/api/players/${gone.id}/captain`, { team_id: team.id })).status).toBe(409);
    ok(await owner.post<Made>(`/api/players/${other.ids[0]}/captain`, {}));
    // Only the tournament's managers.
    const stranger = await signUp('cap-player-stranger');
    expect([403, 404]).toContain((await stranger.post(`/api/players/${pool.id}/captain`, {})).status);
    expect((await anon().post(`/api/players/${pool.id}/captain`, {})).status).toBe(401);
  });

  it("the Teams page's PATCH sets and clears the flag (captain_player_id; captain_user_id from older clients)", async () => {
    const { owner, T } = await owned();
    const { team, ids } = await teamWithSquad(owner, T, 'Patchers', ['Patch Captain', 'Patch Two']);
    const made = ok(await owner.post<Made>(`/api/players/${ids[0]}/captain`, {}));
    const cleared = ok(await owner.patch<Team>(`/api/teams/${team.id}`, { captain_player_id: null }));
    expect(cleared).toMatchObject({ captain_player_id: null, captain_user_id: null });
    expect((await players(owner, T)).find(p => p.id === ids[0])).toMatchObject({ is_captain: false, user_id: made.captain_user_id });
    const set = ok(await owner.patch<Team>(`/api/teams/${team.id}`, { captain_player_id: ids[1] }));
    expect(set.captain_player_id).toBe(ids[1]);
    ok(await owner.patch(`/api/teams/${team.id}`, { captain_user_id: made.captain_user_id }));
    expect((await players(owner, T)).filter(p => p.is_captain).map(p => p.id)).toEqual([ids[0]]);
    // One team per captain: a squad player of another team is refused (409); an account of no player 422.
    const other = ok(await owner.post<Team>('/api/teams', { tournament_id: T, name: 'Second Team' }), 201);
    expect((await owner.patch<ErrorBody>(`/api/teams/${other.id}`, { captain_player_id: ids[0] })).status).toBe(409);
    expect((await owner.patch<ErrorBody>(`/api/teams/${other.id}`, { captain_user_id: crypto.randomUUID() })).status).toBe(422);
    // Deleting the team: the player stays, not captain any more; the account stays.
    ok(await owner.del(`/api/teams/${team.id}`));
    expect((await players(owner, T)).find(p => p.id === ids[0])).toMatchObject({ is_captain: false, user_id: made.captain_user_id });
  });
});

describe('create captain by name', () => {
  it('links the same-name player on the team (no duplicate), adds a player when there is none, refuses one playing elsewhere', async () => {
    const { owner, T } = await owned();
    const { team, ids } = await teamWithSquad(owner, T, 'Named', ['Aibel Abraham', 'Someone']);
    const linked = ok(await owner.post<Link>('/api/admin/captains', { team_id: team.id, display_name: ' aibel abraham ', phone: '+44 7700 900111' }), 201);
    expect(linked.player_id).toBe(ids[0]);
    const ps = await players(owner, T);
    expect(ps.filter(p => p.full_name.toLowerCase().includes('aibel'))).toHaveLength(1);
    expect(ps.find(p => p.id === ids[0])).toMatchObject({ is_captain: true, user_id: linked.captain_user_id, phone: '+447700900111' });

    const fresh = ok(await owner.post<Team>('/api/teams', { tournament_id: T, name: 'Fresh' }), 201);
    const created = ok(await owner.post<Link>('/api/admin/captains', { team_id: fresh.id, display_name: 'Brand New Captain' }), 201);
    const t = await teamOf(owner, fresh.id);
    expect(t.members).toHaveLength(1);
    expect(t.members?.[0]).toMatchObject({ player_id: created.player_id, assignment_type: 'captain' });
    expect(t.members?.[0].player).toMatchObject({ full_name: 'Brand New Captain', registration_status: 'pre_registered', is_captain: true, user_id: created.captain_user_id });
    // The link works as before.
    expect(ok(await (await captain(tokenOf(created.url))).get<Me>('/api/auth/me')).captainTeam?.id).toBe(fresh.id);

    const third = ok(await owner.post<Team>('/api/teams', { tournament_id: T, name: 'Third' }), 201);
    const clash = await owner.post<ErrorBody>('/api/admin/captains', { team_id: third.id, display_name: 'Someone' });
    expect([clash.status, clash.body.code]).toEqual([409, 'conflict']);
    expect((await teamOf(owner, third.id)).captain_user_id).toBeNull();
  });

  it('CSV: teams with captain_name make the captain players; the players CSV merges into them, no duplicate', async () => {
    const { owner, T } = await owned();
    const teams = ok(
      await owner.post<{ invites: { captain_user_id: string; team_id: string }[] }>('/api/admin/import/teams', {
        tournament_id: T,
        headers: ['name', 'primary_color', 'secondary_color', 'captain_name'],
        records: [{ line: 2, values: { name: 'CSV FC', primary_color: '#112233', secondary_color: '#445566', captain_name: 'Csv Captain' } }],
      }),
      201,
    );
    const capId = teams.invites[0].captain_user_id;
    const capPlayer = (await captainsOf(owner, T)).find(c => c.id === capId)?.player_id;
    expect(capPlayer).toBeTruthy();
    expect((await players(owner, T)).find(p => p.id === capPlayer)).toMatchObject({ full_name: 'Csv Captain', is_captain: true, user_id: capId, position: 'ALL_ROUNDER' });
    const imported = ok(
      await owner.post<{ created: number; merged: number }>('/api/admin/import/players', {
        tournament_id: T,
        headers: ['full_name', 'position', 'registration_status', 'team', 'phone'],
        records: [
          { line: 2, values: { full_name: ' csv captain ', position: 'GK', registration_status: 'pre_registered', team: 'CSV FC', phone: '+44 7700 900333' } },
          { line: 3, values: { full_name: 'Csv Squad', position: 'MID', registration_status: 'pre_registered', team: 'CSV FC', phone: '' } },
        ],
      }),
      201,
    );
    expect(imported).toMatchObject({ created: 1, merged: 1 });
    const ps = await players(owner, T);
    expect(ps.filter(p => p.full_name.toLowerCase().trim() === 'csv captain')).toEqual([
      expect.objectContaining({ id: capPlayer, is_captain: true, user_id: capId, position: 'GK', phone: '+447700900333' }),
    ]);
    // The captain player is the one on the squad; the other row joined it.
    const csvTeam = ok(await owner.get<Team>(`/api/teams/${teams.invites[0].team_id}`));
    expect(csvTeam.members?.map(m => m.player?.full_name).sort()).toEqual(['Csv Captain', 'Csv Squad']);
    expect(csvTeam.captain_player_id).toBe(capPlayer);
  });
});

describe('privacy and duplicate', () => {
  it('the public sees who captains (flag) but never a number; another captain never sees this captain\'s number', async () => {
    const { owner, T } = await owned();
    const a = await teamWithSquad(owner, T, 'Private A', ['Captain A']);
    const b = await teamWithSquad(owner, T, 'Private B', ['Captain B']);
    ok(await owner.patch(`/api/players/${a.ids[0]}`, { phone: '+44 7700 900222' }));
    const madeA = ok(await owner.post<Made>(`/api/players/${a.ids[0]}/captain`, {}));
    const madeB = ok(await owner.post<Made>(`/api/players/${b.ids[0]}/captain`, {}));
    const capB = await captain(tokenOf(ok(await owner.post<Link>(`/api/admin/captains/${madeB.captain_user_id}/invite/share`, {}), 201).url));
    for (const c of [anon(), capB]) {
      for (const path of [`/api/tournaments/${T}/players`, `/api/tournaments/${T}/teams`, `/api/teams/${a.team.id}`]) {
        const r = await c.get(path);
        expect(JSON.stringify(r.body)).not.toContain('7700900222');
      }
    }
    expect((await anon().get<Player[]>(`/api/tournaments/${T}/players`)).body.find(p => p.id === a.ids[0])).toMatchObject({ is_captain: true, user_id: madeA.captain_user_id });
    expect([401, 403, 404]).toContain((await capB.get(`/api/admin/captains?tournament_id=${T}`)).status);
  });

  it('duplicate: the copy\'s captain player points at the copy\'s new account, flagged', async () => {
    const { owner, T } = await owned();
    const { ids } = await teamWithSquad(owner, T, 'Original', ['Copied Captain', 'Copied Squad']);
    const made = ok(await owner.post<Made>(`/api/players/${ids[0]}/captain`, {}));
    const copy = ok(await owner.post<TournamentBundle>(`/api/tournaments/${T}/duplicate`, { name: `Copy ${crypto.randomUUID().slice(0, 6)}` }), 201);
    const C = copy.tournament.id;
    const cps = await players(owner, C);
    const cap = cps.find(p => p.full_name === 'Copied Captain')!;
    expect(cap.is_captain).toBe(true);
    expect(cap.user_id).toBeTruthy();
    expect(cap.user_id).not.toBe(made.captain_user_id);
    const copyTeam = ok(await owner.get<Team[]>(`/api/tournaments/${C}/teams`))[0];
    expect(copyTeam.captain_user_id).toBe(cap.user_id);
    expect(cps.find(p => p.full_name === 'Copied Squad')).toMatchObject({ is_captain: false, user_id: null });
    // The original is untouched.
    expect((await players(owner, T)).find(p => p.id === ids[0])?.user_id).toBe(made.captain_user_id);
  });
});
