/**
 * Referee module and live match engine over HTTP (docs/design/MATCHDAY.md, worker/routes/referee.ts):
 * referee links, permissions, the clock, events and the score, full time through finalisation and
 * knockout advancement, reopen, the live list and the pushed snapshot.
 */
import { describe, expect, it } from 'vitest';
import type { LiveMatch, MatchEventRecord } from '../../../src/lib/matchday/contract';
import type { Match, Team } from '../../../src/types/database.types';
import { addPlayer, addTeamWithCaptain, anon, captain, createTournament, signUp, type Client } from './harness';

type Live = { success?: boolean; live: LiveMatch; code?: string; error?: string };
type Ev = { event: MatchEventRecord; live: LiveMatch; code?: string };
type RefLink = { user_id: string; label: string; url: string; expires_at: string };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const act = (c: Client, id: string, action: string, extra: Record<string, unknown> = {}) => c.post<Live & Record<string, unknown>>(`/api/matches/${id}/live`, { action, ...extra });
const ev = (c: Client, id: string, body: Record<string, unknown>) => c.post<Ev>(`/api/matches/${id}/events`, body);

async function setup(label: string, over: Record<string, unknown> = {}) {
  const owner = await signUp(label);
  const bundle = await createTournament(owner, over as never);
  const T = bundle.tournament.id;
  const cap = await addTeamWithCaptain(owner, T, `${label} Home`);
  const away = (await owner.post<Team>('/api/teams', { tournament_id: T, name: `${label} Away` })).body;
  const match = async (body: Record<string, unknown> = {}) => {
    const r = await owner.post<Match>('/api/matches', { tournament_id: T, home_team_id: cap.team.id, away_team_id: away.id, stage: 'group', ...body });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };
  const refLink = await owner.post<RefLink>(`/api/tournaments/${T}/referees`, { label: 'Pitch 1 ref' });
  expect(refLink.status, JSON.stringify(refLink.body)).toBe(201);
  const ref = await captain(refLink.body.url.split('#')[1]);
  return { owner, T, slug: bundle.tournament.slug, cap, home: cap.team, away, match, ref, refLink: refLink.body };
}

