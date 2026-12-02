/**
 * WP1 authorisation sweep: security matrix rows 1-24 (docs/design/MULTI_TENANT.md section 8.2)
 * against wrangler dev, plus the same-tournament reference checks, caps and visibility rules.
 *
 * Actors: A owns TA (public), A2 co-admin of TA, B owns TB (private), CA captains teamsA[0],
 * CB captains teamsB[0], X is signed out. Uses only the seeded fixtures (no WP2 endpoints).
 * The other API test files share this database, so this file never changes TB and never
 * revokes the seeded captain links.
 */
import { request as httpRequest } from 'node:http';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Auction, Match, Profile, Tournament } from '../../../src/types/database.types';
import type { TournamentBundle } from '../../../src/types/tenancy';
import { BASE, Client, anon, captain, fixtures, login, type ApiResult } from './harness';

const F = fixtures;
const TA = F.TA.id;
const TB = F.TB.id;

let A: Client;
let A2: Client;
let B: Client;
let CA: Client;
let CB: Client;
let X: Client;
let tbMatch: string;
let tbAuction: string;
let taAuction: string;
let taMatch: string;

/** A small valid PNG-looking body (magic bytes are all the Worker checks). */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);

/** POST /api/media/:bucket with a raw image body (Client only sends JSON). */
async function upload(c: Client, tournamentId: string, bucket = 'player-photos'): Promise<ApiResult<{ key?: string; code?: string }>> {
  const headers: Record<string, string> = { 'content-type': 'image/png' };
  if (c.cookie) headers.cookie = `tf_session=${c.cookie}`;
  const res = await fetch(`${BASE}/api/media/${bucket}?tournament_id=${tournamentId}`, { method: 'POST', headers, body: PNG });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

/** Status of a WebSocket upgrade request: 101 when the socket opens, else the HTTP status. */
function wsStatus(c: Client, path: string): Promise<number> {
  return new Promise((ok, fail) => {
    const u = new URL(BASE + path);
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
    const req = httpRequest({
      host: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-key': key,
        'sec-websocket-version': '13',
        ...(c.cookie ? { cookie: `tf_session=${c.cookie}` } : {}),
      },
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      ok(101);
    });
    req.on('response', res => {
      res.resume();
      ok(res.statusCode ?? 0);
    });
    req.on('error', fail);
    req.setTimeout(10_000, () => req.destroy(new Error(`ws ${path} timed out`)));
    req.end();
  });
}

const teamsCsv = (names: string[], extra: Record<string, string> = {}) => ({
  headers: ['name', 'primary_color', 'secondary_color', ...Object.keys(extra)],
  records: names.map((name, i) => ({ line: i + 2, values: { name, primary_color: '#10b981', secondary_color: '#064e3b', ...extra } })),
});
const playersCsv = (names: string[]) => ({
  headers: ['full_name', 'position'],
  records: names.map((full_name, i) => ({ line: i + 2, values: { full_name, position: 'MID' } })),
});

/** Everything about TB that B can read, for the "TB unchanged" assertion. */
async function tbSnapshot(): Promise<string> {
  const paths = [
    `/api/tournament?slug=${F.TB.slug}`,
    `/api/tournaments/${TB}/teams`,
    `/api/tournaments/${TB}/players`,
    `/api/tournaments/${TB}/matches`,
    `/api/tournaments/${TB}/auction`,
    `/api/tournaments/${TB}/auction-players`,
    `/api/tournaments/${TB}/standings`,
    `/api/admin/captains?tournament_id=${TB}`,
    `/api/auctions/${tbAuction}/bids`,
  ];
  const out: unknown[] = [];
  for (const p of paths) {
    const r = await B.get(p);
    expect(r.status, p).toBe(200);
    out.push(r.body);
  }
  return JSON.stringify(out);
}

let tbBefore = '';

