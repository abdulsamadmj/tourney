/**
 * Player phone numbers (migrations/0011_player_phone.sql): create / update / CSV import with
 * normalisation, validation errors, and who gets the number back. Only the tournament's owner,
 * co-admins and platform admins (every player) and the captain of the player's team (their own
 * squad) ever see `phone`; the public, other captains, organisers of other tournaments, the live
 * snapshot pushed over the realtime socket and Wrapped never do.
 */
import { describe, expect, it } from 'vitest';
import type { AuctionPlayer, Player, Team, TeamMember } from '../../../src/types/database.types';
import type { MemberInviteLink, TournamentBundle } from '../../../src/types/tenancy';
import { addTeamWithCaptain, anon, createTournament, platformAdmin, signUp, type Client } from './harness';

type TeamFull = Team & { members?: (TeamMember & { player?: Player })[] };
type ErrorBody = { error: string; code: string; details?: unknown };

const A_PHONE = '+919876500001';
const B_PHONE = '+919876500002';
const POOL_PHONE = '+447700900123';

/** Every phone in a JSON answer, wherever it sits. */
const phonesIn = (body: unknown): string[] => [...JSON.stringify(body).matchAll(/"phone":\s*"([^"]*)"/g)].map(m => m[1]);
const hasPhoneKey = (body: unknown) => /"phone"/.test(JSON.stringify(body));

const playersOf = (c: Client, T: string) => c.get<Player[]>(`/api/tournaments/${T}/players`);
const teamsOf = (c: Client, T: string) => c.get<TeamFull[]>(`/api/tournaments/${T}/teams`);
/** Name -> phone of the players whose answer carries the key, the team captains left out (they have no number here). */
const phoneMap = (players: Player[]) => Object.fromEntries(players.filter(p => 'phone' in p && !p.is_captain).map(p => [p.full_name, p.phone ?? null]));

/** Owner, two captained teams, a pre-registered player with a phone on each, a pool player with a phone, one without. */
async function world(tag: string) {
  const owner = await signUp(`phone-${tag}`);
  const bundle = await createTournament(owner);
  const T = bundle.tournament.id;
  const a = await addTeamWithCaptain(owner, T, `Phone A ${tag}`);
  const b = await addTeamWithCaptain(owner, T, `Phone B ${tag}`);
  const mk = async (body: Record<string, unknown>) => {
    const r = await owner.post<Player>('/api/players', { tournament_id: T, position: 'MID', ...body });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };
  const onA = await mk({ full_name: 'Asha A', registration_status: 'pre_registered', team_id: a.team.id, phone: '98765 00001' });
  const onB = await mk({ full_name: 'Bilal B', registration_status: 'pre_registered', team_id: b.team.id, phone: '+91 (98765) 00002' });
  const pool = await mk({ full_name: 'Pool P', phone: '+44 7700-900123' });
  const none = await mk({ full_name: 'No Phone', registration_status: 'pre_registered', team_id: a.team.id });
  return { owner, T, slug: bundle.tournament.slug, a, b, onA, onB, pool, none };
}