describe('referee links and permissions', () => {
  it('a referee signs in with the link, lands on the console, controls matches and nothing else', async () => {
    const s = await setup('refperm');
    const m = await s.match();

    // The link lands on the console; the session says which tournament.
    const again = await anon().post<{ redirect: string; refereeTournaments?: { id: string; slug: string }[]; captainTournament: unknown }>('/api/auth/invite', {
      token: s.refLink.url.split('#')[1],
    });
    expect(again.status).toBe(200);
    expect(again.body.redirect).toBe(`/t/${s.slug}/referee`);
    expect(again.body.refereeTournaments?.map(t => t.id)).toEqual([s.T]);
    expect(again.body.captainTournament).toBeNull();
    const me = await s.ref.get<{ refereeTournaments?: { id: string }[]; memberships: unknown[] }>('/api/auth/me');
    expect(me.body.refereeTournaments?.map(t => t.id)).toEqual([s.T]);
    expect(me.body.memberships).toEqual([]);
    const bundle = await s.ref.get<{ viewer: { role: unknown; referee?: boolean } }>(`/api/tournament?slug=${s.slug}`);
    expect(bundle.body.viewer).toEqual({ role: null, team_id: null, referee: true });
    expect((await s.cap.captain.get<{ viewer: { referee?: boolean } }>(`/api/tournament?slug=${s.slug}`)).body.viewer.referee).toBeUndefined();

    // Who may run the match.
    expect((await act(anon(), m.id, 'start')).status).toBe(401);
    expect((await act(s.cap.captain, m.id, 'start')).status).toBe(403);
    const stranger = await signUp('refstranger');
    expect((await act(stranger, m.id, 'start')).status).toBe(403);
    expect((await ev(s.cap.captain, m.id, { kind: 'goal', team_id: s.home.id })).status).toBe(403);
    expect((await s.cap.captain.get(`/api/tournaments/${s.T}/referee`)).status).toBe(403);
    expect((await stranger.get(`/api/tournaments/${s.T}/referees`)).status).toBe(403);
    expect((await s.ref.get(`/api/tournaments/${s.T}/referees`)).status).toBe(403);
    expect((await s.ref.post(`/api/tournaments/${s.T}/referees`, { label: 'x' })).status).toBe(403);
    expect((await s.cap.captain.post(`/api/tournaments/${s.T}/referees`, { label: 'x' })).status).toBe(403);

    const start = await act(s.ref, m.id, 'start');
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body.live).toMatchObject({ status: 'live', clock: { period: 1, running: true } });
    const board = await s.ref.get<{ role: string; matches: LiveMatch[]; teams: { id: string; players: unknown[] }[]; config: { halfMinutes: number } }>(`/api/tournaments/${s.T}/referee`);
    expect(board.status).toBe(200);
    expect(board.body.role).toBe('referee');
    expect(board.body.matches.map(x => x.match_id)).toEqual([m.id]);
    expect(board.body.teams.map(t => t.id).sort()).toEqual([s.home.id, s.away.id].sort());
    expect(board.body.config.halfMinutes).toBe(10);
    expect((await s.owner.get<{ role: string }>(`/api/tournaments/${s.T}/referee`)).body.role).toBe('admin');

    // A referee has no captain or admin rights.
    expect((await s.ref.get(`/api/admin/captains?tournament_id=${s.T}`)).status).toBe(403);
    expect((await s.ref.patch(`/api/tournaments/${s.T}`, { name: 'Hijacked' })).status).toBe(403);
    expect((await s.ref.post('/api/teams', { tournament_id: s.T, name: 'Ref FC' })).status).toBe(403);
    expect((await s.ref.post(`/api/matches/${m.id}/finalize`, { home_score: 1, away_score: 0 })).status).toBe(403);
    expect((await s.ref.patch(`/api/matches/${m.id}/score`, { home_score: 5, away_score: 0 })).status).toBe(403);
    expect((await s.ref.post(`/api/tournaments/${s.T}/auction/bid`, { amount: 10 })).status).toBe(403);
    const mine = await s.ref.get<unknown[]>('/api/tournaments');
    expect(mine.status === 200 ? mine.body : []).toEqual([]);
    // ...and only in their own tournament.
    const other = await setup('refother');
    const om = await other.match();
    expect((await act(s.ref, om.id, 'start')).status).toBe(403);
    expect((await s.ref.get(`/api/tournaments/${other.T}/referee`)).status).toBe(403);

    // The admin list, one more link, revoke.
    const list = await s.owner.get<{ user_id: string; label: string; active_links: number; active_sessions: number }[]>(`/api/tournaments/${s.T}/referees`);
    expect(list.body).toEqual([expect.objectContaining({ user_id: s.refLink.user_id, label: 'Pitch 1 ref', active_links: 1 })]);
    expect(list.body[0].active_sessions).toBeGreaterThanOrEqual(1);
    const more = await s.owner.post<RefLink>(`/api/tournaments/${s.T}/referees/${s.refLink.user_id}/link`);
    expect(more.status).toBe(201);
    expect((await s.owner.get<{ active_links: number }[]>(`/api/tournaments/${s.T}/referees`)).body[0].active_links).toBe(2);
    expect((await other.owner.del(`/api/tournaments/${s.T}/referees/${s.refLink.user_id}`)).status).toBe(403);
    const revoke = await s.owner.del<{ success: boolean; links_revoked: number }>(`/api/tournaments/${s.T}/referees/${s.refLink.user_id}`);
    expect(revoke.body).toMatchObject({ success: true, links_revoked: 2 });
    expect((await act(s.ref, m.id, 'pause')).status).toBe(401);
    expect((await anon().post('/api/auth/invite', { token: more.body.url.split('#')[1] })).status).toBe(401);
    expect((await s.owner.get<unknown[]>(`/api/tournaments/${s.T}/referees`)).body).toEqual([]);
    expect((await s.owner.del(`/api/tournaments/${s.T}/referees/${s.refLink.user_id}`)).status).toBe(404);
  });

  it('a referee sees a private tournament; the public does not', async () => {
    const s = await setup('refpriv', { is_public: false });
    expect((await anon().get(`/api/tournament?slug=${s.slug}`)).status).toBe(404);
    expect((await s.ref.get(`/api/tournament?slug=${s.slug}`)).status).toBe(200);
    expect((await s.ref.get(`/api/tournaments/${s.T}/live-matches`)).status).toBe(200);
    expect((await anon().get(`/api/tournaments/${s.T}/live-matches`)).status).toBe(404);
  });
});

