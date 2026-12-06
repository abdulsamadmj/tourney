/**
 * The offline demo's referee engine (src/lib/matchday/demoReferee.ts through dataService's
 * demoMatchday): the same rules as the Worker. Roles, clock, events and score, own goals, the
 * shoot-out, full time with knockout advancement, reopen, referee links.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dataService, demoMatchday, seededDemoTournament, setLegacySessionAccount } from '../lib/supabase/dataService';
import { fastForwardDemo } from '../lib/demo/tournamentFlow';

const ADMIN = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin' as const, displayName: 'Demo Admin' };
const REFEREE = { userId: '00000000-0000-0000-0000-000000000002', role: 'captain' as const, displayName: 'Demo Referee', referee: true };
const CAPTAIN = { userId: '00000000-0000-0000-0000-000000000001', role: 'captain' as const, displayName: 'Demo Captain' };

function seq(seed = 5) {
  let x = seed;
  return () => {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

const code = (fn: () => unknown) => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe('demo referee engine', () => {
  beforeEach(async () => {
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData({ seededOnly: true });
    expect(await fastForwardDemo('knockout', { random: seq() })).toMatchObject({ ok: true });
  });
  const T = () => seededDemoTournament().tournament.id;

  it('who may run matches: admins and the demo referee, not the captain or a spectator', async () => {
    expect(demoMatchday.board(T()).role).toBe('admin');
    setLegacySessionAccount(REFEREE);
    const board = demoMatchday.board(T());
    expect(board.role).toBe('referee');
    expect(board.matches.length).toBeGreaterThan(0);
    expect(board.teams.length).toBe(8);
    expect((await dataService.getTournament(seededDemoTournament().tournament.slug)).viewer).toEqual({ role: null, team_id: null, referee: true });
    expect(code(() => demoMatchday.listReferees(T()))).toBe('forbidden');
    setLegacySessionAccount(CAPTAIN);
    expect(code(() => demoMatchday.board(T()))).toBe('forbidden');
    setLegacySessionAccount(null);
    expect(code(() => demoMatchday.board(T()))).toBe('forbidden');
    // The live list is public: nothing live now (the fast-forward's group results count as just finished).
    expect(demoMatchday.liveMatches(T()).filter(m => m.status !== 'completed')).toEqual([]);
  });

  it('a knockout semi: clock, goals, own goal, level -> shoot-out -> winner to the final; reopen', () => {
    setLegacySessionAccount(REFEREE);
    const board = demoMatchday.board(T());
    const sf = board.matches.find(m => m.code === 'SF1')!;
    const final = () => demoMatchday.board(T()).matches.find(m => m.code === 'F')!;
    expect(sf.status).toBe('scheduled');

    let r = demoMatchday.liveAction(sf.match_id, 'start');
    expect(r.live).toMatchObject({ status: 'live', clock: { period: 1, running: true } });
    expect(demoMatchday.liveMatches(T()).filter(m => m.status !== 'completed').map(m => m.match_id)).toEqual([sf.match_id]);
    expect(demoMatchday.liveMatches(T())[0].match_id).toBe(sf.match_id);
    expect(demoMatchday.liveAction(sf.match_id, 'pause').live?.clock.running).toBe(false);
    expect(code(() => demoMatchday.liveAction(sf.match_id, 'pause'))).toBe('not_running');
    demoMatchday.liveAction(sf.match_id, 'resume');

    const e1 = demoMatchday.addEvent(sf.match_id, { kind: 'goal', team_id: sf.home_team_id });
    expect([e1.live?.home_score, e1.live?.away_score]).toEqual([1, 0]);
    const og = demoMatchday.addEvent(sf.match_id, { kind: 'own_goal', team_id: sf.away_team_id, minute: 3 });
    expect(og.event.team_id).toBe(sf.away_team_id);
    expect([og.live?.home_score, og.live?.away_score]).toEqual([1, 1]);
    const moved = demoMatchday.updateEvent(sf.match_id, e1.event.id, { minute: 2 });
    expect(moved.event.minute).toBe(2);
    expect(code(() => demoMatchday.addEvent(sf.match_id, { kind: 'goal' }))).toBe('bad_request');

    demoMatchday.liveAction(sf.match_id, 'half_time');
    demoMatchday.liveAction(sf.match_id, 'second_half');
    expect(code(() => demoMatchday.liveAction(sf.match_id, 'end'))).toBe('penalties_required');
    expect(demoMatchday.matchLive(sf.match_id).status).toBe('live');

    demoMatchday.liveAction(sf.match_id, 'shootout');
    for (const [team, scored] of [[sf.home_team_id, true], [sf.away_team_id, true], [sf.home_team_id, true], [sf.away_team_id, false]] as const) {
      r = { success: true, action: 'end', live: demoMatchday.addEvent(sf.match_id, { kind: 'shootout_kick', team_id: team, data: { scored } }).live };
    }
    expect(r.live).toMatchObject({ home_pens: 2, away_pens: 1, clock: { period: 5 } });
    const end = demoMatchday.liveAction(sf.match_id, 'end');
    expect(end).toMatchObject({ winner_team_id: sf.home_team_id, loser_team_id: sf.away_team_id, home_pens: 2, away_pens: 1 });
    expect(end.live?.status).toBe('completed');
    expect(end.live?.events.at(-1)?.kind).toBe('full_time');
    expect(final().home_team_id).toBe(sf.home_team_id);
    expect(code(() => demoMatchday.addEvent(sf.match_id, { kind: 'goal', team_id: sf.home_team_id }))).toBe('match_completed');

    const re = demoMatchday.liveAction(sf.match_id, 'reopen');
    expect(re.live).toMatchObject({ status: 'live', winner_team_id: null, home_pens: 2 });
    expect(final().home_team_id).toBeNull();
    expect(re.live?.events.some(e => e.kind === 'full_time')).toBe(false);
    // Delete a goal: the score comes down.
    const del = demoMatchday.deleteEvent(sf.match_id, e1.event.id);
    expect([del.live.home_score, del.live.away_score]).toEqual([0, 1]);
  });

  it('referee links in the demo open the console as the demo referee', () => {
    const link = demoMatchday.createReferee(T(), 'Pitch 1');
    expect(link.url).toMatch(/\/referee\?as=referee$/);
    expect(demoMatchday.listReferees(T()).map(r => r.label)).toContain('Pitch 1');
    expect(demoMatchday.refereeLink(T(), link.user_id).url).toBe(link.url);
    demoMatchday.revokeReferee(T(), link.user_id);
    expect(demoMatchday.listReferees(T()).some(r => r.user_id === link.user_id)).toBe(false);
  });
});
