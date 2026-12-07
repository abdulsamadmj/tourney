/**
 * Tournament format and live draws (docs/design/TOURNAMENT_FORMAT.md) through HTTP: the draw ops on
 * POST /api/tournaments/:id/auction/:op, GET /api/tournaments/:id/flow, fixtures, results with
 * penalties, the knockout draw rules, stage changes, permissions and reset rules, the format setting.
 */
import { describe, expect, it } from 'vitest';
import type { KnockoutDrawState, GroupDrawState, TournamentLive } from '../../../src/lib/tournament/format/contract';
import type { Match, TournamentSettings } from '../../../src/types/database.types';
import { addTeamWithCaptain, createTournament, signUp, type Client } from './harness';

type Live = Omit<TournamentLive, 'loading'>;
type Body = Record<string, unknown> & { code?: string; state?: GroupDrawState & KnockoutDrawState; pick?: { team_id: string; position?: number; forced?: boolean }; picks?: { at: string }[] };
const cmd = (c: Client, T: string, op: string, body: Record<string, unknown> = {}) => c.post<Body>(`/api/tournaments/${T}/auction/${op}`, body);
const flow = async (c: Client, T: string) => (await c.get<Live>(`/api/tournaments/${T}/flow`)).body;
const matchesOf = async (c: Client, T: string) => (await c.get<Match[]>(`/api/tournaments/${T}/matches`)).body;
const finalize = (c: Client, id: string, body: Record<string, unknown>) => c.post<Record<string, unknown> & { code?: string }>(`/api/matches/${id}/finalize`, body);