describe('the clock, events and the score', () => {
  it('start / pause / resume / half time / second half', async () => {
    const s = await setup('refclock');
    const m = await s.match();
    expect((await act(s.owner, m.id, 'pause')).body.code).toBe('not_live');
    expect((await act(s.owner, m.id, 'nope')).status).toBe(400);
    const start = await act(s.owner, m.id, 'start');
    expect(start.body.live.events.map(e => [e.kind, e.period, e.minute])).toEqual([['kickoff', 1, 0]]);
    expect((await act(s.owner, m.id, 'start')).body.code).toBe('already_live');
    await sleep(400);
    const paused = await act(s.ref, m.id, 'pause');
    expect(paused.status).toBe(200);
    const banked = paused.body.live.clock.elapsed_ms;
    expect(banked).toBeGreaterThanOrEqual(350);
    expect(paused.body.live.clock).toMatchObject({ running: false, started_at: null, period: 1, period_minutes: 10, base_minute: 0 });
    expect((await act(s.ref, m.id, 'pause')).body.code).toBe('not_running');
    await sleep(300);
    const resumed = await act(s.ref, m.id, 'resume');
    expect(resumed.body.live.clock).toMatchObject({ running: true, elapsed_ms: banked });
    const ht = await act(s.ref, m.id, 'half_time');
    expect(ht.body.live.status).toBe('half_time');
    expect(ht.body.live.clock.elapsed_ms).toBeGreaterThanOrEqual(banked);
    expect((await act(s.ref, m.id, 'extra_time')).body.code).toBe('not_knockout');
    const sh = await act(s.ref, m.id, 'second_half');
    expect(sh.body.live).toMatchObject({ status: 'live', clock: { period: 2, running: true, elapsed_ms: 0, base_minute: 10 } });
    expect(sh.body.live.events.map(e => e.kind)).toEqual(['kickoff', 'half_time', 'kickoff']);
    const one = await anon().get<LiveMatch>(`/api/matches/${m.id}/live`);
    expect(one.body).toMatchObject({ match_id: m.id, status: 'live' });
    const list = await anon().get<LiveMatch[]>(`/api/tournaments/${s.T}/live-matches`);
    expect(list.body.map(x => x.match_id)).toEqual([m.id]);
  });

  it('goals update the score; own goals go to the other side; edit and delete follow; legacy scorer body', async () => {
    const s = await setup('refevents');
    const m = await s.match();
    const scorer = await addPlayer(s.owner, s.T, 'Scorer');
    const helper = await addPlayer(s.owner, s.T, 'Helper');
    await act(s.ref, m.id, 'start');

    const g1 = await ev(s.ref, m.id, { kind: 'goal', team_id: s.home.id, player_id: scorer.id, assist_player_id: helper.id });
    expect(g1.status, JSON.stringify(g1.body)).toBe(201);
    expect(g1.body.event).toMatchObject({ kind: 'goal', team_id: s.home.id, player_id: scorer.id, assist_player_id: helper.id, period: 1, minute: 1 });
    expect([g1.body.live.home_score, g1.body.live.away_score]).toEqual([1, 0]);

    // Own goal: team_id is the credited team.
    const og = await ev(s.ref, m.id, { kind: 'own_goal', team_id: s.away.id, player_id: scorer.id, minute: 4 });
    expect(og.body.event).toMatchObject({ kind: 'own_goal', team_id: s.away.id, minute: 4 });
    expect([og.body.live.home_score, og.body.live.away_score]).toEqual([1, 1]);
    // The table keeps the 0001 meaning for the scoreboard: the player's team.
    const rows = (await s.owner.get<Match[]>(`/api/tournaments/${s.T}/matches`)).body.find(x => x.id === m.id)!;
    expect(rows.events!.find(e => e.event_type === 'own_goal')!.team_id).toBe(s.home.id);
    expect([rows.home_score, rows.away_score]).toEqual([1, 1]);

    // Any kind; neutral notes; validation.
    for (const kind of ['yellow_card', 'save', 'chance', 'foul', 'corner', 'offside', 'penalty_miss', 'woodwork']) {
      expect((await ev(s.ref, m.id, { kind, team_id: s.away.id })).status).toBe(201);
    }
    const sub = await ev(s.ref, m.id, { kind: 'substitution', team_id: s.home.id, player_id: scorer.id, player_in_id: helper.id });
    expect(sub.body.event).toMatchObject({ player_id: scorer.id, player_in_id: helper.id });
    expect((await ev(s.ref, m.id, { kind: 'custom', note: 'Floodlights out' })).body.event).toMatchObject({ team_id: null, note: 'Floodlights out' });
    expect((await ev(s.ref, m.id, { kind: 'goal' })).status).toBe(400);
    expect((await ev(s.ref, m.id, { kind: 'goal', team_id: 'not-in-match' })).status).toBe(400);
    expect((await ev(s.ref, m.id, { kind: 'custom' })).status).toBe(400);
    const other = await setup('refevother');
    const foreign = await addPlayer(other.owner, other.T, 'Foreign');
    expect((await ev(s.ref, m.id, { kind: 'goal', team_id: s.home.id, player_id: foreign.id })).status).toBe(422);

    // Edit: the goal moves to the other team, the score follows.
    const moved = await s.ref.patch<Ev>(`/api/matches/${m.id}/events/${g1.body.event.id}`, { team_id: s.away.id, minute: 2 });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.event).toMatchObject({ team_id: s.away.id, minute: 2, player_id: scorer.id });
    expect([moved.body.live.home_score, moved.body.live.away_score]).toEqual([0, 2]);
    // Delete (undo): the goal comes off.
    const del = await s.ref.del<{ success: boolean; live: LiveMatch }>(`/api/matches/${m.id}/events/${g1.body.event.id}`);
    expect([del.body.live.home_score, del.body.live.away_score]).toEqual([0, 1]);
    expect(del.body.live.events.some(e => e.id === g1.body.event.id)).toBe(false);
    expect((await s.ref.del(`/api/matches/${m.id}/events/${g1.body.event.id}`)).status).toBe(404);
    expect((await s.cap.captain.del(`/api/matches/${m.id}/events/${og.body.event.id}`)).status).toBe(403);

    // The admin scorer's body still works (event_type; own goal = the player's team).
    const legacy = await s.owner.post<{ event_type: string; team_id: string }>(`/api/matches/${m.id}/events`, { event_type: 'own_goal', team_id: s.away.id, minute: 9 });
    expect(legacy.status).toBe(201);
    expect(legacy.body).toMatchObject({ event_type: 'own_goal', team_id: s.away.id });
    const after = (await anon().get<LiveMatch>(`/api/matches/${m.id}/live`)).body;
    expect([after.home_score, after.away_score]).toEqual([1, 1]);
    expect(after.events.find(e => e.id === (legacy.body as unknown as { id: string }).id)!.team_id).toBe(s.home.id);
  });
});