beforeAll(async () => {
  [A, A2, B] = await Promise.all([login(F.A), login(F.A2), login(F.B)]);
  [CA, CB] = await Promise.all([captain(F.captainA.inviteToken), captain(F.captainB.inviteToken)]);
  X = anon();
  tbAuction = (await B.get<Auction>(`/api/tournaments/${TB}/auction`)).body.id;
  taAuction = (await A.get<Auction>(`/api/tournaments/${TA}/auction`)).body.id;
  const m = await B.post<Match>('/api/matches', { tournament_id: TB, home_team_id: F.teamsB[0], away_team_id: F.teamsB[1] });
  expect(m.status).toBe(201);
  tbMatch = m.body.id;
  const ma = await A.post<Match>('/api/matches', { tournament_id: TA, home_team_id: F.teamsA[0], away_team_id: F.teamsA[1] });
  expect(ma.status).toBe(201);
  taMatch = ma.body.id;
  tbBefore = await tbSnapshot();
});

describe('organiser A cannot touch tournament B (rows 1-14)', () => {
  it('1-2: tournament and settings', async () => {
    expect((await A.patch(`/api/tournaments/${TB}`, { name: 'Hacked' })).status).toBe(403);
    expect((await A.patch(`/api/tournaments/${TB}/settings`, { bid_increment: 5 })).status).toBe(403);
    expect((await A.patch(`/api/tournaments/${TB}/settings`, { timer_seconds: 20 })).status).toBe(403);
  });

  it('3-4: teams', async () => {
    expect((await A.post('/api/teams', { tournament_id: TB, name: 'Evil FC' })).status).toBe(403);
    expect((await A.patch(`/api/teams/${F.teamsB[0]}`, { name: 'Evil' })).status).toBe(403);
    expect((await A.del(`/api/teams/${F.teamsB[1]}`)).status).toBe(403);
  });

  it('5: players', async () => {
    expect((await A.post('/api/players', { tournament_id: TB, full_name: 'Evil Player', position: 'MID' })).status).toBe(403);
    expect((await A.patch(`/api/players/${F.playersB[0]}`, { full_name: 'Evil' })).status).toBe(403);
    expect((await A.del(`/api/players/${F.playersB[1]}`)).status).toBe(403);
  });

  it('6: CSV imports', async () => {
    expect((await A.post('/api/admin/import/teams', { tournament_id: TB, ...teamsCsv(['Evil United']) })).status).toBe(403);
    expect((await A.post('/api/admin/import/players', { tournament_id: TB, ...playersCsv(['Evil Import']) })).status).toBe(403);
  });

  it('7: media upload', async () => {
    expect((await upload(A, TB)).status).toBe(403);
    expect((await upload(A, TB, 'team-logos')).status).toBe(403);
  });

  it('8: captain lists of TB', async () => {
    expect((await A.get(`/api/admin/captains?tournament_id=${TB}`)).status).toBe(403);
    expect((await A.get(`/api/captains?tournament_id=${TB}`)).status).toBe(403);
  });

  it('9: captain lists of TA contain CA and never CB', async () => {
    for (const c of [A, A2]) {
      const admin = await c.get<{ id: string }[]>(`/api/admin/captains?tournament_id=${TA}`);
      expect(admin.status).toBe(200);
      const ids = admin.body.map(r => r.id);
      expect(ids).toContain(F.captainA.userId);
      expect(ids).not.toContain(F.captainB.userId);
      const picker = await c.get<Profile[]>(`/api/captains?tournament_id=${TA}`);
      expect(picker.status).toBe(200);
      expect(picker.body.map(p => p.id)).toContain(F.captainA.userId);
      expect(picker.body.map(p => p.id)).not.toContain(F.captainB.userId);
    }
    // The tournament is required now.
    expect((await A.get('/api/captains')).status).toBe(400);
    expect((await A.get('/api/admin/captains')).status).toBe(400);
  });

  it("10: TB's captains and invite links", async () => {
    expect((await A.post('/api/admin/captains', { team_id: F.teamsB[1], display_name: 'Evil Captain' })).status).toBe(403);
    expect((await A.post(`/api/admin/captains/${F.captainB.userId}/invite`)).status).toBe(404);
    expect((await A.del(`/api/admin/captains/${F.captainB.userId}/invite`)).status).toBe(404);
    expect((await A.post('/api/admin/invites/regenerate', { tournament_id: TB })).status).toBe(403);
  });

  it("11: a TB captain cannot captain a TA team", async () => {
    const r = await A.post<{ code: string }>('/api/teams', { tournament_id: TA, name: 'Poached FC', captain_user_id: F.captainB.userId });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('bad_reference');
    expect((await A.patch(`/api/teams/${F.teamsA[1]}`, { captain_user_id: F.captainB.userId })).status).toBe(422);
    // An organiser account is not a captain either.
    expect((await A.patch(`/api/teams/${F.teamsA[1]}`, { captain_user_id: F.A.userId })).status).toBe(422);
    const teams = await A.get<{ name: string }[]>(`/api/tournaments/${TA}/teams`);
    expect(teams.body.map(t => t.name)).not.toContain('Poached FC');
  });

  it('12: TA matches cannot reference TB teams or matches', async () => {
    const r = await A.post<{ code: string }>('/api/matches', { tournament_id: TA, home_team_id: F.teamsA[0], away_team_id: F.teamsB[0] });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('bad_reference');
    const next = await A.post('/api/matches', {
      tournament_id: TA,
      home_team_id: F.teamsA[0],
      away_team_id: F.teamsA[1],
      next_match_id: tbMatch,
      next_match_slot: 'home',
    });
    expect(next.status).toBe(422);
  });

  it("13: TB's matches and fixtures", async () => {
    expect((await A.post('/api/matches', { tournament_id: TB, home_team_id: F.teamsB[0], away_team_id: F.teamsB[1] })).status).toBe(403);
    expect((await A.patch(`/api/matches/${tbMatch}/status`, { status: 'live' })).status).toBe(403);
    expect((await A.patch(`/api/matches/${tbMatch}/score`, { home_score: 9, away_score: 0 })).status).toBe(403);
    expect((await A.post(`/api/matches/${tbMatch}/events`, { team_id: F.teamsB[0], event_type: 'goal', minute: 1 })).status).toBe(403);
    expect((await A.post(`/api/matches/${tbMatch}/finalize`, { home_score: 9, away_score: 0 })).status).toBe(403);
    expect(
      (await A.post(`/api/tournaments/${TB}/fixtures/generate`, { format: 'round_robin', start: '2027-01-01T10:00:00Z' })).status,
    ).toBe(403);
  });

  it("14: TB's auction", async () => {
    const base = `/api/tournaments/${TB}/auction`;
    expect((await A.post(`${base}/nominate`, { player_id: F.playersB[0] })).status).toBe(403);
    expect((await A.post(`${base}/sell`, { player_id: F.playersB[0] })).status).toBe(403);
    expect((await A.post(`${base}/unsold`, { player_id: F.playersB[0] })).status).toBe(403);
    expect((await A.post(`${base}/status`, { status: 'active' })).status).toBe(403);
    expect((await A.post(`${base}/bid`, { player_id: F.playersB[0], team_id: F.teamsB[0], amount: 100 })).status).toBe(403);
    // A co-admin of TA has no role in TB either.
    expect((await A2.post(`${base}/status`, { status: 'active' })).status).toBe(403);
  });

  it("after rows 1-14 TB's data is unchanged", async () => {
    expect(await tbSnapshot()).toBe(tbBefore);
  });
});

