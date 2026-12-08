/**
 * A captain is a player (0020) meets the player module (0019 player_accounts) and referees (0017),
 * docs/design/CAPTAIN_AS_PLAYER.md "Player logins and referees":
 *   - one person, one account: a captain-player's Players-page link is their captain link (no
 *     second, player-only account), and the captain session carries their player (/me, photo);
 *   - making a player with a player login captain converts that login into the captain account: the
 *     links and sessions they already have keep working and now sign in as the captain;
 *   - create captain by name on such a player does the same;
 *   - a captain account that captains nothing any more lands on its player page;
 *   - the captain-player is in their squad for lineups and stats like any player;
 *   - referee accounts are never linked to a player nor given one by the backfill.
 */
import { describe, expect, it } from 'vitest';
import type { Match, Player, Team } from '../../../src/types/database.types';
import type { SessionPayload } from '../../../src/types/tenancy';
import { captainBackfillSql } from '../../db/captainLink';
import { BASE, Client, captain, createTournament, signUp, type ApiResult } from './harness';
import { lit, sql } from './localD1';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const tokenOf = (url: string) => url.split('#')[1] ?? '';
type Link = { player_id: string; display_name: string; url: string; kind: 'player' | 'captain' };
type Status = { player_id: string; kind: 'player' | 'captain'; active_sessions: number; invite: { state: string } | null };
type Made = { captain_user_id: string; player_id: string; created_account: boolean; converted_player_login: boolean };
type CaptainLink = { captain_user_id: string; player_id: string; url: string };
type Signed = SessionPayload & { redirect?: string };
type Err = { error: string; code: string };

const ok = <T,>(r: ApiResult<T>, status = 200): T => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};

async function signIn(url: string): Promise<{ client: Client; body: Signed }> {
  const client = new Client();
  const body = ok(await client.post<Signed>('/api/auth/invite', { token: tokenOf(url) }));
  return { client, body };
}

