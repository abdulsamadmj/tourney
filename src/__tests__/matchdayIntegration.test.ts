/**
 * Match day wiring in the offline demo (docs/design/MATCHDAY.md): the live matches carry the
 * captains' lineups (squad-filtered), the seeded fixtures come with default lineups, a lineup save
 * shows on the live list, the live screen's clock reads like the referee's, and player stats count
 * the referee's events and the lineups (appearances).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dataService, demoMatchday, seededDemoTournament, setLegacySessionAccount } from '../lib/supabase/dataService';
import { fastForwardDemo } from '../lib/demo/tournamentFlow';
import { getMatchLineups, saveMatchLineup } from '../lib/matchday/lineupApi';
import { liveApi } from '../lib/matchday/liveApi';
import { localTournamentStats } from '../lib/matchday/playerApi';
import { readClock as engineClock } from '../lib/matchday/clock';
import { DEMO_DEFAULT_LINEUP_BY } from '../lib/matchday/demoLineups';
import { eventMinuteLabel, readClock } from '../features/matchday/live/clock';

const ADMIN = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin' as const, displayName: 'Demo Admin' };

function seq(seed = 7) {
  let x = seed;
  return () => {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

describe('match day wiring (demo)', () => {
  beforeEach(async () => {
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData({ seededOnly: true });
    expect(await fastForwardDemo('group_stage', { random: seq() })).toMatchObject({ ok: true });
  });
  const T = () => seededDemoTournament().tournament.id;

  it('group fixtures are ready to kick off, with default lineups, and the simulated results stay off the live list', async () => {
    const board = demoMatchday.board(T());
    const group = board.matches.filter(m => m.stage === 'group');
    expect(group.length).toBe(12);
    expect(group.every(m => m.status === 'scheduled' && m.home_team_id && m.away_team_id)).toBe(true);
    expect(group.every(m => m.lineups.home && m.lineups.away)).toBe(true);
    const first = group[0];
    expect(first.lineups.home!.starters.length).toBeGreaterThan(0);
    expect(first.lineups.home!.starters.length).toBeLessThanOrEqual(7);
    expect(first.lineups.home!.updated_by).toBe(DEMO_DEFAULT_LINEUP_BY);
    expect(demoMatchday.liveMatches(T())).toEqual([]);
  });

  it('a lineup save shows on the live match (squad players only) and through liveApi.lineups', async () => {
    const m = demoMatchday.board(T()).matches.find(x => x.stage === 'group')!;
    const lu = await getMatchLineups(m.match_id);
    const squad = Object.values(lu.players).filter(p => p.team_id === m.home_team_id);
    const [a, b] = squad;
    await saveMatchLineup(m.match_id, m.home_team_id!, {
      starters: [
        { player_id: a.id, x: 0.3, y: 0.4 },
        { player_id: b.id, x: 0.7, y: 0.8 },
      ],
      bench: [],
      captain_player_id: a.id,
      shape: null,
    });
    demoMatchday.liveAction(m.match_id, 'start');
    const live = demoMatchday.liveMatches(T()).find(x => x.match_id === m.match_id)!;
    expect(live.lineups.home?.starters.map(s => s.player_id)).toEqual([a.id, b.id]);
    expect(live.lineups.home?.captain_player_id).toBe(a.id);
    expect(live.lineups.away?.starters.length).toBeGreaterThan(0);
    const viaApi = await liveApi.lineups(m.match_id, m.home_team_id, m.away_team_id);
    expect(viaApi?.home?.starters.map(s => s.player_id)).toEqual([a.id, b.id]);
  });

  it('player stats count the referee events and the lineups', async () => {
    const m = demoMatchday.board(T()).matches.find(x => x.stage === 'group')!;
    const home = m.lineups.home!;
    const away = m.lineups.away!;
    const scorer = home.starters[0].player_id;
    const assist = home.starters[1].player_id;
    const booked = away.starters[0].player_id;
    const og = away.starters[1].player_id;
    const subOn = home.bench[0];
    demoMatchday.liveAction(m.match_id, 'start');
    demoMatchday.addEvent(m.match_id, { kind: 'goal', team_id: m.home_team_id, player_id: scorer, assist_player_id: assist });
    demoMatchday.addEvent(m.match_id, { kind: 'yellow_card', team_id: m.away_team_id, player_id: booked });
    // Own goal: the API names the credited team (home); the scorer plays for away.
    demoMatchday.addEvent(m.match_id, { kind: 'own_goal', team_id: m.home_team_id, player_id: og });
    if (subOn) demoMatchday.addEvent(m.match_id, { kind: 'substitution', team_id: m.home_team_id, player_id: assist, player_in_id: subOn });
    demoMatchday.liveAction(m.match_id, 'end');
    const stats = new Map((await localTournamentStats(T())).map(s => [s.player_id, s]));
    expect(stats.get(scorer)).toMatchObject({ goals: 1, matches: 1, starts: 1, wins: 1 });
    expect(stats.get(assist)).toMatchObject({ assists: 1, matches: 1 });
    expect(stats.get(booked)).toMatchObject({ yellow_cards: 1, matches: 1, wins: 0 });
    expect(stats.get(og)).toMatchObject({ own_goals: 1, goals: 0 });
    if (subOn) expect(stats.get(subOn)).toMatchObject({ matches: 1, starts: 0 });
    // A squad player left out of the lineup did not appear.
    const squadIds = (await getMatchLineups(m.match_id)).players;
    const unused = Object.values(squadIds).find(
      p => p.team_id === m.home_team_id && !home.starters.some(s => s.player_id === p.id) && !home.bench.includes(p.id),
    );
    if (unused) expect(stats.get(unused.id)?.matches ?? 0).toBe(0);
  });
});

describe('live screen clock = referee clock', () => {
  const NOW = Date.parse('2026-12-06T12:00:00Z');
  const at = (ms: number) => new Date(NOW - ms).toISOString();

  it('shows the referee engine minute, stoppage included, and its base minute', () => {
    for (const [period, base, playedMs] of [
      [1, 0, 37_000],
      [1, 0, 9 * 60_000 + 59_000],
      [1, 0, 11 * 60_000 + 5000],
      [2, 10, 4 * 60_000],
      [3, 20, 2 * 60_000 + 10_000],
    ] as const) {
      const clock = { period, running: true, started_at: at(playedMs), elapsed_ms: 0, period_minutes: period === 3 ? 3 : 10, base_minute: base };
      const ref = engineClock(clock, NOW);
      const tv = readClock(clock, NOW);
      expect(tv.label).toBe(ref.minuteText);
      expect(tv.minute).toBe(ref.minute);
      expect(tv.baseMinutes).toBe(base);
    }
    const over = readClock({ period: 1, running: true, started_at: at(11 * 60_000 + 5000), elapsed_ms: 0, period_minutes: 10, base_minute: 0 }, NOW);
    expect(over).toMatchObject({ label: "10+2'", mmss: '10:00', addedMmss: '+1:05' });
  });

  it("an event's stoppage minute reads like the referee console", () => {
    expect(eventMinuteLabel(10, { stoppage: 2 })).toBe("10+2'");
    expect(eventMinuteLabel(7, null)).toBe("7'");
  });
});
