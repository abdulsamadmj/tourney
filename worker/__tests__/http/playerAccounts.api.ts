/**
 * Player module (migrations/0019_player_accounts.sql, worker/routes/players.ts): sign-in links the
 * admin copies from the Players page, the player's own photo (the ONLY thing a player can change),
 * the player role refused by every admin and captain route, and the public match stats.
 */
import { describe, expect, it } from 'vitest';
import type { Match, Player, Team } from '../../../src/types/database.types';
import type { SessionPayload, TournamentBundle } from '../../../src/types/tenancy';
import type { PlayerStats } from '../../../src/lib/matchday/contract';
import { BASE, Client, addTeamWithCaptain, anon, createTournament, signUp, type ApiResult } from './harness';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const tokenOf = (url: string) => url.split('#')[1] ?? '';
type Link = { player_id: string; display_name: string; team_name: string | null; url: string; expires_at: string };
type Err = { error: string; code: string };

async function uploadPhoto(c: Client, query = ''): Promise<ApiResult<{ photo_url: string; player: Player } & Partial<Err>>> {
  const res = await fetch(`${BASE}/api/player/photo${query}`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', cookie: c.cookie ?? '' },
    body: PNG,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

async function signInPlayer(url: string): Promise<{ client: Client; redirect: string | undefined; payload: SessionPayload }> {
  const client = new Client();
  const r = await client.post<SessionPayload & { redirect?: string }>('/api/auth/invite', { token: tokenOf(url) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { client, redirect: r.body.redirect, payload: r.body };
}

/** Owner, two captained teams, a player with a phone on team A, a teammate, a player on team B. */
async function world(tag: string) {
  const owner = await signUp(`player-${tag}`);
  const bundle = await createTournament(owner);
  const T = bundle.tournament.id;
  const a = await addTeamWithCaptain(owner, T, `Player A ${tag}`);
  const b = await addTeamWithCaptain(owner, T, `Player B ${tag}`);
  const mk = async (body: Record<string, unknown>) => {
    const r = await owner.post<Player>('/api/players', { tournament_id: T, position: 'FWD', registration_status: 'pre_registered', ...body });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };
  const star = await mk({ full_name: 'Star Striker', team_id: a.team.id, phone: '98765 00011', player_number: 9 });
  const mate = await mk({ full_name: 'Team Mate', team_id: a.team.id });
  const rival = await mk({ full_name: 'Rival Keeper', team_id: b.team.id, position: 'GK' });
  return { owner, T, slug: bundle.tournament.slug, a, b, star, mate, rival };
}

describe('player sign-in links', () => {
  it('the admin makes a link (account on first use); it signs the player in to their home, with no profile and no memberships', async () => {
    const w = await world('link');
    const made = await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {});
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ player_id: w.star.id, display_name: 'Star Striker', team_name: w.a.team.name });
    expect(made.body.url).toMatch(/\/invite#[A-Za-z0-9_-]{43}$/);

    const { client, redirect, payload } = await signInPlayer(made.body.url);
    expect(redirect).toBe(`/t/${w.slug}/me`);
    expect(payload.profile).toBeNull();
    expect(payload.player).toMatchObject({ player_id: w.star.id, full_name: 'Star Striker', team_id: w.a.team.id, tournament: { id: w.T, slug: w.slug } });

    const me = (await client.get<SessionPayload>('/api/auth/me')).body;
    expect(me.user?.email).toBeNull();
    expect(me.profile).toBeNull();
    expect(me.captainTeam).toBeNull();
    expect(me.memberships).toEqual([]);
    expect(me.player?.player_id).toBe(w.star.id);

    // A second link reuses the same account; both work; the status list shows it.
    const again = await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {});
    expect(again.status).toBe(201);
    expect(again.body.url).not.toBe(made.body.url);
    const second = await signInPlayer(again.body.url);
    expect(second.payload.player?.player_id).toBe(w.star.id);
    expect((await client.get<SessionPayload>('/api/auth/me')).body.player?.player_id).toBe(w.star.id);

    const list = await w.owner.get<{ player_id: string; kind: string; active_sessions: number; invite: { state: string; use_count: number } | null }[]>(
      `/api/admin/player-links?tournament_id=${w.T}`,
    );
    expect(list.status).toBe(200);
    // The two captains are players with an account too (kind 'captain'); Star is the one player.
    expect(list.body.filter(l => l.kind === 'captain').map(l => l.player_id).sort()).toEqual([w.a.playerId, w.b.playerId].sort());
    const players = list.body.filter(l => l.kind === 'player');
    expect(players).toHaveLength(1);
    expect(players[0]).toMatchObject({ player_id: w.star.id, active_sessions: 2, invite: { state: 'active', use_count: 1 } });
    expect(JSON.stringify(list.body)).not.toMatch(/invite#|token|phone/);
  });

  it('revoke ends the sessions and every link; deleting the player removes the account', async () => {
    const w = await world('revoke');
    const link = (await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {})).body;
    const { client } = await signInPlayer(link.url);
    const revoked = await w.owner.del<{ revoked: number; sessions_ended: number }>(`/api/admin/players/${w.star.id}/login-link`);
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ revoked: 1, sessions_ended: 1 });
    expect((await client.get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
    const reuse = await new Client().post<Err>('/api/auth/invite', { token: tokenOf(link.url) });
    expect([reuse.status, reuse.body.code]).toEqual([401, 'invite_revoked']);

    // A fresh link, then the player is deleted: the session and the link die with the account.
    const fresh = (await w.owner.post<Link>(`/api/admin/players/${w.mate.id}/login-link`, {})).body;
    const mate = await signInPlayer(fresh.url);
    expect((await w.owner.del(`/api/players/${w.mate.id}`)).status).toBe(200);
    expect((await mate.client.get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
    expect((await new Client().post('/api/auth/invite', { token: tokenOf(fresh.url) })).status).toBe(401);
    const left = (await w.owner.get<{ player_id: string; kind: string }[]>(`/api/admin/player-links?tournament_id=${w.T}`)).body;
    expect(left.filter(l => l.kind === 'player').map(l => l.player_id)).toEqual([w.star.id]);
  });

  it('only the tournament managers can make, revoke or list links (404 for other organisers, refused for captains and players)', async () => {
    const w = await world('who');
    const stranger = await signUp('player-stranger');
    expect((await stranger.post(`/api/admin/players/${w.star.id}/login-link`, {})).status).toBe(404);
    expect((await stranger.del(`/api/admin/players/${w.star.id}/login-link`)).status).toBe(404);
    expect((await stranger.get(`/api/admin/player-links?tournament_id=${w.T}`)).status).toBe(403);
    expect([403, 404]).toContain((await w.a.captain.post(`/api/admin/players/${w.star.id}/login-link`, {})).status);
    expect([403, 404]).toContain((await w.a.captain.get(`/api/admin/player-links?tournament_id=${w.T}`)).status);
    expect((await anon().post(`/api/admin/players/${w.star.id}/login-link`, {})).status).toBe(401);

    const link = (await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {})).body;
    const { client: player } = await signInPlayer(link.url);
    expect([403, 404]).toContain((await player.post(`/api/admin/players/${w.mate.id}/login-link`, {})).status);
    expect([403, 404]).toContain((await player.post(`/api/admin/players/${w.star.id}/login-link`, {})).status);
    expect([403, 404]).toContain((await player.del(`/api/admin/players/${w.star.id}/login-link`)).status);
    expect((await player.get(`/api/admin/player-links?tournament_id=${w.T}`)).status).toBe(403);
  });
});

describe('a player changes only their own photo', () => {
  it('uploads a new photo for themselves; the request cannot name another player', async () => {
    const w = await world('photo');
    const { client: player } = await signInPlayer((await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {})).body.url);
    const up = await uploadPhoto(player, `?player_id=${w.mate.id}&tournament_id=${w.T}`);
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.photo_url).toMatch(new RegExp(`^/media/player-photos/${w.T}/`));
    expect(up.body.player.id).toBe(w.star.id);
    expect('phone' in up.body.player).toBe(false);
    const players = (await w.owner.get<Player[]>(`/api/tournaments/${w.T}/players`)).body;
    const byId = Object.fromEntries(players.map(p => [p.id, p]));
    expect(byId[w.star.id].photo_url).toBe(up.body.photo_url);
    expect(byId[w.mate.id].photo_url).toBeNull();
    // Everything else is untouched.
    expect(byId[w.star.id]).toMatchObject({ full_name: 'Star Striker', player_number: 9, phone: '+919876500011', position: 'FWD' });
    // The image is served.
    expect((await fetch(`${BASE}${up.body.photo_url}`)).status).toBe(200);
  });

  it('cannot change a name, phone, team, number or photo through the admin routes, nor any other player', async () => {
    const w = await world('deny');
    const { client: player } = await signInPlayer((await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {})).body.url);
    const own = `/api/players/${w.star.id}`;
    for (const body of [{ full_name: 'Hacked' }, { phone: '+919999999999' }, { team_id: w.b.team.id }, { player_number: 1 }, { photo_url: 'https://evil.example/x.png' }, { rating: 99 }, { notes: 'x' }]) {
      expect((await player.patch(own, body)).status, JSON.stringify(body)).toBe(403);
      expect((await player.patch(`/api/players/${w.mate.id}`, body)).status).toBe(403);
      expect((await player.patch(`/api/players/${w.rival.id}`, body)).status).toBe(403);
    }
    expect((await player.del(own)).status).toBe(403);
    expect((await player.post('/api/players', { tournament_id: w.T, full_name: 'New', position: 'MID' })).status).toBe(403);
    // The generic upload route is admin-only.
    const media = await fetch(`${BASE}/api/media/player-photos?tournament_id=${w.T}`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', cookie: player.cookie ?? '' },
      body: PNG,
    });
    expect(media.status).toBe(403);

    const after = Object.fromEntries((await w.owner.get<Player[]>(`/api/tournaments/${w.T}/players`)).body.map(p => [p.id, p]));
    expect(after[w.star.id]).toMatchObject({ full_name: 'Star Striker', phone: '+919876500011', player_number: 9, photo_url: null, notes: null });
    const teams = (await w.owner.get<(Team & { members: { player_id: string }[] })[]>(`/api/tournaments/${w.T}/teams`)).body;
    expect(teams.find(t => t.id === w.a.team.id)?.members.map(m => m.player_id)).toContain(w.star.id);
  });

  it('organisers and visitors cannot use the player photo route; a captain (a player) changes only their own', async () => {
    const w = await world('route');
    const r = await uploadPhoto(w.owner);
    expect([r.status, r.body.code]).toEqual([403, 'player_only']);
    expect((await uploadPhoto(anon())).status).toBe(401);
    const own = await uploadPhoto(w.a.captain);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.player.id).toBe(w.a.playerId);
  });
});