async function setup(label: string, n = 8) {
  const owner = await signUp(label);
  const T = (await createTournament(owner, { settings: { max_teams: 16 } } as never)).tournament.id;
  const cap = await addTeamWithCaptain(owner, T, `${label} Captain FC`);
  for (let i = 1; i < n; i++) {
    const r = await owner.post('/api/teams', { tournament_id: T, name: `${label} Team ${i}` });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
  return { owner, T, cap };
}

describe('the owner format over HTTP: group draw -> fixtures -> results -> knockout draw -> SF/3P/F -> completed', () => {
  it('runs end to end with the rules and permissions', async () => {
    const { owner, T, cap } = await setup('fmt');

    // Before anything: stage setup, the owner format.
    const f0 = await flow(owner, T);
    expect(f0.flow).toBeNull();
    expect(f0.format).toMatchObject({ type: 'groups_knockout', groups: 2, advancePerGroup: 2 });
    expect((await flow(cap.captain, T)).format.groups).toBe(2);

    // Admin only; kind required; no knockout draw before the group stage.
    expect((await cmd(cap.captain, T, 'draw_start', { kind: 'group' })).status).toBe(403);
    expect((await cmd(owner, T, 'celebrate', { action: 'play' })).body.code).toBe('wrong_stage');
    expect((await cmd(owner, T, 'draw_start', {})).status).toBe(400);
    const early = await cmd(owner, T, 'draw_start', { kind: 'knockout' });
    expect([early.status, early.body.code]).toEqual([409, 'wrong_stage']);
    expect((await cmd(owner, T, 'draw_next')).body.code).toBe('no_draw');

    const start = await cmd(owner, T, 'draw_start', { kind: 'group' });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body.state).toMatchObject({ kind: 'group_draw', done: false, next_group_index: 0 });
    expect(start.body.state!.groups.map(g => g.name)).toEqual(['A', 'B']);
    expect(start.body.state!.pots[0]).toHaveLength(8);
    let live = await flow(owner, T);
    expect(live.flow?.stage).toBe('group_draw');
    expect(live.groups.map(g => [g.name, g.teams.length])).toEqual([['A', 0], ['B', 0]]);

    expect((await cmd(owner, T, 'draw_end')).body.code).toBe('draw_incomplete');
    expect((await cmd(owner, T, 'draw_undo')).body.code).toBe('nothing_to_undo');
    for (const op of ['draw_next', 'draw_auto', 'draw_undo', 'draw_end', 'draw_reset']) expect((await cmd(cap.captain, T, op)).status).toBe(403);

    // One pick, written with group_teams in the same batch; undo removes it.
    const p1 = await cmd(owner, T, 'draw_next');
    expect(p1.status).toBe(200);
    expect(p1.body.pick).toMatchObject({ seq: 1, group_name: 'A', pot: 1 });
    live = await flow(owner, T);
    expect(live.groups[0].teams).toEqual([{ team_id: p1.body.pick!.team_id, position: p1.body.pick!.position }]);
    expect((await cmd(owner, T, 'draw_undo')).status).toBe(200);
    expect((await flow(owner, T)).groups[0].teams).toEqual([]);

    // Next, then all the rest a beat apart.
    expect((await cmd(owner, T, 'draw_next')).status).toBe(200);
    const auto = await cmd(owner, T, 'draw_auto');
    expect(auto.status).toBe(200);
    expect(auto.body.picks).toHaveLength(7);
    const gaps = auto.body.picks!.slice(1).map((p, i) => Date.parse(p.at) - Date.parse(auto.body.picks![i].at));
    expect(gaps.every(g => g === 4000)).toBe(true);
    expect((await cmd(owner, T, 'draw_next')).body.code).toBe('draw_done');
    live = await flow(owner, T);
    for (const g of live.groups) expect(g.teams.map(t => t.position)).toEqual([1, 2, 3, 4]);

    // Finish: 12 group fixtures, A/B interleaved, nobody back to back, members for the scorer.
    const end = await cmd(owner, T, 'draw_end');
    expect(end.body).toMatchObject({ stage: 'group_stage', matches: 12 });
    let ms = await matchesOf(owner, T);
    expect(ms).toHaveLength(12);
    expect(ms.map(m => m.code!.slice(0, 3))).toEqual(Array.from({ length: 12 }, (_, i) => (i % 2 ? 'G-B' : 'G-A')));
    expect(ms.every(m => m.stage === 'group' && m.group_id && m.round && m.venue === 'Turf 1')).toBe(true);
    const last = new Map<string, number>();
    ms.forEach((m, i) => {
      for (const t of [m.home_team_id!, m.away_team_id!]) {
        if (last.has(t)) expect(i - last.get(t)!).toBeGreaterThan(1);
        last.set(t, i);
      }
    });
    expect(Date.parse(ms[1].scheduled_at!) - Date.parse(ms[0].scheduled_at!)).toBe(30 * 60_000);
    expect(Array.isArray(ms[0].home_team?.members)).toBe(true);
    const capMatch = ms.find(m => m.home_team_id === cap.team.id || m.away_team_id === cap.team.id)!;
    expect(capMatch).toBeTruthy();

    // Group stage running: no knockout draw yet; structure locked; points still editable (kept in sync).
    expect((await cmd(owner, T, 'draw_start', { kind: 'knockout' })).body.code).toBe('group_stage_incomplete');
    const locked = await owner.patch<{ code?: string }>(`/api/tournaments/${T}/settings`, { extra_settings: { format: { groups: 4 } } });
    expect([locked.status, locked.body.code]).toEqual([409, 'format_locked']);
    const pts = await owner.patch<TournamentSettings>(`/api/tournaments/${T}/settings`, { extra_settings: { format: { points: { win: 3, draw: 1, loss: 0 }, tiebreakers: ['points', 'goal_difference', 'h2h_points', 'lots'] } } });
    expect(pts.status, JSON.stringify(pts.body)).toBe(200);
    expect(pts.body).toMatchObject({ points_win: 3, points_draw: 1, points_loss: 0, format: 'group_knockout', num_groups: 2, teams_advancing_per_group: 2 });
    expect(pts.body.tie_breaker_rules).toEqual(['points', 'goal_difference', 'h2h_points', 'lots']);

    // Schedule edit (admin only).
    expect((await cap.captain.patch(`/api/matches/${ms[0].id}/schedule`, { venue: 'Turf 9' })).status).toBe(403);
    const moved = await owner.patch<Match>(`/api/matches/${ms[0].id}/schedule`, { venue: 'Turf 2', scheduled_at: '2027-01-01T10:00:00+05:30' });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ venue: 'Turf 2', scheduled_at: '2027-01-01T04:30:00.000Z' });

    // Results: captains cannot finalise; home teams win 2-0 except some draws.
    expect((await finalize(cap.captain, ms[0].id, { home_score: 1, away_score: 0 })).status).toBe(403);
    for (const [i, m] of ms.entries()) {
      const r = await finalize(owner, m.id, i % 5 === 0 ? { home_score: 1, away_score: 1 } : { home_score: 2, away_score: 0 });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.stage).toBe('group_stage');
    }
    live = await flow(owner, T);
    expect(live.groupStageComplete).toBe(true);
    expect(live.flow?.stage).toBe('group_stage');
    for (const g of live.groups) {
      const rows = live.standings[g.id];
      expect(rows.map(r => r.rank)).toEqual([1, 2, 3, 4]);
      expect(rows.filter(r => r.qualifies).map(r => r.rank)).toEqual([1, 2]);
      expect(rows.reduce((n, r) => n + r.played, 0)).toBe(12);
    }
    const reset = await cmd(owner, T, 'draw_reset');
    expect([reset.status, reset.body.code]).toEqual([409, 'matches_played']);

    // Knockout draw: winners pot / runners-up pot; never the same group.
    const ks = await cmd(owner, T, 'draw_start', { kind: 'knockout' });
    expect(ks.status, JSON.stringify(ks.body)).toBe(200);
    expect(ks.body.state).toMatchObject({ kind: 'knockout_draw', mode: 'drawn', avoidSameGroup: true });
    expect([...ks.body.state!.winnersPot].sort()).toEqual(['1A', '1B']);
    expect([...ks.body.state!.runnersPot].sort()).toEqual(['2A', '2B']);
    const k1 = await cmd(owner, T, 'draw_next');
    expect(k1.body.pick).toMatchObject({ tie: 'SF1', side: 'home' });
    const k2 = await cmd(owner, T, 'draw_next');
    expect(k2.body.pick).toMatchObject({ tie: 'SF1', side: 'away', forced: true });
    expect((await cmd(owner, T, 'draw_auto')).status).toBe(200);
    live = await flow(owner, T);
    const kd = live.flow!.draw_state as KnockoutDrawState;
    for (const t of kd.ties) expect(t.home!.slot[1]).not.toBe(t.away!.slot[1]);
    const kend = await cmd(owner, T, 'draw_end');
    expect(kend.body).toMatchObject({ stage: 'knockout', matches: 4 });

    ms = await matchesOf(owner, T);
    const by = (code: string) => ms.find(m => m.code === code)!;
    expect(['SF1', 'SF2', '3P', 'F'].map(c => by(c)?.stage)).toEqual(['semi_final', 'semi_final', 'third_place', 'final']);
    expect(by('SF1')).toMatchObject({ next_match_id: by('F').id, next_match_slot: 'home', loser_next_match_id: by('3P').id, loser_next_match_slot: 'home', match_number: 13 });
    expect(by('SF2')).toMatchObject({ next_match_id: by('F').id, next_match_slot: 'away', loser_next_match_id: by('3P').id, loser_next_match_slot: 'away' });
    expect(by('F')).toMatchObject({ home_source: 'W:SF1', away_source: 'W:SF2', home_team_id: null });
    expect(by('3P')).toMatchObject({ home_source: 'L:SF1', away_source: 'L:SF2' });
    expect(by('SF1').home_team_id).toBe(kd.ties[0].home!.team_id);
    expect(Date.parse(by('SF1').scheduled_at!)).toBeGreaterThan(Math.max(...ms.filter(m => m.stage === 'group').map(m => Date.parse(m.scheduled_at!))));

    // A level semi needs penalties; pens decide; winner to F, loser to 3P.
    const noPens = await finalize(owner, by('SF1').id, { home_score: 1, away_score: 1 });
    expect([noPens.status, noPens.body.code]).toEqual([400, 'penalties_required']);
    expect((await finalize(owner, by('SF1').id, { home_score: 1, away_score: 1, home_pens: 4, away_pens: 4 })).body.code).toBe('penalties_level');
    const sf1 = await finalize(owner, by('SF1').id, { home_score: 1, away_score: 1, home_pens: 3, away_pens: 5 });
    expect(sf1.body).toMatchObject({ winner_team_id: by('SF1').away_team_id, loser_team_id: by('SF1').home_team_id, home_pens: 3, away_pens: 5 });
    expect((await finalize(owner, by('SF2').id, { home_score: 3, away_score: 0 })).status).toBe(200);
    ms = await matchesOf(owner, T);
    expect(by('F')).toMatchObject({ home_team_id: by('SF1').away_team_id, away_team_id: by('SF2').home_team_id });
    expect(by('3P')).toMatchObject({ home_team_id: by('SF1').home_team_id, away_team_id: by('SF2').away_team_id });
    expect(by('SF1')).toMatchObject({ home_pens: 3, away_pens: 5, winner_team_id: by('SF1').away_team_id });

    expect((await finalize(owner, by('3P').id, { home_score: 2, away_score: 1 })).body.stage).toBe('knockout');
    const fin = await finalize(owner, by('F').id, { home_score: 0, away_score: 1 });
    expect(fin.body.stage).toBe('completed');
    live = await flow(owner, T);
    expect(live.flow?.stage).toBe('completed');
    expect(live.matches.find(m => m.code === 'F')).toMatchObject({ status: 'completed', winner_team_id: by('SF2').home_team_id });
    // Nothing more to draw.
    expect((await cmd(owner, T, 'draw_start', { kind: 'knockout' })).body.code).toBe('matches_played');

    // The final whistle started the Road to the Final on every screen.
    const at0 = live.flow?.celebrate_at;
    expect(typeof at0).toBe('string');
    expect(Math.abs(Date.parse(at0!) - Date.now())).toBeLessThan(60_000);
    // Admin only; action checked; replay = a new timestamp; skip = the board at rest.
    expect((await cmd(cap.captain, T, 'celebrate', { action: 'play' })).status).toBe(403);
    expect((await cmd(owner, T, 'celebrate', { action: 'dance' })).status).toBe(400);
    await new Promise(r => setTimeout(r, 15));
    const replay = await cmd(owner, T, 'celebrate', { action: 'play' });
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    const at1 = (await flow(owner, T)).flow?.celebrate_at;
    expect(at1).toBe(replay.body.celebrate_at);
    expect(Date.parse(at1!)).toBeGreaterThan(Date.parse(at0!));
    expect((await cmd(owner, T, 'celebrate', { action: 'skip' })).body).toMatchObject({ celebrate_at: null });
    expect((await flow(owner, T)).flow).toMatchObject({ stage: 'completed', celebrate_at: null });
  });
});