async function uploadPhoto(c: Client): Promise<ApiResult<{ photo_url: string; player: Player } & Partial<Err>>> {
  const res = await fetch(`${BASE}/api/player/photo`, { method: 'POST', headers: { 'content-type': 'image/png', cookie: c.cookie ?? '' }, body: PNG });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

/** Owner, a team with three pre-registered squad players and no captain yet. */
async function world(tag: string) {
  const owner = await signUp(`cap-pm-${tag}`);
  const bundle = await createTournament(owner);
  const T = bundle.tournament.id;
  const team = ok(await owner.post<Team>('/api/teams', { tournament_id: T, name: `Squad ${tag}` }), 201);
  const mk = async (full_name: string) =>
    ok(await owner.post<Player>('/api/players', { tournament_id: T, full_name, position: 'MID', registration_status: 'pre_registered', team_id: team.id }), 201);
  const [ana, ben, cal] = [await mk(`Ana ${tag}`), await mk(`Ben ${tag}`), await mk(`Cal ${tag}`)];
  return { owner, T, slug: bundle.tournament.slug, team, ana, ben, cal };
}

const statuses = async (owner: Client, T: string) => new Map(ok(await owner.get<Status[]>(`/api/admin/player-links?tournament_id=${T}`)).map(s => [s.player_id, s]));
const loginRows = (playerId: string) => sql<{ n: number }>(`SELECT COUNT(*) AS n FROM player_accounts WHERE player_id = ${lit(playerId)}`)[0].n;

describe('one person, one account', () => {
  it("a captain-player's Players-page link is their captain link; the captain session carries their player", async () => {
    const w = await world('cl');
    const made = ok(await w.owner.post<Made>(`/api/players/${w.ana.id}/captain`, {}));
    expect(made).toMatchObject({ created_account: true, converted_player_login: false });

    const link = ok(await w.owner.post<Link>(`/api/admin/players/${w.ana.id}/login-link`, {}), 201);
    expect(link).toMatchObject({ player_id: w.ana.id, kind: 'captain' });
    expect(loginRows(w.ana.id)).toBe(0);
    // It is a link of the captain account: the Captains page sees it.
    const captains = ok(await w.owner.get<{ id: string; invite: { state: string } | null }[]>(`/api/admin/captains?tournament_id=${w.T}`));
    expect(captains.find(c => c.id === made.captain_user_id)?.invite?.state).toBe('active');

    const { client, body } = await signIn(link.url);
    expect(body.redirect).toBe(`/t/${w.slug}/captain/squad`);
    expect(body.profile).toMatchObject({ id: made.captain_user_id, role: 'captain' });
    expect(body.captainTeam?.id).toBe(w.team.id);
    expect(body.player).toMatchObject({ player_id: w.ana.id, team_id: w.team.id, tournament: { id: w.T, slug: w.slug } });
    expect(ok(await client.get<SessionPayload>('/api/auth/me')).player?.player_id).toBe(w.ana.id);

    // Their own photo, like any player; nobody else's.
    const up = await uploadPhoto(client);
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.player.id).toBe(w.ana.id);
    const list = ok(await w.owner.get<Player[]>(`/api/tournaments/${w.T}/players`));
    expect(list.find(p => p.id === w.ana.id)?.photo_url).toBe(up.body.photo_url);
    expect(list.find(p => p.id === w.ben.id)?.photo_url ?? null).toBeNull();

    // Link status on the Players page: kind captain, signed in.
    const s = (await statuses(w.owner, w.T)).get(w.ana.id);
    expect(s).toMatchObject({ kind: 'captain', active_sessions: 1, invite: { state: 'active' } });

    // Revoke from the Players page signs the captain out (same account).
    expect(ok(await w.owner.del<{ revoked: number; sessions_ended: number }>(`/api/admin/players/${w.ana.id}/login-link`))).toMatchObject({ revoked: 1, sessions_ended: 1 });
    expect(ok(await client.get<SessionPayload>('/api/auth/me')).user).toBeNull();
  });

  it('making a player with a player login captain converts the login: old links and sessions keep working, now as the captain', async () => {
    const w = await world('cv');
    const first = ok(await w.owner.post<Link>(`/api/admin/players/${w.ben.id}/login-link`, {}), 201);
    expect(first.kind).toBe('player');
    const before = await signIn(first.url);
    expect(before.body.profile).toBeNull();
    expect(before.body.player?.player_id).toBe(w.ben.id);
    const loginUser = sql<{ user_id: string }>(`SELECT user_id FROM player_accounts WHERE player_id = ${lit(w.ben.id)}`)[0].user_id;

    const made = ok(await w.owner.post<Made>(`/api/players/${w.ben.id}/captain`, {}));
    expect(made).toMatchObject({ captain_user_id: loginUser, created_account: false, converted_player_login: true });
    expect(loginRows(w.ben.id)).toBe(0);
    expect(sql(`SELECT id FROM auth_users WHERE id = ${lit(loginUser)}`)).toHaveLength(1);

    // The session opened as a player is now the captain's (same account), not signed out.
    const me = ok(await before.client.get<SessionPayload>('/api/auth/me'));
    expect(me.profile).toMatchObject({ id: loginUser, role: 'captain' });
    expect(me.captainTeam?.id).toBe(w.team.id);
    expect(me.player?.player_id).toBe(w.ben.id);
    // The link sent before the change still signs in, now to the captain pages.
    const again = await signIn(first.url);
    expect(again.body.redirect).toBe(`/t/${w.slug}/captain/squad`);
    expect(again.body.captainTeam?.id).toBe(w.team.id);
    // A new link from the Players page is a captain link of the same account.
    const next = ok(await w.owner.post<Link>(`/api/admin/players/${w.ben.id}/login-link`, {}), 201);
    expect(next.kind).toBe('captain');
    expect(loginRows(w.ben.id)).toBe(0);
    expect((await statuses(w.owner, w.T)).get(w.ben.id)).toMatchObject({ kind: 'captain', active_sessions: 2 });
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM players WHERE user_id = ${lit(loginUser)}`)[0].n).toBe(1);

    // Captaincy handed on: the account captains nothing, its links still sign in, to the player page.
    ok(await w.owner.post<Made>(`/api/players/${w.cal.id}/captain`, {}));
    const after = await signIn(next.url);
    expect(after.body.redirect).toBe(`/t/${w.slug}/me`);
    expect(after.body.captainTeam).toBeNull();
    expect(after.body.player?.player_id).toBe(w.ben.id);
    // ...and making them captain again reuses that one account.
    expect(ok(await w.owner.post<Made>(`/api/players/${w.ben.id}/captain`, {}))).toMatchObject({ captain_user_id: loginUser, created_account: false, converted_player_login: false });
  });

  it('create captain by name on a player with a login converts it too', async () => {
    const w = await world('cn');
    const first = ok(await w.owner.post<Link>(`/api/admin/players/${w.cal.id}/login-link`, {}), 201);
    const loginUser = sql<{ user_id: string }>(`SELECT user_id FROM player_accounts WHERE player_id = ${lit(w.cal.id)}`)[0].user_id;
    const made = ok(await w.owner.post<CaptainLink>('/api/admin/captains', { team_id: w.team.id, display_name: w.cal.full_name }), 201);
    expect(made).toMatchObject({ captain_user_id: loginUser, player_id: w.cal.id });
    expect(loginRows(w.cal.id)).toBe(0);
    const viaOld = await signIn(first.url);
    expect(viaOld.body.captainTeam?.id).toBe(w.team.id);
    expect(viaOld.body.player?.player_id).toBe(w.cal.id);
  });

  it('a login is never made for a player linked to a captain account; players and organisers still cannot use the captain route', async () => {
    const w = await world('nl');
    ok(await w.owner.post<Made>(`/api/players/${w.ana.id}/captain`, {}));
    for (let i = 0; i < 2; i++) expect(ok(await w.owner.post<Link>(`/api/admin/players/${w.ana.id}/login-link`, {}), 201).kind).toBe('captain');
    expect(loginRows(w.ana.id)).toBe(0);
    // A plain player's login still grants only their page.
    const plain = await signIn(ok(await w.owner.post<Link>(`/api/admin/players/${w.ben.id}/login-link`, {}), 201).url);
    expect(plain.body.profile).toBeNull();
    expect((await plain.client.get(`/api/admin/captains?tournament_id=${w.T}`)).status).toBe(403);
    // A captain with no player (from before 0020) still cannot use the player photo route.
    const noPlayer = await w.owner.post<CaptainLink>('/api/admin/captains', { team_id: ok(await w.owner.post<Team>('/api/teams', { tournament_id: w.T, name: 'Other nl' }), 201).id, display_name: 'Lonely Captain nl' });
    ok(await w.owner.del(`/api/players/${ok(noPlayer, 201).player_id}`));
    const lonely = await captain(tokenOf(noPlayer.body.url));
    const r = await uploadPhoto(lonely);
    expect([r.status, r.body.code]).toEqual([403, 'player_only']);
  });
});

describe('the captain is in their squad like any player', () => {
  it('lineups and stats count the captain-player', async () => {
    const w = await world('lu');
    expect((await w.owner.patch(`/api/tournaments/${w.T}/settings`, { players_on_field: 5 })).status).toBe(200);
    const made = ok(await w.owner.post<Made>(`/api/players/${w.ana.id}/captain`, {}));
    const link = ok(await w.owner.post<Link>(`/api/admin/players/${w.ana.id}/login-link`, {}), 201);
    const cap = (await signIn(link.url)).client;
    const away = ok(await w.owner.post<Team>('/api/teams', { tournament_id: w.T, name: 'Away lu' }), 201);
    const match = ok(await w.owner.post<Match>('/api/matches', { tournament_id: w.T, home_team_id: w.team.id, away_team_id: away.id, stage: 'group' }), 201);
    // The captain's squad (as the captain pages load it) has the captain's own player, flagged.
    const team = ok(await cap.get<Team>(`/api/teams/${w.team.id}`));
    expect(team.captain_user_id).toBe(made.captain_user_id);
    expect(team.members?.find(m => m.player_id === w.ana.id)?.player).toMatchObject({ is_captain: true, user_id: made.captain_user_id });
    // The captain picks themselves in the lineup (and as the armband).
    const starters = [w.ana, w.ben, w.cal].map((p, i) => ({ player_id: p.id, x: (i + 1) / 4, y: 0.5 }));
    const saved = await cap.request<{ starters: { player_id: string }[] }>('PUT', `/api/matches/${match.id}/lineups/${w.team.id}`, { starters, bench: [], captain_player_id: w.ana.id });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.starters.map(s => s.player_id)).toContain(w.ana.id);
    // Stats list them like everyone else.
    const stats = ok(await w.owner.get<{ stats: { player_id: string }[] }>(`/api/tournaments/${w.T}/player-stats`)).stats;
    expect(stats.map(s => s.player_id)).toContain(w.ana.id);
  });
});

describe('referee accounts', () => {
  it('are never linked to a player nor given one by the backfill, even with a same-name player', async () => {
    const w = await world('rf');
    const ref = ok(await w.owner.post<{ user_id: string; url: string }>(`/api/tournaments/${w.T}/referees`, { label: w.ana.full_name }), 201);
    ok(await w.owner.post<Made>(`/api/players/${w.ben.id}/captain`, {}));
    const count = () => sql<{ n: number }>(`SELECT COUNT(*) AS n FROM players WHERE tournament_id = ${lit(w.T)}`)[0].n;
    const before = count();
    const noComments = (q: string) => q.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
    sql(noComments(captainBackfillSql({ tournamentId: w.T })));
    expect(count()).toBe(before);
    expect(sql(`SELECT id FROM players WHERE user_id = ${lit(ref.user_id)} OR id = ${lit(ref.user_id)}`)).toEqual([]);
    // The referee still signs in to the referee console, with no player.
    const { body } = await signIn(ref.url);
    expect(body.redirect).toBe(`/t/${w.slug}/referee`);
    expect(body.player ?? null).toBeNull();
    // Not listed as a captain either.
    const captains = ok(await w.owner.get<{ id: string }[]>(`/api/admin/captains?tournament_id=${w.T}`));
    expect(captains.map(c => c.id)).not.toContain(ref.user_id);
  });
});