describe('the player role grants no captain or admin rights', () => {
  it('admin, captain, auction, match and tournament routes refuse it; reads never carry phones', async () => {
    const w = await world('role');
    const { client: player } = await signInPlayer((await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {})).body.url);
    const T = w.T;
    const match = (await w.owner.post<Match>('/api/matches', { tournament_id: T, home_team_id: w.a.team.id, away_team_id: w.b.team.id })).body;
    const refused: [string, string, unknown?][] = [
      ['GET', `/api/admin/captains?tournament_id=${T}`],
      ['POST', '/api/admin/captains', { team_id: w.a.team.id, display_name: 'x' }],
      ['POST', `/api/admin/captains/${w.a.captainUserId}/invite/share`],
      ['GET', `/api/captains?tournament_id=${T}`],
      ['POST', '/api/teams', { tournament_id: T, name: 'Nope' }],
      ['PATCH', `/api/teams/${w.a.team.id}`, { name: 'Nope' }],
      ['PATCH', `/api/tournaments/${T}`, { name: 'Nope' }],
      ['PATCH', `/api/tournaments/${T}/settings`, { max_squad_size: 3 }],
      ['POST', `/api/tournaments/${T}/auction/bid`, { player_id: w.rival.id, team_id: w.a.team.id, amount: 10 }],
      ['POST', `/api/tournaments/${T}/auction/status`, { status: 'active' }],
      ['POST', '/api/matches', { tournament_id: T, home_team_id: w.a.team.id, away_team_id: w.b.team.id }],
      ['PATCH', `/api/matches/${match.id}/status`, { status: 'live' }],
      ['PATCH', `/api/matches/${match.id}/score`, { home_score: 5, away_score: 0 }],
      ['POST', `/api/matches/${match.id}/events`, { team_id: w.a.team.id, player_id: w.star.id, event_type: 'goal', minute: 1 }],
      ['POST', `/api/matches/${match.id}/finalize`, { home_score: 5, away_score: 0 }],
      ['POST', `/api/tournaments/${T}/fixtures/generate`, {}],
      ['GET', `/api/tournaments/${T}/members`],
      ['POST', `/api/tournaments/${T}/member-invites`, {}],
      ['GET', `/api/tournaments/${T}/storage`],
      ['POST', '/api/tournaments', { name: 'Mine', slug: `mine-${Date.now()}` }],
      ['DELETE', `/api/tournaments/${T}`],
      ['POST', '/api/admin/import/players', { tournament_id: T, headers: [], records: [] }],
      ['GET', '/api/platform/overview'],
    ];
    for (const [method, path, body] of refused) {
      const r = await player.request<Err>(method, path, body);
      expect([401, 403, 404], `${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
    }
    expect((await player.get<unknown[]>('/api/tournaments')).body).toEqual([]);

    // The tournament bundle gives them no role; squads and player lists carry no phones.
    const bundle = (await player.get<TournamentBundle>(`/api/tournament?slug=${w.slug}`)).body;
    expect(bundle.viewer).toEqual({ role: null, team_id: null });
    expect(JSON.stringify((await player.get(`/api/tournaments/${T}/players`)).body)).not.toContain('"phone"');
    expect(JSON.stringify((await player.get(`/api/tournaments/${T}/teams`)).body)).not.toContain('"phone"');
    // The match was never touched.
    const m = (await w.owner.get<Match[]>(`/api/tournaments/${T}/matches`)).body.find(x => x.id === match.id)!;
    expect([m.status, m.home_score, m.away_score]).toEqual(['scheduled', 0, 0]);
  });

  it('a player sees their private tournament; strangers still do not', async () => {
    const w = await world('private');
    const { client: player } = await signInPlayer((await w.owner.post<Link>(`/api/admin/players/${w.star.id}/login-link`, {})).body.url);
    expect((await w.owner.patch(`/api/tournaments/${w.T}`, { is_public: false })).status).toBe(200);
    expect((await player.get(`/api/tournament?slug=${w.slug}`)).status).toBe(200);
    expect((await player.get(`/api/tournaments/${w.T}/player-stats`)).status).toBe(200);
    expect((await anon().get(`/api/tournament?slug=${w.slug}`)).status).toBe(404);
    expect((await anon().get(`/api/tournaments/${w.T}/player-stats`)).status).toBe(404);
    // Another tournament's private page stays hidden from the player.
    const other = await signUp('player-other');
    const ob = await createTournament(other);
    expect((await other.patch(`/api/tournaments/${ob.tournament.id}`, { is_public: false })).status).toBe(200);
    expect((await player.get(`/api/tournament?slug=${ob.tournament.slug}`)).status).toBe(404);
  });
});

describe('player stats', () => {
  it('counts goals, assists, cards, appearances and wins from finished matches', async () => {
    const w = await world('stats');
    const m = (await w.owner.post<Match>('/api/matches', { tournament_id: w.T, home_team_id: w.a.team.id, away_team_id: w.b.team.id })).body;
    expect((await w.owner.patch(`/api/matches/${m.id}/status`, { status: 'live' })).status).toBe(200);
    const ev = (body: Record<string, unknown>) => w.owner.post(`/api/matches/${m.id}/events`, { minute: 10, ...body });
    expect((await ev({ team_id: w.a.team.id, player_id: w.star.id, assist_player_id: w.mate.id, event_type: 'goal' })).status).toBe(201);
    expect((await ev({ team_id: w.a.team.id, player_id: w.star.id, event_type: 'penalty_goal', minute: 40 })).status).toBe(201);
    expect((await ev({ team_id: w.b.team.id, player_id: w.rival.id, event_type: 'yellow_card' })).status).toBe(201);
    // A scheduled match's events never count.
    const later = (await w.owner.post<Match>('/api/matches', { tournament_id: w.T, home_team_id: w.b.team.id, away_team_id: w.a.team.id })).body;
    expect((await w.owner.post(`/api/matches/${later.id}/events`, { team_id: w.a.team.id, player_id: w.star.id, event_type: 'goal' })).status).toBe(201);
    expect((await w.owner.post(`/api/matches/${m.id}/finalize`, { home_score: 2, away_score: 0 })).status).toBe(200);

    const r = await anon().get<{ stats: PlayerStats[] }>(`/api/tournaments/${w.T}/player-stats`);
    expect(r.status).toBe(200);
    const by = Object.fromEntries(r.body.stats.map(s => [s.player_id, s]));
    expect(by[w.star.id]).toMatchObject({ team_id: w.a.team.id, matches: 1, goals: 2, penalties_scored: 1, assists: 0, wins: 1 });
    expect(by[w.mate.id]).toMatchObject({ matches: 1, assists: 1, goals: 0, wins: 1 });
    expect(by[w.rival.id]).toMatchObject({ matches: 1, yellow_cards: 1, wins: 0 });
    expect(JSON.stringify(r.body)).not.toMatch(/phone|rating/);
  });
});
