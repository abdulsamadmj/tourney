/**
 * The demo's tournament fast-forward (DemoDock "Tournament" buttons, ?stage=) and the autopilot
 * standing down once the auction is over or the tournament has moved on.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dataService, seededDemoTournament, setLegacySessionAccount } from '../lib/supabase/dataService';
import { autopilotShouldWait } from '../lib/demo/auctionSimulator';
import { fastForwardDemo } from '../lib/demo/tournamentFlow';

/** Deterministic random source. */
function seq(seed = 7) {
  let x = seed;
  return () => {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

describe('demo autopilot stands down', () => {
  it('waits once the auction is finished, in the rounds, or after the auction stage', () => {
    expect(autopilotShouldWait({ stage: 'setup', auction: { phase: 'auction', status: 'active' } })).toBe(false);
    expect(autopilotShouldWait({ stage: 'setup', auction: null })).toBe(false);
    expect(autopilotShouldWait({ stage: 'setup', auction: { phase: 'auction', status: 'completed' } })).toBe(true);
    expect(autopilotShouldWait({ stage: 'setup', auction: { phase: 'squad_reveal', status: 'active' } })).toBe(true);
    for (const stage of ['group_draw', 'group_stage', 'knockout_draw', 'knockout', 'completed']) {
      expect(autopilotShouldWait({ stage, auction: { phase: 'auction', status: 'active' } })).toBe(true);
    }
  });
});

describe('demo tournament fast-forward', () => {
  beforeEach(() => {
    setLegacySessionAccount({ userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' });
    dataService.resetDemoData({ seededOnly: true });
  });
  const id = () => seededDemoTournament().tournament.id;

  it('group stage with results: groups drawn, 12 fixtures, the ring cleared, N results in', async () => {
    const r = await fastForwardDemo('group_stage', { groupResults: 5, random: seq() });
    expect(r).toMatchObject({ ok: true });
    const live = await dataService.getTournamentLive(id());
    expect(live.flow?.stage).toBe('group_stage');
    expect(live.groups.map(g => g.teams.length)).toEqual([4, 4]);
    expect(live.matches.filter(m => m.stage === 'group')).toHaveLength(12);
    expect(live.matches.filter(m => m.status === 'completed')).toHaveLength(5);
    expect((await dataService.getAuctionSession(id()))?.current_player_id).toBeFalsy();
    expect(seededDemoTournament().stage).toBe('group_stage');
  });

  it('completed: semis, losers final and final played (level knockout matches on penalties), champion known', async () => {
    const r = await fastForwardDemo('completed', { random: seq(11) });
    expect(r).toMatchObject({ ok: true });
    const live = await dataService.getTournamentLive(id());
    expect(live.flow?.stage).toBe('completed');
    // It ends by playing the Road to the Final on every screen.
    expect(Math.abs(Date.parse(live.flow!.celebrate_at!) - Date.now())).toBeLessThan(10_000);
    const ko = live.matches.filter(m => m.stage !== 'group');
    expect(ko.map(m => m.code).sort()).toEqual(['3P', 'F', 'SF1', 'SF2']);
    for (const m of ko) {
      expect(m.status).toBe('completed');
      expect(m.winner_team_id).toBeTruthy();
      if (m.home_score === m.away_score) expect(m.home_pens).not.toBe(m.away_pens);
    }
  });

  it('a target behind the current stage reseeds first; knockout draw stops before the first pick', async () => {
    await fastForwardDemo('knockout', { knockoutResults: 1, random: seq(3) });
    const r = await fastForwardDemo('knockout_draw', { random: seq(5) });
    expect(r).toMatchObject({ ok: true });
    const live = await dataService.getTournamentLive(id());
    expect(live.flow?.stage).toBe('knockout_draw');
    expect(live.flow?.draw_state?.picks).toHaveLength(0);
    expect(live.matches.filter(m => m.stage === 'group' && m.status === 'completed')).toHaveLength(12);
  });

  it('celebrate: replay and skip in the demo store (completed stage only)', async () => {
    await expect(dataService.celebrateCommand(id(), 'play')).rejects.toMatchObject({ code: 'wrong_stage' });
    await fastForwardDemo('completed', { random: seq(5) });
    const before = (await dataService.getTournamentLive(id())).flow!.celebrate_at!;
    await new Promise(r => setTimeout(r, 5));
    await dataService.celebrateCommand(id(), 'play');
    const replay = (await dataService.getTournamentLive(id())).flow!.celebrate_at!;
    expect(Date.parse(replay)).toBeGreaterThan(Date.parse(before));
    await dataService.celebrateCommand(id(), 'skip');
    expect((await dataService.getTournamentLive(id())).flow).toMatchObject({ stage: 'completed', celebrate_at: null });
    // Back before the end (a new group draw): the celebration is dropped.
    await fastForwardDemo('setup');
    expect((await dataService.getTournamentLive(id())).flow?.celebrate_at ?? null).toBeNull();
  });
});
