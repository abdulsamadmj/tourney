/**
 * WP2: tournaments as tenants: list, slug check, create (limits), delete, transfer.
 * Security matrix rows 25, 26, 28, 29, 30, 32 (docs/design/MULTI_TENANT.md section 8.2).
 * Destructive cases run on tournaments created here; the shared fixtures stay as seeded.
 */
import { describe, expect, it } from 'vitest';
import type { Auction } from '../../../src/types/database.types';
import type { MembersList, SessionPayload, SlugCheck, TournamentBundle, TournamentSummary } from '../../../src/types/tenancy';
import { BASE, type Client, addTeamWithCaptain, anon, captain, createTournament, fixtures, login, signUp } from './harness';

type ErrorBody = { error: string; code: string; details?: { field?: string; reason?: string; suggestion?: string } };

/** Owner `owner` gets `who` in as co-admin through an invite link. */
async function addCoAdmin(owner: Client, tournamentId: string, who: Client): Promise<void> {
  const link = await owner.post<{ url: string }>(`/api/tournaments/${tournamentId}/member-invites`, {});
  expect(link.status).toBe(201);
  const r = await who.post('/api/member-invites/accept', { token: link.body.url.split('#')[1] });
  expect(r.status).toBe(200);
}

describe('GET /api/tournaments', () => {
  it('lists only my memberships, with counts (row 29)', async () => {
    const a = await login(fixtures.A);
    const r = await a.get<TournamentSummary[]>('/api/tournaments');
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toMatchObject({
      tournament_id: fixtures.TA.id,
      slug: fixtures.TA.slug,
      role: 'owner',
      is_public: true,
    });
    // The fixtures are shared across API test files (authz.api.ts adds teams and changes the
    // auction status of TA), so check the counts against the seed as lower bounds.
    expect(r.body[0].team_count).toBeGreaterThanOrEqual(2);
    expect(r.body[0].player_count).toBeGreaterThanOrEqual(4);
    expect(['pending', 'active', 'paused', 'completed']).toContain(r.body[0].auction_status);
    const a2 = await login(fixtures.A2);
    expect((await a2.get<TournamentSummary[]>('/api/tournaments')).body.map(t => [t.slug, t.role])).toEqual([[fixtures.TA.slug, 'admin']]);
  });

  it('owner first, then newest; captains get an empty list; signed out 401', async () => {
    const u = await signUp('order');
    const first = await createTournament(u);
    const second = await createTournament(u);
    const other = await signUp('other');
    const theirs = await createTournament(other);
    await addCoAdmin(other, theirs.tournament.id, u);
    const list = (await u.get<TournamentSummary[]>('/api/tournaments')).body;
    expect(list.map(t => [t.tournament_id, t.role])).toEqual([
      [second.tournament.id, 'owner'],
      [first.tournament.id, 'owner'],
      [theirs.tournament.id, 'admin'],
    ]);
    const ca = await captain(fixtures.captainA.inviteToken);
    expect((await ca.get('/api/tournaments')).body).toEqual([]);
    expect((await anon().get('/api/tournaments')).status).toBe(401);
  });
});

describe('GET /api/slug-check', () => {
  it('available, taken (with a suggestion), reserved, invalid', async () => {
    const a = await login(fixtures.A);
    const check = async (slug: string) => (await a.get<SlugCheck>(`/api/slug-check?slug=${encodeURIComponent(slug)}`)).body;
    const free = `free-${crypto.randomUUID().slice(0, 8)}`;
    expect(await check(free)).toEqual({ slug: free, available: true });
    expect(await check(fixtures.TA.slug)).toEqual({ slug: fixtures.TA.slug, available: false, reason: 'taken', suggestion: `${fixtures.TA.slug}-2` });
    expect(await check('dashboard')).toMatchObject({ available: false, reason: 'reserved' });
    const bad = await check('My Cup!');
    expect(bad).toMatchObject({ available: false, reason: 'invalid', suggestion: 'my-cup' });
  });

  it('needs an organiser session', async () => {
    expect((await anon().get('/api/slug-check?slug=abc')).status).toBe(401);
    const ca = await captain(fixtures.captainA.inviteToken);
    expect((await ca.get('/api/slug-check?slug=abc')).status).toBe(403);
  });
});