describe('fixtures reveal replay (docs/design/MATCHDAY.md)', () => {
  it('fixtures_replay: admin only, once fixtures exist; every screen gets the replay time in the flow', async () => {
    const { owner, T, cap } = await setup('fxreplay', 8);
    const early = await cmd(owner, T, 'fixtures_replay');
    expect([early.status, early.body.code]).toEqual([409, 'wrong_stage']);
    expect((await cmd(owner, T, 'draw_start', { kind: 'group' })).status).toBe(200);
    expect((await cmd(owner, T, 'draw_auto')).status).toBe(200);
    expect((await cmd(owner, T, 'draw_end')).body).toMatchObject({ stage: 'group_stage', matches: 12 });
    const before = await flow(owner, T);
    expect((await cmd(cap.captain, T, 'fixtures_replay')).status).toBe(403);
    const r = await cmd(owner, T, 'fixtures_replay');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ success: true, stage: 'group_stage' });
    const after = await flow(cap.captain, T);
    expect(after.flow?.stage).toBe('group_stage');
    const state = after.flow?.draw_state as (GroupDrawState & { fixtures_replay_at?: string }) | null;
    expect(state?.fixtures_replay_at).toBe(r.body.replay_at);
    expect(state?.done).toBe(true);
    expect(Date.parse(after.flow!.updated_at)).toBeGreaterThanOrEqual(Date.parse(before.flow!.updated_at));
    expect(after.matches).toHaveLength(12);
  });
});

