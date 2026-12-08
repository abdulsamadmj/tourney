/**
 * POST /api/tournaments/:id/duplicate (worker/routes/duplicate.ts): exact copy and reset_pool,
 * roles, the per-account cap, slugs, captains, co-admins, media and soundboard. Every auction
 * started here is finished (the platform caps live auctions across the whole API run).
 */
import { describe, expect, it } from 'vitest';
import type { AuctionPlayer, Match, Player, Team, TeamMember, TeamWallet, Auction, TournamentSettings } from '../../../src/types/database.types';
import type { MemberInviteLink, TournamentBundle, TournamentSummary } from '../../../src/types/tenancy';
import type { SoundboardConfig } from '../../../src/lib/soundboard/types';
import { BASE, addPlayer, addTeamWithCaptain, anon, captain, createTournament, platformAdmin, signUp, type Client } from './harness';
import { fakeMp3 } from './fakeMyinstants';

type ErrorBody = { error: string; code: string; details?: { suggestion?: string } };
type TeamFull = Team & { members?: TeamMember[]; wallet?: TeamWallet };
type CaptainRow = { id: string; display_name: string; team_id: string | null };

const tag = () => crypto.randomUUID().slice(0, 8);
const dup = (c: Client, T: string, body: Record<string, unknown>) => c.post<TournamentBundle & ErrorBody>(`/api/tournaments/${T}/duplicate`, body);
const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) =>
  c.post<Record<string, unknown> & { code?: string }>(`/api/tournaments/${T}/auction/${op}`, body);

async function snapshot(c: Client, T: string) {
  const [teams, players, pool, matches, auction] = await Promise.all([
    c.get<TeamFull[]>(`/api/tournaments/${T}/teams`),
    c.get<Player[]>(`/api/tournaments/${T}/players`),
    c.get<AuctionPlayer[]>(`/api/tournaments/${T}/auction-players`),
    c.get<Match[]>(`/api/tournaments/${T}/matches`),
    c.get<Auction>(`/api/tournaments/${T}/auction`),
  ]);
  for (const r of [teams, players, pool, matches, auction]) expect(r.status).toBe(200);
  return { teams: teams.body, players: players.body, pool: pool.body, matches: matches.body, auction: auction.body };
}

/**
 * A tournament with two captained teams, a pre-registered player on team A, three pool players
 * (one bought by team A at auction, auction finished), round-robin fixtures with one result and a
 * goal, status in_progress.
 */
async function build(owner: Client) {
  const T = (await createTournament(owner)).tournament.id;
  const a = await addTeamWithCaptain(owner, T, `Dup A ${tag()}`);
  const b = await addTeamWithCaptain(owner, T, `Dup B ${tag()}`);
  const base = await owner.post<Player>('/api/players', {
    tournament_id: T,
    full_name: 'Base Player',
    position: 'GK',
    registration_status: 'pre_registered',
    team_id: a.team.id,
  });
  expect(base.status).toBe(201);
  const bought = await addPlayer(owner, T, 'Bought Player');
  const pool1 = await addPlayer(owner, T, 'Pool One');
  const pool2 = await addPlayer(owner, T, 'Pool Two');

  const nom = await cmd(owner, T, 'nominate', { player_id: bought.id });
  expect(nom.status, JSON.stringify(nom.body)).toBe(200);
  const price = Number(nom.body.starting_bid) + 20;
  expect((await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: bought.id, team_id: a.team.id, amount: price })).status).toBe(200);
  expect((await cmd(owner, T, 'sell', { player_id: bought.id })).status).toBe(200);
  expect((await cmd(owner, T, 'status', { status: 'completed' })).status).toBe(200);

  expect((await owner.post(`/api/tournaments/${T}/fixtures/generate`, { format: 'round_robin', start: '2027-01-01T10:00:00Z' })).status).toBe(201);
  const [first] = (await owner.get<Match[]>(`/api/tournaments/${T}/matches`)).body;
  expect((await owner.post(`/api/matches/${first.id}/events`, { team_id: a.team.id, player_id: base.body.id, event_type: 'goal', minute: 5 })).status).toBe(201);
  expect((await owner.post(`/api/matches/${first.id}/finalize`, { home_score: 2, away_score: 1 })).status).toBe(200);
  expect((await owner.patch(`/api/tournaments/${T}`, { status: 'in_progress' })).status).toBe(200);

  return { T, a, b, base: base.body, bought, pool1, pool2, price };
}

/** Old ids (tournament, teams, players, captains) that must not appear anywhere in the copy. */
function oldIds(s: Awaited<ReturnType<typeof snapshot>>, T: string, captains: string[]): string[] {
  return [T, ...s.teams.map(t => t.id), ...s.players.map(p => p.id), ...s.pool.map(r => r.id), ...s.matches.map(m => m.id), ...captains];
}