describe('captains are scoped to their own tournament and team (rows 15-19)', () => {
  it('15-16: CA bids for A1 only; a co-admin sells', async () => {
    const base = `/api/tournaments/${TA}/auction`;
    expect((await A.post(`${base}/status`, { status: 'active' })).status).toBe(200);
    expect((await A.post(`${base}/nominate`, { player_id: F.playersA[0], starting_bid: 50 })).status).toBe(200);
    // 16 first: another TA team, so the 403 is about the team, not the bid amount.
    const other = await CA.post<{ code: string }>(`${base}/bid`, { player_id: F.playersA[0], team_id: F.teamsA[1], amount: 50 });
    expect(other.status).toBe(403);
    expect((await CA.post(`${base}/bid`, { player_id: F.playersA[0], team_id: F.teamsA[0], amount: 50 })).status).toBe(200);
    // CB is a captain, but not of this tournament.
    expect((await CB.post(`${base}/bid`, { player_id: F.playersA[0], team_id: F.teamsA[0], amount: 60 })).status).toBe(403);
    expect((await A2.post(`${base}/sell`, { player_id: F.playersA[0] })).status).toBe(200);
    const sold = await anon().get<{ player_id: string; status: string; winning_team_id: string }[]>(`/api/tournaments/${TA}/auction-players`);
    expect(sold.body.find(p => p.player_id === F.playersA[0])).toMatchObject({ status: 'sold', winning_team_id: F.teamsA[0] });
    expect((await A.post(`${base}/status`, { status: 'paused' })).status).toBe(200);
  });

  it('17: CA cannot bid in TB', async () => {
    expect((await CA.post(`/api/tournaments/${TB}/auction/bid`, { player_id: F.playersB[0], team_id: F.teamsB[0], amount: 100 })).status).toBe(403);
    expect((await CA.post(`/api/tournaments/${TB}/auction/bid`, { player_id: F.playersB[0], team_id: F.teamsA[0], amount: 100 })).status).toBe(403);
  });

  it('18: CA cannot run TA', async () => {
    expect((await CA.post(`/api/tournaments/${TA}/auction/sell`, { player_id: F.playersA[1] })).status).toBe(403);
    expect((await CA.post(`/api/tournaments/${TA}/auction/status`, { status: 'active' })).status).toBe(403);
    expect((await CA.post('/api/teams', { tournament_id: TA, name: 'Captain FC' })).status).toBe(403);
    expect((await CA.patch(`/api/tournaments/${TA}`, { name: 'Captain Cup' })).status).toBe(403);
    expect((await CA.patch(`/api/tournaments/${TA}/settings`, { bid_increment: 1 })).status).toBe(403);
    expect((await CA.post('/api/players', { tournament_id: TA, full_name: 'Ringer', position: 'FWD' })).status).toBe(403);
    expect((await CA.get(`/api/admin/captains?tournament_id=${TA}`)).status).toBe(403);
    expect((await upload(CA, TA, 'team-logos')).status).toBe(403);
    expect((await CA.patch(`/api/matches/${taMatch}/score`, { home_score: 5, away_score: 0 })).status).toBe(403);
  });

  it('19: CA edits only the name, colours and logo of A1', async () => {
    const r = await CA.patch<{ name: string }>(`/api/teams/${F.teamsA[0]}`, { name: 'A Team 1 (renamed)', primary_color: '#123456' });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe('A Team 1 (renamed)');
    expect((await CA.patch(`/api/teams/${F.teamsA[0]}`, { captain_user_id: F.captainB.userId })).status).toBe(403);
    expect((await CA.patch(`/api/teams/${F.teamsA[0]}`, { tournament_id: TB })).status).toBe(403);
    expect((await CA.patch(`/api/teams/${F.teamsA[1]}`, { name: 'Not mine' })).status).toBe(403);
    expect((await CA.patch(`/api/teams/${F.teamsB[0]}`, { name: 'Not mine' })).status).toBe(403);
    expect((await CA.del(`/api/teams/${F.teamsA[0]}`)).status).toBe(403);
    expect((await A.patch(`/api/teams/${F.teamsA[0]}`, { name: 'A Team 1' })).status).toBe(200);
  });
});

