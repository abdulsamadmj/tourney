/**
 * Captain phone numbers for sending captain links on WhatsApp from the Teams page, and where a
 * captain link lands. A captain is a player (migration 0020): their number is their player's phone,
 * one number, edited from the Captains page (PATCH /api/admin/captains) or the Players page alike.
 * The tournament's admins set and read it (POST / PATCH /api/admin/captains, GET
 * /api/admin/captains, GET /api/captains); the captain sees their own (session, own squad); nobody
 * else ever gets it: the public, other captains, organisers of other tournaments. A captain link
 * opens the team's player list, or the bidding console while the auction is live.
 */
import { describe, expect, it } from 'vitest';
import type { Profile, Team } from '../../../src/types/database.types';
import type { TournamentBundle } from '../../../src/types/tenancy';
import { Client, addTeamWithCaptain, anon, captain, createTournament, signUp } from './harness';
import { lit, sql } from './localD1';

type CaptainItem = { id: string; display_name: string; phone: string | null; player_id: string | null };
type PlayerRow = { id: string; full_name: string; phone?: string | null };
type Link = { captain_user_id: string; url: string };
type ErrorBody = { error: string; code: string };

const A_PHONE = '+919876511111';
const B_PHONE = '+447700900456';
const tokenOf = (url: string) => url.split('#')[1] ?? '';
const phonesIn = (body: unknown): string[] => [...JSON.stringify(body).matchAll(/"phone":\s*"([^"]*)"/g)].map(m => m[1]);
const mentions = (body: unknown, ...numbers: string[]) => numbers.some(n => JSON.stringify(body).includes(n.slice(1)));

async function world(tag: string) {
  const owner = await signUp(`cap-phone-${tag}`);
  const bundle = await createTournament(owner);
  const T = bundle.tournament.id;
  const teamA = (await owner.post<Team>('/api/teams', { tournament_id: T, name: `Phone A ${tag}` })).body;
  const madeA = await owner.post<Link>('/api/admin/captains', { team_id: teamA.id, display_name: 'Aibel', phone: '98765 11111' });
  expect(madeA.status, JSON.stringify(madeA.body)).toBe(201);
  const b = await addTeamWithCaptain(owner, T, `Phone B ${tag}`, { player: true });
  const capA = await captain(tokenOf(madeA.body.url));
  return { owner, T, slug: bundle.tournament.slug, teamA, idA: madeA.body.captain_user_id, urlA: madeA.body.url, capA, b };
}

describe('captain phone: set, normalise, validate', () => {
  it('create takes a phone; PATCH normalises, clears with "" or null, and refuses bad numbers', async () => {
    const w = await world('crud');
    const listed = async () => (await w.owner.get<CaptainItem[]>(`/api/admin/captains?tournament_id=${w.T}`)).body;
    expect((await listed()).find(c => c.id === w.idA)?.phone).toBe(A_PHONE);
    expect((await listed()).find(c => c.id === w.b.captainUserId)?.phone).toBeNull();

    const set = await w.owner.patch<CaptainItem>(`/api/admin/captains/${w.b.captainUserId}`, { phone: '+44 7700-900456' });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.phone).toBe(B_PHONE);
    expect((await listed()).find(c => c.id === w.b.captainUserId)?.phone).toBe(B_PHONE);
    // GET /api/captains (the team captain picker; the Teams page reads phones from it) carries it too.
    const picker = (await w.owner.get<Profile[]>(`/api/captains?tournament_id=${w.T}`)).body;
    expect(Object.fromEntries(picker.map(p => [p.id, p.phone]))).toMatchObject({ [w.idA]: A_PHONE, [w.b.captainUserId]: B_PHONE });

    expect((await w.owner.patch<CaptainItem>(`/api/admin/captains/${w.b.captainUserId}`, { phone: '' })).body.phone).toBeNull();
    expect((await w.owner.patch<CaptainItem>(`/api/admin/captains/${w.b.captainUserId}`, { phone: '0044 7700 900456' })).body.phone).toBe(B_PHONE);
    expect((await w.owner.patch<CaptainItem>(`/api/admin/captains/${w.b.captainUserId}`, { phone: null })).body.phone).toBeNull();

    for (const phone of ['12345', 'call me', 9876511111, '+0 98765 11111']) {
      const r = await w.owner.patch<ErrorBody>(`/api/admin/captains/${w.idA}`, { phone });
      expect([r.status, r.body.code], String(phone)).toEqual([400, 'bad_request']);
      expect(r.body.error).toMatch(/^phone /);
    }
    expect((await w.owner.patch<ErrorBody>(`/api/admin/captains/${w.idA}`, {})).status).toBe(400);
    const badCreate = await w.owner.post<ErrorBody>('/api/admin/captains', { team_id: (await w.owner.post<Team>('/api/teams', { tournament_id: w.T, name: 'Bad Phone FC' })).body.id, display_name: 'X', phone: '123' });
    expect([badCreate.status, badCreate.body.code]).toEqual([400, 'bad_request']);
    expect((await listed()).find(c => c.id === w.idA)?.phone).toBe(A_PHONE);
  });

  it('only the tournament managers can set it', async () => {
    const w = await world('authz');
    const stranger = await signUp('cap-phone-stranger');
    expect((await stranger.patch(`/api/admin/captains/${w.idA}`, { phone: '9999999999' })).status).toBe(404);
    expect([403, 404]).toContain((await w.capA.patch(`/api/admin/captains/${w.idA}`, { phone: '9999999999' })).status);
    expect([403, 404]).toContain((await w.b.captain.patch(`/api/admin/captains/${w.idA}`, { phone: '9999999999' })).status);
    expect((await new Client().patch(`/api/admin/captains/${w.idA}`, { phone: '9999999999' })).status).toBe(401);
    const list = (await w.owner.get<CaptainItem[]>(`/api/admin/captains?tournament_id=${w.T}`)).body;
    expect(list.find(c => c.id === w.idA)?.phone).toBe(A_PHONE);
  });
});