describe('player phone: create, update, validation', () => {
  it('normalises on create and update, clears with null or "", and leaves it alone when not sent', async () => {
    const w = await world('crud');
    // Answers to the admin carry the normalised number.
    expect(w.onA.phone).toBe(A_PHONE);
    expect(w.onB.phone).toBe(B_PHONE);
    expect(w.pool.phone).toBe(POOL_PHONE);
    expect(w.none.phone).toBeNull();

    const upd = await w.owner.patch<Player>(`/api/players/${w.none.id}`, { phone: '098765-00009' });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.phone).toBe('+919876500009');
    // Another edit that does not mention phone keeps it.
    expect((await w.owner.patch<Player>(`/api/players/${w.none.id}`, { nickname: 'Nine' })).body.phone).toBe('+919876500009');
    expect((await w.owner.patch<Player>(`/api/players/${w.none.id}`, { phone: '' })).body.phone).toBeNull();
    expect((await w.owner.patch<Player>(`/api/players/${w.none.id}`, { phone: '0091 98765 00010' })).body.phone).toBe('+919876500010');
    expect((await w.owner.patch<Player>(`/api/players/${w.none.id}`, { phone: null })).body.phone).toBeNull();
  });

  it('refuses numbers that are not 8-15 digits, letters and non-strings (400, nothing written)', async () => {
    const w = await world('invalid');
    for (const phone of ['12345', '+1234567890123456', 'call me', '98765abc01', '+0 98765 43210', 9876543210]) {
      const r = await w.owner.patch<ErrorBody>(`/api/players/${w.onA.id}`, { phone });
      expect([r.status, r.body.code], `${String(phone)}: ${JSON.stringify(r.body)}`).toEqual([400, 'bad_request']);
      expect(r.body.error).toMatch(/^phone /);
    }
    const created = await w.owner.post<ErrorBody>('/api/players', { tournament_id: w.T, full_name: 'Bad', position: 'GK', phone: '123' });
    expect([created.status, created.body.code]).toEqual([400, 'bad_request']);
    const list = (await playersOf(w.owner, w.T)).body;
    expect(list.some(p => p.full_name === 'Bad')).toBe(false);
    expect(list.find(p => p.id === w.onA.id)?.phone).toBe(A_PHONE);
  });

  it('a captain cannot write a phone (admin-only routes)', async () => {
    const w = await world('captain-write');
    expect((await w.a.captain.patch(`/api/players/${w.onA.id}`, { phone: '9999999999' })).status).toBe(403);
    expect((await playersOf(w.owner, w.T)).body.find(p => p.id === w.onA.id)?.phone).toBe(A_PHONE);
  });
});