describe('visibility (rows 20-23)', () => {
  const tbReads = () => [
    `/api/tournament?slug=${F.TB.slug}`,
    `/api/tournaments/${TB}/teams`,
    `/api/tournaments/${TB}/players`,
    `/api/tournaments/${TB}/auction`,
    `/api/tournaments/${TB}/auction-players`,
    `/api/tournaments/${TB}/matches`,
    `/api/tournaments/${TB}/standings`,
    `/api/teams/${F.teamsB[0]}`,
    `/api/auctions/${tbAuction}/bids`,
  ];

  it('20: X, A, A2 and CA get 404 on every TB read', async () => {
    for (const [who, c] of [['X', X], ['A', A], ['A2', A2], ['CA', CA]] as const) {
      for (const p of tbReads()) expect((await c.get(p)).status, `${who} ${p}`).toBe(404);
    }
  });

  it('21: X, A and CA cannot open the TB socket', async () => {
    for (const c of [X, A, CA]) expect(await wsStatus(c, `/api/realtime/${TB}?topics=auction`)).toBe(404);
  });

  it('22: B and CB read TB and open its socket', async () => {
    for (const [who, c] of [['B', B], ['CB', CB]] as const) {
      for (const p of tbReads()) expect((await c.get(p)).status, `${who} ${p}`).toBe(200);
      expect(await wsStatus(c, `/api/realtime/${TB}?topics=auction,matches`)).toBe(101);
    }
    const asB = await B.get<TournamentBundle>(`/api/tournament?slug=${F.TB.slug}`);
    expect(asB.body.viewer).toEqual({ role: 'owner', team_id: null });
    const asCB = await CB.get<TournamentBundle>(`/api/tournament?slug=${F.TB.slug}`);
    expect(asCB.body.viewer).toEqual({ role: 'captain', team_id: F.captainB.teamId });
  });

  it('23: X reads everything on TA; no slug serves the default tournament', async () => {
    const reads = [
      `/api/tournament?slug=${F.TA.slug}`,
      `/api/tournaments/${TA}/teams`,
      `/api/tournaments/${TA}/players`,
      `/api/tournaments/${TA}/auction`,
      `/api/tournaments/${TA}/auction-players`,
      `/api/tournaments/${TA}/matches`,
      `/api/tournaments/${TA}/standings`,
      `/api/teams/${F.teamsA[0]}`,
      `/api/auctions/${taAuction}/bids`,
    ];
    for (const p of reads) expect((await X.get(p)).status, p).toBe(200);
    expect(await wsStatus(X, `/api/realtime/${TA}?topics=auction`)).toBe(101);
    const def = await X.get<TournamentBundle>('/api/tournament');
    expect(def.status).toBe(200);
    expect(def.body.tournament.id).toBe(TA);
    expect(def.body.viewer.role).toBeNull();
    // B is signed in and owns TB, but the default is still TA.
    expect((await B.get<TournamentBundle>('/api/tournament')).body.tournament.id).toBe(TA);
    expect((await X.get('/api/tournament?slug=no-such-cup')).status).toBe(404);
  });
});