describe('match days (format.schedule.days) and fixtures_retime', () => {
  it('the owner evening: fixtures planned into 18:00-22:00 IST; a schedule change re-times the unplayed ones', async () => {
    const { owner, T, cap } = await setup('mdays', 8);
    const ist = (iso: string | null) => new Date(Date.parse(iso!) + 330 * 60_000).toISOString().slice(11, 16);
    const days = (start: string, end: string) => ({
      extra_settings: { format: { schedule: { days: [{ date: '2026-12-13', start, end }], matchMinutes: 10, pitches: 1, breakMode: 'fit', utcOffsetMinutes: 330 } } },
    });
    const bad = await owner.patch<{ code?: string }>(`/api/tournaments/${T}/settings`, { extra_settings: { format: { schedule: { days: [{ date: '2026-12-13', start: '22:00', end: '18:00' }] } } } });
    expect([bad.status, bad.body.code]).toEqual([400, 'invalid_format']);
    const saved = await owner.patch(`/api/tournaments/${T}/settings`, days('18:00', '22:00'));
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await flow(owner, T)).format.schedule).toMatchObject({ days: [{ date: '2026-12-13', start: '18:00', end: '22:00' }], breakMode: 'fit', matchMinutes: 10 });

    expect((await cmd(owner, T, 'fixtures_retime')).body.code).toBe('wrong_stage');
    await cmd(owner, T, 'draw_start', { kind: 'group' });
    await cmd(owner, T, 'draw_auto');
    const end = await cmd(owner, T, 'draw_end');
    expect(end.body).toMatchObject({ stage: 'group_stage', matches: 12 });
    expect(end.body.warning).toBeUndefined();
    const ms = (await matchesOf(owner, T)).sort((a, b) => a.match_number - b.match_number);
    expect(ms.map(m => ist(m.scheduled_at))).toEqual(['18:00', '18:13', '18:26', '18:39', '18:52', '19:05', '19:18', '19:31', '19:44', '19:57', '20:10', '20:23']);

    // The first match is played; then the evening moves an hour later.
    expect((await finalize(owner, ms[0].id, { home_score: 1, away_score: 0 })).status).toBe(200);
    expect((await owner.patch(`/api/tournaments/${T}/settings`, days('19:00', '23:00'))).status).toBe(200);
    expect((await cmd(cap.captain, T, 'fixtures_retime')).status).toBe(403);
    const r = await cmd(owner, T, 'fixtures_retime');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ success: true, stage: 'group_stage', retimed: 11 });
    const after = (await matchesOf(owner, T)).sort((a, b) => a.match_number - b.match_number);
    expect(ist(after[0].scheduled_at)).toBe('18:00');
    expect(after.slice(1).map(m => ist(m.scheduled_at))).toEqual(['19:13', '19:26', '19:39', '19:52', '20:05', '20:18', '20:31', '20:44', '20:57', '21:10', '21:23']);
    expect((await cmd(owner, T, 'fixtures_retime')).body).toMatchObject({ retimed: 0 });

    // Too short: draw ops warn, settings save is still allowed.
    expect((await owner.patch(`/api/tournaments/${T}/settings`, days('19:00', '20:00'))).status).toBe(200);
    const warn = await cmd(owner, T, 'fixtures_retime');
    expect(warn.body.warning).toMatch(/window is 60 min — add a pitch, a day, or shorten matches/);
  });
});