describe('POST /api/tournaments', () => {
  it('creates tournament, settings, auction and owner membership in one go', async () => {
    const u = await signUp('creator');
    const slug = `round-trip-${crypto.randomUUID().slice(0, 6)}`;
    const b = await createTournament(u, {
      name: 'Round Trip Cup',
      slug,
      tournament_date: '2027-03-14',
      venue_name: 'Turf 9',
      is_public: false,
      timer_seconds: 45,
      settings: { max_teams: 8, token_budget_per_team: 600, min_squad_size: 5, max_squad_size: 8, format: 'round_robin' },
    });
    expect(b.viewer).toEqual({ role: 'owner', team_id: null });
    expect(b.tournament).toMatchObject({ name: 'Round Trip Cup', slug, status: 'registration', is_public: false, tournament_date: '2027-03-14', venue_name: 'Turf 9' });
    expect(b.settings).toMatchObject({ tournament_id: b.tournament.id, max_teams: 8, token_budget_per_team: 600, max_squad_size: 8, format: 'round_robin', bid_increment: 10 });

    const auction = await u.get<Auction>(`/api/tournaments/${b.tournament.id}/auction`);
    expect(auction.body).toMatchObject({ status: 'pending', timer_seconds: 45 });
    const got = await u.get<TournamentBundle>(`/api/tournament?slug=${slug}`);
    expect([got.status, got.body.viewer.role]).toEqual([200, 'owner']);
    const me = await u.get<SessionPayload>('/api/auth/me');
    expect(me.body.memberships.map(m => [m.slug, m.role])).toEqual([[slug, 'owner']]);
    // The slug is now taken; a private tournament stays hidden from others.
    expect((await u.get<SlugCheck>(`/api/slug-check?slug=${slug}`)).body.reason).toBe('taken');
    expect((await anon().get(`/api/tournaments/${b.tournament.id}/teams`)).status).toBe(404);
  });

  it('rejects reserved, invalid and taken slugs and out-of-range settings', async () => {
    const u = await signUp('badslug');
    const post = (body: Record<string, unknown>) => u.post<ErrorBody>('/api/tournaments', { name: 'Some Cup', ...body });
    const reserved = await post({ slug: 'admin' });
    expect([reserved.status, reserved.body.details?.reason]).toEqual([400, 'reserved']);
    const invalid = await post({ slug: '-bad-' });
    expect([invalid.status, invalid.body.details?.reason]).toEqual([400, 'invalid']);
    const taken = await post({ slug: fixtures.TA.slug });
    expect([taken.status, taken.body.code, taken.body.details?.suggestion]).toEqual([409, 'slug_taken', `${fixtures.TA.slug}-2`]);
    expect((await post({ slug: 'ok-slug-x1', settings: { max_teams: 33 } })).status).toBe(400);
    expect((await post({ slug: 'ok-slug-x1', timer_seconds: 5 })).status).toBe(400);
    expect((await post({ slug: 'ok-slug-x1', owner: 'me' })).status).toBe(400);
    expect((await u.get<TournamentSummary[]>('/api/tournaments')).body).toEqual([]);
  });

  it(`caps owned tournaments at 3 (row 30), and frees a slot on delete`, async () => {
    const u = await signUp('quota');
    const made = [];
    for (let i = 0; i < 3; i++) made.push(await createTournament(u));
    const fourth = await u.post<ErrorBody>('/api/tournaments', { name: 'Fourth', slug: `fourth-${crypto.randomUUID().slice(0, 6)}` });
    expect([fourth.status, fourth.body.code]).toEqual([403, 'quota_tournaments']);
    expect((await u.del(`/api/tournaments/${made[0].tournament.id}`, { confirm_name: made[0].tournament.name })).status).toBe(200);
    await createTournament(u);
  });

  it('is for organisers only (row 28)', async () => {
    const ca = await captain(fixtures.captainA.inviteToken);
    expect((await ca.post('/api/tournaments', { name: 'Captain Cup', slug: 'captain-cup-x' })).status).toBe(403);
    expect((await anon().post('/api/tournaments', { name: 'Anon Cup', slug: 'anon-cup-x' })).status).toBe(401);
  });
});