describe('signed out: every write is 401 (row 24)', () => {
  it('answers 401 before looking at ids or bodies', async () => {
    const writes: [string, string, unknown?][] = [
      ['PATCH', `/api/tournaments/${TA}`, { name: 'x' }],
      ['PATCH', `/api/tournaments/${TA}/settings`, { bid_increment: 1 }],
      ['POST', '/api/teams', { tournament_id: TA, name: 'x' }],
      ['PATCH', `/api/teams/${F.teamsA[0]}`, { name: 'x' }],
      ['PATCH', '/api/teams/no-such-team', { name: 'x' }],
      ['DELETE', `/api/teams/${F.teamsA[1]}`],
      ['DELETE', '/api/teams/no-such-team'],
      ['POST', '/api/players', { tournament_id: TA, full_name: 'x', position: 'MID' }],
      ['PATCH', `/api/players/${F.playersA[1]}`, { full_name: 'x' }],
      ['DELETE', `/api/players/${F.playersA[1]}`],
      ['DELETE', '/api/players/no-such-player'],
      ['GET', `/api/captains?tournament_id=${TA}`],
      ['GET', `/api/admin/captains?tournament_id=${TA}`],
      ['GET', '/api/admin/captains'],
      ['POST', '/api/admin/captains', { team_id: F.teamsA[1], display_name: 'x' }],
      ['POST', `/api/admin/captains/${F.captainA.userId}/invite`],
      ['DELETE', `/api/admin/captains/${F.captainA.userId}/invite`],
      ['POST', '/api/admin/captains/no-such-captain/invite'],
      ['POST', '/api/admin/invites/regenerate', { tournament_id: TA }],
      ['POST', '/api/admin/import/teams', { tournament_id: TA, ...teamsCsv(['x']) }],
      ['POST', '/api/admin/import/players', { tournament_id: TA, ...playersCsv(['x']) }],
      ['POST', `/api/tournaments/${TA}/auction/bid`, { player_id: F.playersA[1], team_id: F.teamsA[0], amount: 100 }],
      ['POST', `/api/tournaments/${TA}/auction/sell`, { player_id: F.playersA[1] }],
      ['POST', `/api/tournaments/${TA}/auction/unsold`, { player_id: F.playersA[1] }],
      ['POST', `/api/tournaments/${TA}/auction/nominate`, { random: true }],
      ['POST', `/api/tournaments/${TA}/auction/status`, { status: 'active' }],
      ['POST', '/api/matches', { tournament_id: TA, home_team_id: F.teamsA[0], away_team_id: F.teamsA[1] }],
      ['POST', `/api/tournaments/${TA}/fixtures/generate`, { format: 'round_robin', start: '2027-01-01T10:00:00Z' }],
      ['PATCH', `/api/matches/${taMatch}/status`, { status: 'live' }],
      ['PATCH', `/api/matches/${taMatch}/score`, { home_score: 1, away_score: 0 }],
      ['PATCH', '/api/matches/no-such-match/score', { home_score: 1, away_score: 0 }],
      ['POST', `/api/matches/${taMatch}/events`, { team_id: F.teamsA[0], event_type: 'goal' }],
      ['POST', `/api/matches/${taMatch}/finalize`, { home_score: 1, away_score: 0 }],
    ];
    for (const [method, path, body] of writes) {
      expect((await X.request(method, path, body)).status, `${method} ${path}`).toBe(401);
    }
    expect((await upload(X, TA)).status).toBe(401);
  });
});