describe('reset, format setting, legacy generator, live snapshot', () => {
  it('draw_reset before any group match: back to setup, groups and fixtures cleared', async () => {
    const { owner, T } = await setup('fmtreset', 6);
    expect((await cmd(owner, T, 'draw_start', { kind: 'group' })).status).toBe(200);
    expect((await cmd(owner, T, 'draw_auto')).status).toBe(200);
    expect((await cmd(owner, T, 'draw_end')).body).toMatchObject({ stage: 'group_stage', matches: 6 });
    expect((await cmd(owner, T, 'draw_reset')).status).toBe(200);
    const live = await flow(owner, T);
    expect(live.flow).toMatchObject({ stage: 'setup', draw_state: null });
    expect(live.groups).toEqual([]);
    expect(await matchesOf(owner, T)).toEqual([]);
    // Restartable.
    expect((await cmd(owner, T, 'draw_start', { kind: 'group' })).status).toBe(200);
  });

  it('too few teams for the format; invalid format refused; league type', async () => {
    const { owner, T } = await setup('fmtsmall', 3);
    expect((await cmd(owner, T, 'draw_start', { kind: 'group' })).body.code).toBe('invalid_format');
    const bad = await owner.patch<{ code?: string }>(`/api/tournaments/${T}/settings`, { extra_settings: { format: { groups: 0 } } });
    expect([bad.status, bad.body.code]).toEqual([400, 'invalid_format']);
    expect((await owner.patch<{ code?: string }>(`/api/tournaments/${T}/settings`, { extra_settings: { format: { nope: 1 } } })).status).toBe(400);
    const ok = await owner.patch<TournamentSettings>(`/api/tournaments/${T}/settings`, { extra_settings: { format: { type: 'league', points: { win: 2, draw: 1, loss: 0 } } } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ format: 'round_robin', num_groups: 1, points_win: 2 });
    expect((await flow(owner, T)).format).toMatchObject({ type: 'league', points: { win: 2, draw: 1, loss: 0 } });
    // A settings save of the points column alone updates the stored format's points.
    await owner.patch(`/api/tournaments/${T}/settings`, { points_win: 4 });
    expect((await flow(owner, T)).format.points.win).toBe(4);

    expect((await cmd(owner, T, 'draw_start', { kind: 'knockout' })).body.code).toBe('wrong_format');
    expect((await cmd(owner, T, 'draw_start', { kind: 'group' })).status).toBe(200);
    await cmd(owner, T, 'draw_auto');
    expect((await cmd(owner, T, 'draw_end')).body).toMatchObject({ stage: 'league', matches: 3 });
    const ms = await matchesOf(owner, T);
    expect(ms.every(m => m.code!.startsWith('L-'))).toBe(true);
    for (const m of ms) await finalize(owner, m.id, { home_score: 1, away_score: 1 });
    expect((await flow(owner, T)).flow?.stage).toBe('completed');
  });

  it('POST fixtures/generate still works, through the engine', async () => {
    const { owner, T } = await setup('fmtgen', 4);
    const r = await owner.post<Match[]>(`/api/tournaments/${T}/fixtures/generate`, { format: 'round_robin', start: '2027-01-01T10:00:00Z' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toHaveLength(6);
    expect(r.body[0].scheduled_at).toBe('2027-01-01T10:00:00.000Z');
    expect((await flow(owner, T)).flow?.stage).toBe('league');
    const g = await owner.post<Match[]>(`/api/tournaments/${T}/fixtures/generate`, { format: 'group_knockout', start: '2027-01-01T10:00:00Z' });
    expect(g.status).toBe(201);
    expect(g.body).toHaveLength(2);
    const live = await flow(owner, T);
    expect(live.flow?.stage).toBe('group_stage');
    expect(live.groups.map(x => x.teams.length)).toEqual([2, 2]);
  });

  it('open screens get the flow in the pushed snapshot, also after a match result', async () => {
    const owner = await signUp('fmtlive');
    const T = (await createTournament(owner)).tournament.id;
    const cap = await addTeamWithCaptain(owner, T, 'Live Cap');
    for (let i = 1; i < 4; i++) await owner.post('/api/teams', { tournament_id: T, name: `Live ${i}` });
    await owner.patch(`/api/tournaments/${T}/settings`, { extra_settings: { format: { type: 'league' } } });

    type Snap = Live;
    const snaps: { reason: string; snap: Snap }[] = [];
    const ws = cap.captain.ws(`/api/realtime/${T}?topics=auction`);
    ws.addEventListener('message', e => {
      try {
        const m = JSON.parse(String(e.data)) as { reason?: string; snapshot?: Snap };
        if (m.snapshot) snaps.push({ reason: m.reason ?? '', snap: m.snapshot });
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
        const hit = snaps.find(s => s.reason === reason);
        if (hit) return hit.snap;
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error(`no snapshot for ${reason}`);
    };
    try {
      await cmd(owner, T, 'draw_start', { kind: 'group' });
      const s1 = await waitFor('draw_start');
      expect(s1.flow?.stage).toBe('group_draw');
      expect(s1.format.type).toBe('league');
      await cmd(owner, T, 'draw_auto');
      await cmd(owner, T, 'draw_end');
      const s2 = await waitFor('draw_end');
      expect(s2.matches).toHaveLength(6);
      expect(Object.values(s2.standings)[0]).toHaveLength(4);
      const first = s2.matches[0];
      await finalize(owner, first.id, { home_score: 2, away_score: 0 });
      const s3 = await waitFor('matches:finalized');
      expect(s3.matches.find(m => m.id === first.id)).toMatchObject({ status: 'completed', home_score: 2 });
      expect(Object.values(s3.standings)[0][0]).toMatchObject({ team_id: first.home_team_id, points: 3 });
    } finally {
      ws.close();
    }
  });

  it('pages listing matches (matches topic) hear about fixtures made or cleared by a draw', async () => {
    const { owner, T } = await setup('fmtmtopic', 4);
    const reasons: string[] = [];
    const ws = owner.ws(`/api/realtime/${T}?topics=matches`);
    ws.addEventListener('message', e => {
      try {
        const m = JSON.parse(String(e.data)) as { topic?: string; reason?: string };
        if (m.topic === 'matches' && m.reason) reasons.push(m.reason);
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
      while (Date.now() < end && !reasons.includes(reason)) await new Promise(r => setTimeout(r, 50));
      expect(reasons).toContain(reason);
    };
    try {
      await cmd(owner, T, 'draw_start', { kind: 'group' });
      await waitFor('draw_start');
      await cmd(owner, T, 'draw_auto');
      await cmd(owner, T, 'draw_end');
      await waitFor('draw_end');
      await cmd(owner, T, 'draw_reset');
      await waitFor('draw_reset');
      // A pick changes no fixture: no matches notification for it.
      expect(reasons.filter(r => r === 'draw_auto' || r === 'draw_next')).toEqual([]);
    } finally {
      ws.close();
    }
  });
});