describe('full time, knockout advancement, reopen', () => {
  it('a group match ends with its score; scoring after full time is refused', async () => {
    const s = await setup('refend');
    const m = await s.match();
    await act(s.ref, m.id, 'start');
    await ev(s.ref, m.id, { kind: 'penalty_goal', team_id: s.away.id });
    const end = await act(s.ref, m.id, 'end');
    expect(end.status, JSON.stringify(end.body)).toBe(200);
    expect(end.body).toMatchObject({ success: true, home_score: 0, away_score: 1, winner_team_id: s.away.id });
    expect(end.body.live).toMatchObject({ status: 'completed', winner_team_id: s.away.id, clock: { running: false } });
    expect(end.body.live.events.map(e => e.kind)).toEqual(['kickoff', 'penalty_goal', 'full_time']);
    expect((await ev(s.ref, m.id, { kind: 'goal', team_id: s.home.id })).body.code).toBe('match_completed');
    expect((await ev(s.ref, m.id, { kind: 'yellow_card', team_id: s.home.id })).status).toBe(201);
    // Still listed for ten minutes.
    expect((await anon().get<LiveMatch[]>(`/api/tournaments/${s.T}/live-matches`)).body.map(x => [x.match_id, x.status])).toEqual([[m.id, 'completed']]);
    // Reopen: back to live at a break, result undone.
    const re = await act(s.ref, m.id, 'reopen');
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect(re.body.live).toMatchObject({ status: 'half_time', winner_team_id: null, ended_at: null });
    expect(re.body.live.events.some(e => e.kind === 'full_time')).toBe(false);
  });

  it('a level knockout match needs the shoot-out; the winner and loser advance; reopen takes them back', async () => {
    const s = await setup('refko');
    const final = await s.match({ stage: 'final', is_knockout: true, home_team_id: null, away_team_id: null });
    const teamC = (await s.owner.post<Team>('/api/teams', { tournament_id: s.T, name: 'refko C' })).body;
    const third = await s.match({ stage: 'third_place', is_knockout: true, home_team_id: teamC.id, away_team_id: null });
    const semi = await s.match({ stage: 'semi_final', is_knockout: true, next_match_id: final.id, next_match_slot: 'home', loser_next_match_id: third.id, loser_next_match_slot: 'away' });
    expect((await act(s.ref, final.id, 'start')).body.code).toBe('teams_unknown');
    await act(s.ref, semi.id, 'start');
    await ev(s.ref, semi.id, { kind: 'goal', team_id: s.home.id });
    await ev(s.ref, semi.id, { kind: 'goal', team_id: s.away.id });
    await act(s.ref, semi.id, 'half_time');
    await act(s.ref, semi.id, 'second_half');
    const et = await act(s.ref, semi.id, 'extra_time');
    expect(et.body.live.clock).toMatchObject({ period: 3, period_minutes: 3, base_minute: 20 });

    const level = await act(s.ref, semi.id, 'end');
    expect([level.status, level.body.code]).toEqual([400, 'penalties_required']);
    // Nothing changed: still live in extra time.
    expect((await anon().get<LiveMatch>(`/api/matches/${semi.id}/live`)).body).toMatchObject({ status: 'live', clock: { period: 3 } });

    // Shoot-out kick by kick (the clock moves to period 5 by itself).
    const kicks: [string, boolean][] = [[s.home.id, true], [s.away.id, false], [s.home.id, true], [s.away.id, true], [s.home.id, false]];
    let last: Ev | null = null;
    for (const [team, scored] of kicks) {
      const k = await ev(s.ref, semi.id, { kind: 'shootout_kick', team_id: team, data: { scored } });
      expect(k.status, JSON.stringify(k.body)).toBe(201);
      last = k.body;
    }
    expect(last!.live).toMatchObject({ home_pens: 2, away_pens: 1, clock: { period: 5 } });
    const miss = last!.live.events.filter(e => e.kind === 'shootout_kick')[1];
    const fixed = await s.ref.patch<Ev>(`/api/matches/${semi.id}/events/${miss.id}`, { data: { scored: true } });
    expect(fixed.body.live).toMatchObject({ home_pens: 2, away_pens: 2 });
    const k6 = await ev(s.ref, semi.id, { kind: 'shootout_kick', team_id: s.away.id, scored: true });
    expect(k6.body.live).toMatchObject({ home_pens: 2, away_pens: 3 });

    const end = await act(s.ref, semi.id, 'end');
    expect(end.status, JSON.stringify(end.body)).toBe(200);
    expect(end.body).toMatchObject({ home_score: 1, away_score: 1, home_pens: 2, away_pens: 3, winner_team_id: s.away.id, loser_team_id: s.home.id });
    let ms = (await s.owner.get<Match[]>(`/api/tournaments/${s.T}/matches`)).body;
    expect(ms.find(x => x.id === final.id)!.home_team_id).toBe(s.away.id);
    expect(ms.find(x => x.id === third.id)!.away_team_id).toBe(s.home.id);

    // Reopen takes them back out of the next matches.
    const re = await act(s.ref, semi.id, 'reopen');
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    ms = (await s.owner.get<Match[]>(`/api/tournaments/${s.T}/matches`)).body;
    expect(ms.find(x => x.id === final.id)!.home_team_id).toBeNull();
    expect(ms.find(x => x.id === third.id)!.away_team_id).toBeNull();
    expect(ms.find(x => x.id === semi.id)).toMatchObject({ status: 'live', winner_team_id: null, home_pens: 2, away_pens: 3 });
    // Pens straight from the end dialog also decide it.
    const end2 = await act(s.ref, semi.id, 'end', { home_pens: 5, away_pens: 4 });
    expect(end2.body).toMatchObject({ winner_team_id: s.home.id });
    ms = (await s.owner.get<Match[]>(`/api/tournaments/${s.T}/matches`)).body;
    expect(ms.find(x => x.id === final.id)!.home_team_id).toBe(s.home.id);

    // Once the third-place match (both teams known) has started, the semi can no longer be reopened.
    expect((await act(s.owner, third.id, 'start')).status).toBe(200);
    expect((await act(s.ref, semi.id, 'reopen')).body.code).toBe('conflict');
  });

  it('open screens get liveMatches in the pushed snapshot', async () => {
    const s = await setup('reflive');
    const m = await s.match();
    const snaps: { reason: string; liveMatches?: LiveMatch[] }[] = [];
    const ws = s.cap.captain.ws(`/api/realtime/${s.T}?topics=auction`);
    ws.addEventListener('message', e => {
      try {
        const msg = JSON.parse(String(e.data)) as { reason?: string; snapshot?: { liveMatches?: LiveMatch[] } };
        if (msg.snapshot) snaps.push({ reason: msg.reason ?? '', liveMatches: msg.snapshot.liveMatches });
      } catch {
        // non-JSON frames
      }
    });
    await new Promise<void>((ok, fail) => {
      ws.addEventListener('open', () => ok(), { once: true });
      ws.addEventListener('error', () => fail(new Error('socket error')), { once: true });
    });
    const waitFor = async (reason: string) => {
      const end = Date.now() + 15_000;
      while (Date.now() < end) {
        const hit = snaps.find(x => x.reason === reason);
        if (hit) return hit;
        await sleep(50);
      }
      throw new Error(`no snapshot for ${reason}`);
    };
    try {
      await act(s.ref, m.id, 'start');
      const a = await waitFor('matches:live_start');
      expect(a.liveMatches?.map(x => [x.match_id, x.status])).toEqual([[m.id, 'live']]);
      await ev(s.ref, m.id, { kind: 'goal', team_id: s.away.id });
      const b = await waitFor('matches:event');
      expect(b.liveMatches?.[0]).toMatchObject({ away_score: 1 });
      expect(b.liveMatches?.[0].events.map(e => e.kind)).toEqual(['kickoff', 'goal']);
    } finally {
      ws.close();
    }
  });
});