describe('owner and co-admin work inside their own tournament', () => {
  it('a co-admin edits TA but only the owner changes its link or visibility', async () => {
    expect((await A2.patch(`/api/tournaments/${TA}`, { name: 'Alpha Cup (co-admin)' })).status).toBe(200);
    expect((await A2.patch(`/api/tournaments/${TA}`, { slug: 'alpha-cup-2' })).status).toBe(403);
    expect((await A2.patch(`/api/tournaments/${TA}`, { is_public: false })).status).toBe(403);
    // A full-form save sends the current slug and visibility back: allowed.
    expect((await A2.patch(`/api/tournaments/${TA}`, { name: 'Alpha Cup', slug: F.TA.slug, is_public: true })).status).toBe(200);
  });

  it('the owner gets slug validation', async () => {
    expect((await A.patch(`/api/tournaments/${TA}`, { slug: 'Not A Slug' })).status).toBe(400);
    expect((await A.patch(`/api/tournaments/${TA}`, { slug: 'admin' })).status).toBe(400);
    const taken = await A.patch<{ code: string }>(`/api/tournaments/${TA}`, { slug: F.TB.slug });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('slug_taken');
  });

  it('settings: bid timer goes to the auction, max_teams is capped', async () => {
    const r = await A2.patch(`/api/tournaments/${TA}/settings`, { timer_seconds: 45, bid_increment: 10 });
    expect(r.status).toBe(200);
    expect((await X.get<Auction>(`/api/tournaments/${TA}/auction`)).body.timer_seconds).toBe(45);
    expect((await A.patch(`/api/tournaments/${TA}/settings`, { timer_seconds: 5 })).status).toBe(400);
    expect((await A.patch(`/api/tournaments/${TA}/settings`, { timer_seconds: 121 })).status).toBe(400);
    expect((await A.patch(`/api/tournaments/${TA}/settings`, { max_teams: 33 })).status).toBe(400);
    expect((await A.patch(`/api/tournaments/${TA}/settings`, { max_teams: 32, timer_seconds: 30 })).status).toBe(200);
  });

  it('a co-admin creates and removes a player', async () => {
    const p = await A2.post<{ id: string }>('/api/players', { tournament_id: TA, full_name: 'Temp Player', position: 'DEF' });
    expect(p.status).toBe(201);
    expect((await A2.patch(`/api/players/${p.body.id}`, { nickname: 'Temp' })).status).toBe(200);
    expect((await A2.del(`/api/players/${p.body.id}`)).status).toBe(200);
    expect((await A2.del(`/api/players/${p.body.id}`)).status).toBe(404);
  });

  it('match events only take players of the same tournament', async () => {
    const foreign = await A.post<{ code: string }>(`/api/matches/${taMatch}/events`, {
      team_id: F.teamsA[0],
      player_id: F.playersB[2],
      event_type: 'goal',
      minute: 3,
    });
    expect(foreign.status).toBe(422);
    expect(foreign.body.code).toBe('bad_reference');
    const assist = await A.post(`/api/matches/${taMatch}/events`, {
      team_id: F.teamsA[0],
      player_id: F.playersA[2],
      assist_player_id: F.playersB[3],
      event_type: 'goal',
      minute: 3,
    });
    expect(assist.status).toBe(422);
    const ok = await A2.post(`/api/matches/${taMatch}/events`, { team_id: F.teamsA[0], player_id: F.playersA[2], event_type: 'goal', minute: 3 });
    expect(ok.status).toBe(201);
    expect((await A2.patch(`/api/matches/${taMatch}/status`, { status: 'live' })).status).toBe(200);
    expect((await A.post(`/api/matches/${taMatch}/finalize`, { home_score: 1, away_score: 0 })).status).toBe(200);
  });

  it('captains: create, regenerate and revoke within TA only', async () => {
    const link = await A2.post<{ captain_user_id: string; url: string }>('/api/admin/captains', {
      team_id: F.teamsA[1],
      display_name: 'Captain of A2',
    });
    expect(link.status).toBe(201);
    const id = link.body.captain_user_id;
    // The new captain is bound to TA.
    const me = await captain(link.body.url.split('#')[1]);
    expect((await me.get<TournamentBundle>(`/api/tournament?slug=${F.TA.slug}`)).body.viewer).toEqual({ role: 'captain', team_id: F.teamsA[1] });
    expect((await me.get(`/api/tournament?slug=${F.TB.slug}`)).status).toBe(404);
    // B cannot see or touch it.
    expect((await B.post(`/api/admin/captains/${id}/invite`)).status).toBe(404);
    expect((await B.del(`/api/admin/captains/${id}/invite`)).status).toBe(404);
    expect((await B.get<{ id: string }[]>(`/api/admin/captains?tournament_id=${TB}`)).body.map(r => r.id)).not.toContain(id);
    expect((await A.post(`/api/admin/captains/${id}/invite`)).status).toBe(201);
    expect((await A.del(`/api/admin/captains/${id}/invite`)).status).toBe(200);
    expect((await A.post('/api/admin/captains/no-such-captain/invite')).status).toBe(404);
  });

  it('CSV import binds new captains to the tournament', async () => {
    const r = await A.post<{ invites: { captain_user_id: string }[] }>('/api/admin/import/teams', {
      tournament_id: TA,
      ...teamsCsv(['Imported FC'], { captain_name: 'Imported Captain' }),
    });
    expect(r.status).toBe(201);
    const capId = r.body.invites[0].captain_user_id;
    expect((await A.get<Profile[]>(`/api/captains?tournament_id=${TA}`)).body.map(p => p.id)).toContain(capId);
    expect((await B.get<Profile[]>(`/api/captains?tournament_id=${TB}`)).body.map(p => p.id)).not.toContain(capId);
  });

  it('caps: 32 teams and 400 players per tournament, also through imports', async () => {
    const teams = (await A.get<unknown[]>(`/api/tournaments/${TA}/teams`)).body.length;
    const tooManyTeams = Array.from({ length: 33 - teams }, (_, i) => `Cap Team ${i + 1}`);
    const t = await A.post<{ code: string }>('/api/admin/import/teams', { tournament_id: TA, ...teamsCsv(tooManyTeams) });
    expect(t.status).toBe(403);
    expect(t.body.code).toBe('quota_teams');
    expect((await A.get<unknown[]>(`/api/tournaments/${TA}/teams`)).body.length).toBe(teams);

    const players = (await A.get<unknown[]>(`/api/tournaments/${TA}/players`)).body.length;
    const tooManyPlayers = Array.from({ length: 401 - players }, (_, i) => `Cap Player ${i + 1}`);
    const p = await A.post<{ code: string }>('/api/admin/import/players', { tournament_id: TA, ...playersCsv(tooManyPlayers) });
    expect(p.status).toBe(403);
    expect(p.body.code).toBe('quota_players');
    expect((await A.get<unknown[]>(`/api/tournaments/${TA}/players`)).body.length).toBe(players);
  });

  it('media uploads count against the tournament', async () => {
    const before = (await A.get<TournamentBundle>(`/api/tournament?slug=${F.TA.slug}`)).body.tournament as Tournament;
    const r = await upload(A2, TA, 'team-logos');
    expect(r.status).toBe(201);
    expect(r.body.key).toMatch(new RegExp(`^team-logos/${TA}/`));
    const after = (await A.get<TournamentBundle>(`/api/tournament?slug=${F.TA.slug}`)).body.tournament as Tournament;
    expect(after.media_count).toBe((before.media_count ?? 0) + 1);
    expect(after.media_bytes).toBe((before.media_bytes ?? 0) + PNG.byteLength);
    expect((await upload(A, 'no-such-tournament')).status).toBe(403);
  });
});