describe("captain phone is the captain's player's phone", () => {
  it('one number: the Captains page and the Players page edit the same phone; clearing it leaves none', async () => {
    const w = await world('fromplayer');
    const listed = async () => (await w.owner.get<CaptainItem[]>(`/api/admin/captains?tournament_id=${w.T}`)).body;
    const capB = (await listed()).find(c => c.id === w.b.captainUserId)!;
    expect(capB.phone).toBeNull();
    expect(capB.player_id).toBeTruthy();
    const playerPhone = async (id: string) => (await w.owner.get<PlayerRow[]>(`/api/tournaments/${w.T}/players`)).body.find(p => p.id === id)?.phone ?? null;

    // Entered on the players list: the captain lists show it.
    expect((await w.owner.patch(`/api/players/${capB.player_id}`, { phone: '+44 7700 900456' })).status).toBe(200);
    expect((await listed()).find(c => c.id === w.b.captainUserId)?.phone).toBe(B_PHONE);
    const picker = (await w.owner.get<Profile[]>(`/api/captains?tournament_id=${w.T}`)).body;
    expect(picker.find(p => p.id === w.b.captainUserId)).toMatchObject({ phone: B_PHONE, player_id: capB.player_id });
    // Saved on the Captains page: the player's number changes (no second number on the account).
    expect((await w.owner.patch<CaptainItem>(`/api/admin/captains/${w.b.captainUserId}`, { phone: '98765 22222' })).body.phone).toBe('+919876522222');
    expect(await playerPhone(capB.player_id!)).toBe('+919876522222');
    expect(sql<{ phone: string | null }>(`SELECT phone FROM profiles WHERE id = ${lit(w.b.captainUserId)}`)[0].phone).toBeNull();
    // Cleared on the players list: the captain has no number (nothing stale comes back).
    expect((await w.owner.patch(`/api/players/${capB.player_id}`, { phone: null })).status).toBe(200);
    expect((await listed()).find(c => c.id === w.b.captainUserId)?.phone).toBeNull();
    // Captains and the public still never see the admin lists.
    expect([401, 403, 404]).toContain((await w.capA.get(`/api/captains?tournament_id=${w.T}`)).status);
    expect([401, 403, 404]).toContain((await anon().get(`/api/admin/captains?tournament_id=${w.T}`)).status);
  });

  it('an account not linked to a player (from before 0020) still gets the same-name player\'s number, its own number first', async () => {
    const w = await world('legacy');
    // A captain account with no team and no player, as an orphan from before 0020.
    const orphan = crypto.randomUUID();
    const at = new Date().toISOString();
    sql(`INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES (${lit(orphan)}, ${lit(`${orphan}@captain.invalid`)}, '!no-password', ${lit(at)}, ${lit(at)});
         INSERT INTO profiles (id, display_name, role, tournament_id, created_at, updated_at) VALUES (${lit(orphan)}, 'Legacy Keeper', 'captain', ${lit(w.T)}, ${lit(at)}, ${lit(at)});`);
    const made = await w.owner.post('/api/players', { tournament_id: w.T, full_name: ' legacy keeper ', position: 'GK', registration_status: 'auction_pool', phone: '+44 7700 900456' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const listed = async () => (await w.owner.get<CaptainItem[]>(`/api/admin/captains?tournament_id=${w.T}`)).body.find(c => c.id === orphan)!;
    // Not linked (it captains no team), but the number is found by name, as before 0020.
    expect(await listed()).toMatchObject({ player_id: null, phone: B_PHONE, display_name: 'Legacy Keeper' });
    expect((await w.owner.patch<CaptainItem>(`/api/admin/captains/${orphan}`, { phone: '98765 33333' })).body.phone).toBe('+919876533333');
    expect((await listed()).phone).toBe('+919876533333');
  });
});

describe('captain phone privacy', () => {
  it('the captain sees their own number; other captains, organisers of other tournaments and the public never do', async () => {
    const w = await world('privacy');
    expect((await w.owner.patch(`/api/admin/captains/${w.b.captainUserId}`, { phone: B_PHONE })).status).toBe(200);

    const meA = (await w.capA.get<{ profile: Profile | null }>('/api/auth/me')).body;
    expect(meA.profile?.phone).toBe(A_PHONE);
    expect(mentions(meA, B_PHONE)).toBe(false);

    const other = await signUp('cap-phone-other');
    for (const [who, c] of [['anonymous', anon()], ['other organiser', other], ['captain B', w.b.captain], ['captain A', w.capA]] as const) {
      const answers = await Promise.all([
        c.get(`/api/tournaments/${w.T}/teams`),
        c.get(`/api/teams/${w.teamA.id}`),
        c.get(`/api/teams/${w.b.team.id}`),
        c.get(`/api/tournaments/${w.T}/auction`),
        c.get(`/api/tournaments/${w.T}/auction-players`),
        c.get(`/api/tournaments/${w.T}/matches`),
        c.get<TournamentBundle>(`/api/tournament?slug=${w.slug}`),
      ]);
      // A captain's number is their player's phone: they see it in their own squad (their own number), never the other's.
      const hidden = who === 'captain A' ? [B_PHONE] : who === 'captain B' ? [A_PHONE] : [A_PHONE, B_PHONE];
      for (const r of answers) expect(mentions(r.body, ...hidden), `${who}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(false);
      // The admin-only captain lists refuse them.
      expect([401, 403, 404], `${who} /api/captains`).toContain((await c.get(`/api/captains?tournament_id=${w.T}`)).status);
      expect([401, 403, 404], `${who} /api/admin/captains`).toContain((await c.get(`/api/admin/captains?tournament_id=${w.T}`)).status);
    }
    // Captain B's own session has their number, never A's.
    const meB = (await w.b.captain.get<{ profile: Profile | null }>('/api/auth/me')).body;
    expect(phonesIn(meB)).toEqual([B_PHONE]);
  });
});

describe('captain link landing', () => {
  it('opens the player list; while the auction is live, the bidding console; then the player list again', async () => {
    const w = await world('landing');
    const signIn = async (url: string) => (await new Client().post<{ redirect: string }>('/api/auth/invite', { token: tokenOf(url) })).body.redirect;
    expect(await signIn(w.urlA)).toBe(`/t/${w.slug}/captain/squad`);

    expect((await w.owner.post(`/api/tournaments/${w.T}/auction/status`, { status: 'active' })).status).toBe(200);
    const shared = (await w.owner.post<Link>(`/api/admin/captains/${w.idA}/invite/share`, {})).body;
    expect(await signIn(shared.url)).toBe(`/t/${w.slug}/captain/auction`);
    expect(await signIn(w.urlA)).toBe(`/t/${w.slug}/captain/auction`);

    expect((await w.owner.post(`/api/tournaments/${w.T}/auction/status`, { status: 'paused' })).status).toBe(200);
    expect(await signIn(shared.url)).toBe(`/t/${w.slug}/captain/squad`);
  });
});