describe('DELETE /api/tournaments/:id', () => {
  it('owner only: co-admins and other owners get 403 (rows 25, 26)', async () => {
    const a2 = await login(fixtures.A2);
    expect((await a2.del(`/api/tournaments/${fixtures.TA.id}`, { confirm_name: 'Alpha Cup' })).status).toBe(403);
    const a = await login(fixtures.A);
    expect((await a.del(`/api/tournaments/${fixtures.TB.id}`, { confirm_name: 'Bravo Cup' })).status).toBe(403);
    expect((await anon().del(`/api/tournaments/${fixtures.TA.id}`, { confirm_name: 'Alpha Cup' })).status).toBe(401);
    expect((await anon().get(`/api/tournament?slug=${fixtures.TA.slug}`)).status).toBe(200);
  });

  it('needs the exact name', async () => {
    const u = await signUp('confirm');
    const t = await createTournament(u, { name: 'Exact Name Cup' });
    const r = await u.del<ErrorBody>(`/api/tournaments/${t.tournament.id}`, { confirm_name: 'exact name cup' });
    expect([r.status, r.body.code]).toEqual([400, 'name_mismatch']);
    expect((await u.del(`/api/tournaments/${t.tournament.id}`, {})).status).toBe(400);
    expect((await u.del(`/api/tournaments/${t.tournament.id}`, { confirm_name: 'Exact Name Cup' })).status).toBe(200);
    expect((await u.get(`/api/tournament?slug=${t.tournament.slug}`)).status).toBe(404);
    expect((await u.get<TournamentSummary[]>('/api/tournaments')).body).toEqual([]);
  });

  it('is refused while the auction is live', async () => {
    const u = await signUp('live');
    const t = await createTournament(u);
    const id = t.tournament.id;
    expect((await u.post(`/api/tournaments/${id}/auction/status`, { status: 'active' })).status).toBe(200);
    const r = await u.del<ErrorBody>(`/api/tournaments/${id}`, { confirm_name: t.tournament.name });
    expect([r.status, r.body.code]).toEqual([409, 'auction_live']);
    expect((await u.post(`/api/tournaments/${id}/auction/status`, { status: 'paused' })).status).toBe(200);
    expect((await u.del(`/api/tournaments/${id}`, { confirm_name: t.tournament.name })).status).toBe(200);
  });

  it("removes its captains (their sessions end, row 32), co-admins' access and its media", async () => {
    const u = await signUp('wipe');
    const t = await createTournament(u);
    const id = t.tournament.id;
    const { captain: cap } = await addTeamWithCaptain(u, id);
    expect((await cap.get<SessionPayload>('/api/auth/me')).body.captainTournament?.id).toBe(id);
    const helper = await signUp('helper');
    await addCoAdmin(u, id, helper);

    // A WebP with valid magic bytes, uploaded under player-photos/<id>/.
    const webp = new Uint8Array(32);
    webp.set(new TextEncoder().encode('RIFF'), 0);
    webp.set(new TextEncoder().encode('WEBP'), 8);
    const up = await fetch(`${BASE}/api/media/player-photos?tournament_id=${id}`, {
      method: 'POST',
      headers: { cookie: `tf_session=${u.cookie}`, 'content-type': 'image/webp' },
      body: webp,
    });
    expect(up.status).toBe(201);
    const { url } = (await up.json()) as { url: string };
    // /media responses are edge-cached by full URL, so every probe uses its own query string.
    expect((await fetch(`${BASE}${url}?probe=before`)).status).toBe(200);

    expect((await u.del(`/api/tournaments/${id}`, { confirm_name: t.tournament.name })).status).toBe(200);
    expect((await cap.get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
    expect((await helper.get<SessionPayload>('/api/auth/me')).body.memberships).toEqual([]);
    // R2 cleanup runs after the response (waitUntil).
    let mediaStatus = 200;
    for (let i = 0; i < 25 && mediaStatus !== 404; i++) {
      await new Promise(r => setTimeout(r, 200));
      mediaStatus = (await fetch(`${BASE}${url}?probe=after-${i}`)).status;
    }
    expect(mediaStatus).toBe(404);
  });
});

describe('POST /api/tournaments/:id/transfer', () => {
  it('hands ownership to a co-admin and keeps exactly one owner', async () => {
    const owner = await signUp('from');
    const heir = await signUp('to');
    const t = await createTournament(owner);
    const id = t.tournament.id;
    await addCoAdmin(owner, id, heir);

    const stranger = await owner.post<ErrorBody>(`/api/tournaments/${id}/transfer`, { user_id: fixtures.A.userId });
    expect([stranger.status, stranger.body.code]).toEqual([400, 'not_a_member']);
    expect((await owner.post(`/api/tournaments/${id}/transfer`, { user_id: owner.userId })).status).toBe(400);
    expect((await heir.post(`/api/tournaments/${id}/transfer`, { user_id: heir.userId })).status).toBe(403);

    expect((await owner.post(`/api/tournaments/${id}/transfer`, { user_id: heir.userId })).status).toBe(200);
    const members = (await heir.get<MembersList>(`/api/tournaments/${id}/members`)).body.members;
    expect(members.filter(m => m.role === 'owner').map(m => m.user_id)).toEqual([heir.userId]);
    expect(members.find(m => m.user_id === owner.userId)?.role).toBe('admin');

    // The old owner is a co-admin now: owner-only actions are gone, on the same session.
    expect((await owner.del(`/api/tournaments/${id}`, { confirm_name: t.tournament.name })).status).toBe(403);
    expect((await owner.post(`/api/tournaments/${id}/transfer`, { user_id: owner.userId })).status).toBe(403);
    expect((await heir.post(`/api/tournaments/${id}/transfer`, { user_id: owner.userId })).status).toBe(200);
  });

  it('co-admins cannot transfer (row 25)', async () => {
    const a2 = await login(fixtures.A2);
    expect((await a2.post(`/api/tournaments/${fixtures.TA.id}/transfer`, { user_id: fixtures.A2.userId })).status).toBe(403);
  });
});