describe('player phone: who sees it', () => {
  it('the owner sees every phone (players, teams, one team)', async () => {
    const w = await world('owner');
    expect(phoneMap((await playersOf(w.owner, w.T)).body)).toEqual({ 'Asha A': A_PHONE, 'Bilal B': B_PHONE, 'Pool P': POOL_PHONE, 'No Phone': null });
    expect(phonesIn((await teamsOf(w.owner, w.T)).body).sort()).toEqual([A_PHONE, B_PHONE]);
    expect(phonesIn((await w.owner.get(`/api/teams/${w.b.team.id}`)).body)).toEqual([B_PHONE]);
  });

  it('a co-admin and a platform admin see every phone', async () => {
    const w = await world('admins');
    const link = (await w.owner.post<MemberInviteLink>(`/api/tournaments/${w.T}/member-invites`, {})).body;
    const helper = await signUp('phone-coadmin');
    expect((await helper.post('/api/member-invites/accept', { token: link.url.split('#')[1] })).status).toBe(200);
    expect(phoneMap((await playersOf(helper, w.T)).body)).toEqual({ 'Asha A': A_PHONE, 'Bilal B': B_PHONE, 'Pool P': POOL_PHONE, 'No Phone': null });
    expect(phonesIn((await teamsOf(helper, w.T)).body).sort()).toEqual([A_PHONE, B_PHONE]);

    const P = await platformAdmin();
    expect(phonesIn((await playersOf(P, w.T)).body).sort()).toEqual([B_PHONE, A_PHONE, POOL_PHONE].sort());
    expect(phonesIn((await P.get(`/api/teams/${w.a.team.id}`)).body)).toEqual([A_PHONE]);
  });

  it('a captain sees the phones of their own squad only', async () => {
    const w = await world('captains');
    // Captain A: players list carries phone for A's squad only (with the key, null when unset), none for the rest.
    const asA = (await playersOf(w.a.captain, w.T)).body;
    expect(phoneMap(asA)).toEqual({ 'Asha A': A_PHONE, 'No Phone': null });
    expect(asA.find(p => p.id === w.onB.id)).not.toHaveProperty('phone');
    expect(asA.find(p => p.id === w.pool.id)).not.toHaveProperty('phone');
    // Teams list: A's members carry phones, B's do not.
    const teamsA = (await teamsOf(w.a.captain, w.T)).body;
    expect(phonesIn(teamsA.find(t => t.id === w.a.team.id))).toEqual([A_PHONE]);
    expect(hasPhoneKey(teamsA.find(t => t.id === w.b.team.id))).toBe(false);
    expect(phonesIn((await w.a.captain.get(`/api/teams/${w.a.team.id}`)).body)).toEqual([A_PHONE]);
    expect(hasPhoneKey((await w.a.captain.get(`/api/teams/${w.b.team.id}`)).body)).toBe(false);

    // Captain B: the mirror image.
    expect(phonesIn((await playersOf(w.b.captain, w.T)).body)).toEqual([B_PHONE]);
    expect(phonesIn((await teamsOf(w.b.captain, w.T)).body)).toEqual([B_PHONE]);
    expect(hasPhoneKey((await w.b.captain.get(`/api/teams/${w.a.team.id}`)).body)).toBe(false);

    // A player moved from A to B: now B's captain sees the number, A's does not.
    expect((await w.owner.patch(`/api/players/${w.onA.id}`, { team_id: w.b.team.id })).status).toBe(200);
    expect(phonesIn((await playersOf(w.a.captain, w.T)).body)).toEqual([]);
    expect(phonesIn((await playersOf(w.b.captain, w.T)).body).sort()).toEqual([A_PHONE, B_PHONE].sort());
  });

  it('the public, another organiser and a captain of another tournament see no phone anywhere', async () => {
    const w = await world('public');
    const other = await signUp('phone-other');
    const otherT = (await createTournament(other)).tournament.id;
    const foreignCaptain = (await addTeamWithCaptain(other, otherT, 'Foreign Phone FC')).captain;
    for (const [who, c] of [['anonymous', anon()], ['other organiser', other], ['foreign captain', foreignCaptain]] as const) {
      const reads = await Promise.all([
        playersOf(c, w.T),
        teamsOf(c, w.T),
        c.get(`/api/teams/${w.a.team.id}`),
        c.get<AuctionPlayer[]>(`/api/tournaments/${w.T}/auction-players`),
        c.get(`/api/tournaments/${w.T}/auction`),
        c.get(`/api/tournaments/${w.T}/matches`),
        c.get(`/api/tournaments/${w.T}/wrapped`),
        c.get<TournamentBundle>(`/api/tournament?slug=${w.slug}`),
      ]);
      for (const r of reads) {
        expect(r.status, who).toBe(200);
        expect(hasPhoneKey(r.body), `${who}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(false);
      }
    }
    // Public auction data stays phone-free for admins and captains too: it is the big-screen feed.
    for (const c of [w.owner, w.a.captain]) {
      expect(hasPhoneKey((await c.get(`/api/tournaments/${w.T}/auction-players`)).body)).toBe(false);
      expect(hasPhoneKey((await c.get(`/api/tournaments/${w.T}/auction`)).body)).toBe(false);
    }
  });

  it('a private tournament: still no phone for anyone outside the admins and the own captain', async () => {
    const owner = await signUp('phone-private');
    const T = (await createTournament(owner, { is_public: false })).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Private A');
    const b = await addTeamWithCaptain(owner, T, 'Private B');
    const r = await owner.post<Player>('/api/players', { tournament_id: T, full_name: 'Priv', position: 'DEF', registration_status: 'pre_registered', team_id: a.team.id, phone: '9876500077' });
    expect(r.body.phone).toBe('+919876500077');
    expect(phonesIn((await playersOf(a.captain, T)).body)).toEqual(['+919876500077']);
    // Captain B sees their own squad (themselves, no number), never A's numbers.
    expect(phonesIn((await playersOf(b.captain, T)).body)).toEqual([]);
    expect((await playersOf(anon(), T)).status).toBe(404);
  });

  it('the live snapshot pushed to open auction screens carries no phone', async () => {
    const w = await world('live');
    const frames: string[] = [];
    // The own captain's socket: even they get the shared snapshot without phones.
    const ws = w.a.captain.ws(`/api/realtime/${w.T}?topics=auction`);
    ws.addEventListener('message', e => frames.push(String(e.data)));
    await new Promise<void>((ok, fail) => {
      ws.addEventListener('open', () => ok(), { once: true });
      ws.addEventListener('error', () => fail(new Error('socket error')), { once: true });
    });
    try {
      // A player change notifies the room, which builds and pushes one snapshot.
      expect((await w.owner.patch(`/api/players/${w.onA.id}`, { phone: '9876500055' })).status).toBe(200);
      const end = Date.now() + 15_000;
      const snapshotFrame = () => frames.find(f => f.includes('"snapshot"') && f.includes(w.onA.id));
      while (!snapshotFrame() && Date.now() < end) await new Promise(r => setTimeout(r, 50));
      const frame = snapshotFrame();
      expect(frame, 'a snapshot naming the player').toBeTruthy();
      for (const f of frames) {
        expect(f).not.toMatch(/"phone"/);
        expect(f).not.toContain('9876500055');
        expect(f).not.toContain(B_PHONE);
      }
    } finally {
      ws.close();
    }
  });
});

describe('player phone: CSV import and duplicate', () => {
  it('imports a phone column (normalised), refuses a bad number with its line, and keeps it private', async () => {
    const owner = await signUp('phone-import');
    const T = (await createTournament(owner)).tournament.id;
    const a = await addTeamWithCaptain(owner, T, 'Import A');
    const headers = ['full_name', 'position', 'registration_status', 'team', 'phone'];
    const rec = (line: number, values: Record<string, string>) => ({ line, values });

    const bad = await owner.post<ErrorBody & { details: { errors: { line: number; field: string }[] } }>('/api/admin/import/players', {
      tournament_id: T,
      headers,
      records: [rec(2, { full_name: 'Ok', position: 'MID', registration_status: '', team: '', phone: '' }), rec(3, { full_name: 'Bad', position: 'MID', registration_status: '', team: '', phone: '12-34' })],
    });
    expect([bad.status, bad.body.code]).toEqual([422, 'invalid_import']);
    expect(bad.body.details.errors).toEqual([expect.objectContaining({ line: 3, field: 'phone' })]);
    // Nothing imported: the captain of Import A is the only player.
    expect((await playersOf(owner, T)).body.map(p => p.id)).toEqual([a.playerId]);

    const ok = await owner.post('/api/admin/import/players', {
      tournament_id: T,
      headers,
      records: [
        rec(2, { full_name: 'Imp Squad', position: 'MID', registration_status: 'pre_registered', team: 'Import A', phone: '98765 00031' }),
        rec(3, { full_name: 'Imp Pool', position: 'FWD', registration_status: '', team: '', phone: '+1 (415) 555-0100' }),
        rec(4, { full_name: 'Imp None', position: 'GK', registration_status: '', team: '', phone: '' }),
      ],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(phoneMap((await playersOf(owner, T)).body)).toEqual({ 'Imp Squad': '+919876500031', 'Imp Pool': '+14155550100', 'Imp None': null });
    expect(phonesIn((await playersOf(a.captain, T)).body)).toEqual(['+919876500031']);
    expect(hasPhoneKey((await playersOf(anon(), T)).body)).toBe(false);
  });

  it('duplicate copies phones into the same owner\'s copy, still private there', async () => {
    const w = await world('dup');
    const copy = await w.owner.post<TournamentBundle>(`/api/tournaments/${w.T}/duplicate`, { name: `Phone copy ${crypto.randomUUID().slice(0, 6)}` });
    expect(copy.status, JSON.stringify(copy.body)).toBe(201);
    const C = copy.body.tournament.id;
    expect(phoneMap((await playersOf(w.owner, C)).body)).toEqual({ 'Asha A': A_PHONE, 'Bilal B': B_PHONE, 'Pool P': POOL_PHONE, 'No Phone': null });
    expect(hasPhoneKey((await playersOf(anon(), C)).body)).toBe(false);
  });
});
