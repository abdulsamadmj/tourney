import { describe, expect, it } from 'vitest';
import type { Match, MatchEvent, Team } from '@/types/database.types';
import type { TournamentFlow } from '../../tournament/format/contract';
import { clockConfig } from '../clock';
import { createDemoMatchday, type DemoMatchSlice } from '../demoReferee';

type Slice = DemoMatchSlice & { settings: { extra_settings: Record<string, unknown> }; flow: TournamentFlow | null };

class DemoError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function setup(sport = 'badminton') {
  let n = 0;
  const team = (id: string, i: number): Team =>
    ({ id, tournament_id: 't1', name: id.toUpperCase(), slug: id, logo_url: null, primary_color: '#123456', secondary_color: '#ffffff', status: 'active', category: 'MS', created_at: `2026-12-01T00:00:0${i}.000Z`, updated_at: '' }) as Team;
  const s: Slice = {
    tournament: { id: 't1', slug: 'bad', sport },
    settings: {
      extra_settings: {
        badminton: { courts: ['Court 1', 'Court 2'], categories: [{ id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false, rules: { best_of: 1, points_to_win: 11 } }] },
      },
    },
    flow: null,
    teams: ['a', 'b', 'c'].map(team),
    players: [],
    teamMembers: [],
    matches: [] as Match[],
    matchEvents: [] as MatchEvent[],
  };
  const api = createDemoMatchday<Slice>({
    slice: () => s,
    sliceWithMatch: () => s,
    save: () => {},
    role: () => 'admin',
    finalize: () => {},
    clockConfig: () => clockConfig({}),
    error: (status, code, message) => new DemoError(status, code, message),
    newId: prefix => `${prefix}-${++n}`,
    origin: () => '',
  });
  return { s, api };
}

const byCode = (s: Slice, code: string) => s.matches.find(m => m.code === code)!;

describe('demo badminton', () => {
  it('draws, scores, draws the next round and crowns the champion', () => {
    const { s, api } = setup();
    const d = api.badmintonDraw('t1', 'MS');
    expect(d.matches.map(m => [m.code, m.home_team_id, m.away_team_id, m.status])).toEqual([
      ['MS-R1-1', 'a', 'b', 'scheduled'],
      ['MS-R1-2', 'c', null, 'completed'],
    ]);
    expect(s.flow?.stage).toBe('knockout');
    expect(() => api.badmintonDraw('t1', 'MS')).toThrow(/already drawn/);

    const r1 = byCode(s, 'MS-R1-1');
    const started = api.badminton(r1.id, { action: 'start', first_server: 'home' });
    expect(started.live?.status).toBe('live');
    expect(started.live?.badminton?.first_server).toBe('home');
    for (let i = 0; i < 10; i++) api.badminton(r1.id, { action: 'rally', side: 'away', seq: i });
    expect(() => api.badminton(r1.id, { action: 'rally', side: 'away', seq: 3 })).toThrow(/another device/);
    const end = api.badminton(r1.id, { action: 'rally', side: 'away', seq: 10 });
    expect(end.live).toMatchObject({ status: 'completed', winner_team_id: 'b', away_score: 1, home_score: 0 });
    expect(end.live?.events.map(e => e.kind)).toEqual(['kickoff', 'custom', 'full_time']);
    // b won, c had a bye: the final.
    expect(end.progress).toMatchObject({ category: 'MS', next_round: { round: 2, codes: ['MS-R2-1'] } });
    const final = byCode(s, 'MS-R2-1');
    expect([final.home_team_id, final.away_team_id, final.stage, final.venue]).toEqual(['b', 'c', 'final', 'Court 1']);

    // Round 1 can no longer be reopened.
    expect(() => api.badminton(r1.id, { action: 'reopen' })).toThrow(/next round/);

    const wo = api.badminton(final.id, { action: 'retire', side: 'away' });
    expect(wo.live).toMatchObject({ status: 'completed', winner_team_id: 'b' });
    expect(wo.progress).toEqual({ category: 'MS', champion: 'b', completed: true });
    expect((s.settings.extra_settings.badminton as { champions: unknown }).champions).toEqual({ MS: 'b' });
    expect(s.flow?.stage).toBe('completed');
    expect(s.flow?.celebrate_at).toBeTruthy();

    // Taking the walkover back: the champion goes, the tournament plays on.
    const back = api.badminton(final.id, { action: 'undo' });
    expect(back.live?.status).toBe('scheduled');
    expect((s.settings.extra_settings.badminton as { champions: unknown }).champions).toEqual({});
    expect(s.flow?.stage).toBe('knockout');
  });

  it('undoes a match-ending rally with its events (the final: the champion goes), and refuses another sport', () => {
    const { s, api } = setup();
    s.teams = s.teams.slice(0, 2);
    api.badmintonDraw('t1', 'MS');
    const m = byCode(s, 'MS-R1-1');
    api.badminton(m.id, { action: 'start', first_server: 'away' });
    for (let i = 0; i < 11; i++) api.badminton(m.id, { action: 'rally', side: 'home' });
    expect(m.status).toBe('completed');
    expect(s.flow?.stage).toBe('completed');
    const undone = api.badminton(m.id, { action: 'undo' });
    expect(undone.live).toMatchObject({ status: 'live', winner_team_id: null, home_score: 0 });
    expect(undone.live?.badminton?.games[0]).toEqual({ home: 10, away: 0, winner: null });
    expect(undone.live?.events.map(e => e.kind)).toEqual(['kickoff']);
    expect(s.flow?.stage).toBe('knockout');

    const other = setup('football');
    other.s.matches.push({ ...m });
    expect(() => other.api.badminton(m.id, { action: 'rally', side: 'home' })).toThrow(/not a badminton/);
  });
});