describe('duplicate tournament', () => {
  it('exact copy: everything copied with new ids, auction fresh, original untouched', async () => {
    const owner = await signUp('dup-exact');
    const w = await build(owner);
    const before = await snapshot(owner, w.T);
    const name = `Exact Copy ${tag()}`;

    const r = await dup(owner, w.T, { name, reset_pool: false });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.viewer).toEqual({ role: 'owner', team_id: null });
    expect(r.body.tournament).toMatchObject({ name, status: 'in_progress' });
    expect(r.body.tournament.slug).toBe(name.toLowerCase().replace(/ /g, '-'));
    const C = r.body.tournament.id;
    expect(C).not.toBe(w.T);

    const copy = await snapshot(owner, C);
    expect(copy.teams.map(t => t.name).sort()).toEqual(before.teams.map(t => t.name).sort());
    expect(copy.players.map(p => p.full_name).sort()).toEqual(before.players.map(p => p.full_name).sort());
    expect(copy.pool).toHaveLength(before.pool.length);
    expect(copy.matches).toHaveLength(before.matches.length);
    const text = JSON.stringify(copy);
    for (const old of oldIds(before, w.T, [w.a.captainUserId, w.b.captainUserId])) expect(text).not.toContain(old);

    const teamA = copy.teams.find(t => t.name === w.a.team.name)!;
    const byName = (n: string) => copy.players.find(p => p.full_name === n)!;
    expect(teamA.members?.map(m => m.assignment_type).sort()).toEqual(['auction_acquired', 'captain', 'pre_registered']);
    expect(teamA.wallet).toMatchObject({ allocated_tokens: 1000, spent_tokens: w.price });
    expect(copy.pool.find(p => p.player_id === byName('Bought Player').id)).toMatchObject({ status: 'sold', final_price: w.price, winning_team_id: teamA.id });
    expect(copy.auction).toMatchObject({ status: 'pending', current_player_id: null, phase: 'auction', phase_state: null, timer_seconds: before.auction.timer_seconds });
    const done = copy.matches.find(m => m.status === 'completed')!;
    expect(done).toMatchObject({ home_score: 2, away_score: 1 });
    expect(done.events?.[0]).toMatchObject({ event_type: 'goal', player_id: byName('Base Player').id, team_id: teamA.id });

    // The original is untouched.
    expect(await snapshot(owner, w.T)).toEqual(before);
    // The copy is on the owner's dashboard.
    const list = (await owner.get<TournamentSummary[]>('/api/tournaments')).body;
    // 4 players and the two captains (players too).
    expect(list.find(t => t.tournament_id === C)).toMatchObject({ role: 'owner', team_count: 2, player_count: 6 });
  });

  it('captains: new captain accounts in the copy; old links do not reach it, fresh links do', async () => {
    const owner = await signUp('dup-capt');
    const w = await build(owner);
    const r = await dup(owner, w.T, { name: `Captains Copy ${tag()}`, reset_pool: false });
    expect(r.status).toBe(201);
    const C = r.body.tournament.id;
    const caps = (await owner.get<CaptainRow[]>(`/api/admin/captains?tournament_id=${C}`)).body;
    expect(caps.map(c => c.display_name).sort()).toEqual([`Captain of ${w.a.team.name}`, `Captain of ${w.b.team.name}`].sort());
    expect(caps.some(c => c.id === w.a.captainUserId || c.id === w.b.captainUserId)).toBe(false);
    const teams = (await owner.get<TeamFull[]>(`/api/tournaments/${C}/teams`)).body;
    const copyA = teams.find(t => t.name === w.a.team.name)!;
    expect(caps.find(c => c.team_id === copyA.id)?.display_name).toBe(`Captain of ${w.a.team.name}`);

    // The original's captain has no role in the copy.
    const old = await w.a.captain.get<TournamentBundle>(`/api/tournament?slug=${r.body.tournament.slug}`);
    expect(old.body.viewer?.role ?? null).toBeNull();
    expect((await cmd(w.a.captain, C, 'bid', { player_id: copyA.id, team_id: copyA.id, amount: 100 })).status).toBe(403);
    // ... and still captains the original.
    expect((await w.a.captain.get<TournamentBundle>(`/api/tournament?slug=${(await owner.get<TournamentSummary[]>('/api/tournaments')).body.find(t => t.tournament_id === w.T)!.slug}`)).body.viewer).toEqual({
      role: 'captain',
      team_id: w.a.team.id,
    });

    // A fresh link from the copy signs the copy's captain in.
    const capA = caps.find(c => c.team_id === copyA.id)!;
    const link = await owner.post<{ url: string }>(`/api/admin/captains/${capA.id}/invite`);
    expect(link.status).toBe(201);
    const fresh = await captain(link.body.url.split('#')[1]);
    expect((await fresh.get<TournamentBundle>(`/api/tournament?slug=${r.body.tournament.slug}`)).body.viewer).toEqual({ role: 'captain', team_id: copyA.id });
  });

  it('reset_pool: base squad kept, auction-bought players back to upcoming, purses and results reset', async () => {
    const owner = await signUp('dup-reset');
    const w = await build(owner);
    const before = await snapshot(owner, w.T);
    const r = await dup(owner, w.T, { name: `Reset Copy ${tag()}`, reset_pool: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.tournament.status).toBe('registration');
    const C = r.body.tournament.id;
    const copy = await snapshot(owner, C);
    const text = JSON.stringify(copy);
    for (const old of oldIds(before, w.T, [w.a.captainUserId, w.b.captainUserId])) expect(text).not.toContain(old);

    const byName = (n: string) => copy.players.find(p => p.full_name === n)!;
    const teamA = copy.teams.find(t => t.name === w.a.team.name)!;
    // The base squad: the captain (still its captain in the copy, with a new account) and the base player.
    expect(teamA.members?.map(m => [m.player_id, m.assignment_type]).sort()).toEqual(
      [[byName(`Captain of ${w.a.team.name}`).id, 'captain'], [byName('Base Player').id, 'pre_registered']].sort(),
    );
    expect(teamA.captain_player_id).toBe(byName(`Captain of ${w.a.team.name}`).id);
    expect(teamA.captain_user_id).toBeTruthy();
    for (const t of copy.teams) expect(t.wallet).toMatchObject({ allocated_tokens: 1000, spent_tokens: 0 });
    expect(byName('Bought Player').registration_status).toBe('auction_pool');
    expect(byName('Base Player').registration_status).toBe('pre_registered');
    expect(copy.pool).toHaveLength(3);
    for (const p of copy.pool) expect(p).toMatchObject({ status: 'upcoming', final_price: null, winning_team_id: null });
    expect(copy.pool.map(p => p.player_id).sort()).toEqual([byName('Bought Player').id, byName('Pool One').id, byName('Pool Two').id].sort());
    expect(copy.matches).toHaveLength(before.matches.length);
    for (const m of copy.matches) {
      expect(m).toMatchObject({ status: 'scheduled', home_score: 0, away_score: 0, winner_team_id: null });
      expect(m.events ?? []).toEqual([]);
    }
    expect(copy.auction).toMatchObject({ status: 'pending', current_player_id: null, phase: 'auction' });

    // The copy can run its auction: the bought player is up for sale again.
    const nom = await cmd(owner, C, 'nominate', { player_id: byName('Bought Player').id });
    expect(nom.status, JSON.stringify(nom.body)).toBe(200);
    expect((await cmd(owner, C, 'status', { status: 'completed' })).status).toBe(200);
    expect(await snapshot(owner, w.T)).toEqual(before);
  });

  it('roles: owner and platform admin only; co-admins are copied as co-admins', async () => {
    const owner = await signUp('dup-roles');
    const T = (await createTournament(owner)).tournament.id;
    const team = await addTeamWithCaptain(owner, T, `Roles ${tag()}`);
    const helper = await signUp('dup-coadmin');
    const invite = await owner.post<MemberInviteLink>(`/api/tournaments/${T}/member-invites`, {});
    expect((await helper.post('/api/member-invites/accept', { token: invite.body.url.split('#')[1] })).status).toBe(200);
    const stranger = await signUp('dup-stranger');

    const body = { name: `Roles Copy ${tag()}`, reset_pool: false };
    expect((await dup(anon(), T, body)).status).toBe(401);
    expect((await dup(team.captain, T, body)).status).toBe(403);
    expect((await dup(stranger, T, body)).status).toBe(403);
    expect((await dup(helper, T, body)).status).toBe(403);

    const r = await dup(owner, T, body);
    expect(r.status).toBe(201);
    const helperList = (await helper.get<TournamentSummary[]>('/api/tournaments')).body;
    expect(helperList.find(t => t.tournament_id === r.body.tournament.id)?.role).toBe('admin');

    // A platform admin owns the copy; the original owner helps run it.
    const P = await platformAdmin();
    const pr = await dup(P, T, { name: `Platform Copy ${tag()}`, reset_pool: true });
    expect(pr.status, JSON.stringify(pr.body)).toBe(201);
    const ownerList = (await owner.get<TournamentSummary[]>('/api/tournaments')).body;
    expect(ownerList.find(t => t.tournament_id === pr.body.tournament.id)?.role).toBe('admin');
    expect((await P.del(`/api/tournaments/${pr.body.tournament.id}`, { confirm_name: pr.body.tournament.name })).status).toBe(200);
  });

  it('validates the body, applies the slug rules and the per-account cap', async () => {
    const owner = await signUp('dup-cap');
    const t = await createTournament(owner);
    const T = t.tournament.id;
    expect((await dup(owner, T, { name: '', reset_pool: false })).status).toBe(400);
    expect((await dup(owner, T, { name: 'X', reset_pool: 'yes' })).status).toBe(400);
    expect((await dup(owner, T, { name: 'X', reset_pool: false, extra: 1 })).status).toBe(400);
    expect((await dup(owner, T, { name: 'X', slug: 'Bad Slug', reset_pool: false })).status).toBe(400);
    const taken = await dup(owner, T, { name: 'X', slug: t.tournament.slug, reset_pool: false });
    expect([taken.status, taken.body.code]).toEqual([409, 'slug_taken']);
    expect(taken.body.details?.suggestion).toBeTruthy();

    const slug = `dup-own-${tag()}`;
    const second = await dup(owner, T, { name: t.tournament.name, slug, reset_pool: false });
    expect(second.status).toBe(201);
    expect(second.body.tournament.slug).toBe(slug);
    // Same name again, no slug: a free variant of the name.
    const third = await dup(owner, T, { name: t.tournament.name, reset_pool: false });
    expect(third.status).toBe(201);
    expect(third.body.tournament.slug).not.toBe(t.tournament.slug);
    const over = await dup(owner, T, { name: 'Fourth', reset_pool: false });
    expect([over.status, over.body.code]).toEqual([403, 'quota_tournaments']);
  });

  it('media URLs are reused and survive deleting the original; soundboard sounds are copied', async () => {
    const owner = await signUp('dup-media');
    const T = (await createTournament(owner)).tournament.id;
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
    const up = await fetch(`${BASE}/api/media/player-photos?tournament_id=${T}`, { method: 'POST', headers: { 'content-type': 'image/png', cookie: owner.cookie ?? '' }, body: png });
    expect(up.status).toBe(201);
    const photo = ((await up.json()) as { url: string }).url;
    // Uploaded to the original but shown by nobody: the delete purges it.
    const up2 = await fetch(`${BASE}/api/media/player-photos?tournament_id=${T}`, { method: 'POST', headers: { 'content-type': 'image/png', cookie: owner.cookie ?? '' }, body: png });
    const unused = ((await up2.json()) as { url: string }).url;
    const p = await owner.post<Player>('/api/players', { tournament_id: T, full_name: 'Photo Player', position: 'MID', photo_url: photo });
    expect(p.status).toBe(201);

    const sound = await fetch(`${BASE}/api/tournaments/${T}/soundboard/sounds`, { method: 'POST', headers: { 'content-type': 'audio/mpeg', cookie: owner.cookie ?? '' }, body: fakeMp3(`dup-${tag()}`) });
    expect(sound.status).toBe(201);
    const soundUrl = ((await sound.json()) as { url: string }).url;
    const board = { pads: [{ id: 'horn', label: 'Horn', url: soundUrl }], volume: 0.8, target: 'both' };
    const saved = await owner.patch<TournamentSettings>(`/api/tournaments/${T}/settings`, { extra_settings: { soundboard: board }, theme: 'solari' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const r = await dup(owner, T, { name: `Media Copy ${tag()}`, reset_pool: false });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const C = r.body.tournament.id;
    const extra = r.body.settings.extra_settings as { theme?: string; soundboard?: SoundboardConfig };
    expect(extra.theme).toBe('solari');
    expect(extra.soundboard?.pads).toHaveLength(1);
    expect(extra.soundboard?.pads[0].url).toBe(soundUrl.replace(T, C));
    expect((await fetch(`${BASE}${extra.soundboard!.pads[0].url}`, { headers: { cookie: owner.cookie ?? '' } })).status).toBe(200);
    const copyPlayer = (await owner.get<Player[]>(`/api/tournaments/${C}/players`)).body[0];
    expect(copyPlayer.photo_url).toBe(photo);

    // Deleting the original keeps the photo the copy shows.
    const name = (await owner.get<TournamentSummary[]>('/api/tournaments')).body.find(t => t.tournament_id === T)!.name;
    expect((await owner.del(`/api/tournaments/${T}`, { confirm_name: name })).status).toBe(200);
    // The purge runs after the response (waitUntil): wait until the unused upload is gone. A fresh
    // query string per request skips the edge cache.
    let purged = false;
    for (let i = 0; i < 50 && !purged; i++) {
      await new Promise(done => setTimeout(done, 100));
      purged = (await fetch(`${BASE}${unused}?v=${i}`)).status === 404;
    }
    expect(purged).toBe(true);
    expect((await fetch(`${BASE}${photo}?v=after`)).status).toBe(200);
    expect((await fetch(`${BASE}${extra.soundboard!.pads[0].url}`, { headers: { cookie: owner.cookie ?? '' } })).status).toBe(200);
  });
});
