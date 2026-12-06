import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { dataService, setLegacySessionAccount } from '../lib/supabase/dataService';
import { DEFAULT_TOURNAMENT_ID, INITIAL_TEAMS } from '../lib/demo/seed';

const T = DEFAULT_TOURNAMENT_ID;
const byCode = async (code: string) => (await dataService.getMatches(T)).find(m => m.code === code)!;
const codeOf = (e: unknown) => (e as { code?: string }).code;

/** The owner's 2 x 4 flow in the offline demo store (same engine and rules as the Worker). */
describe('Knockout Winner Advancement (demo store, owner format)', () => {
  beforeEach(() => {
    setLegacySessionAccount({ userId: 'demo-admin', role: 'admin', tournamentRole: 'owner' });
    dataService.resetDemoData();
  });
  afterEach(() => setLegacySessionAccount(null));

  it('group draw -> fixtures -> results -> knockout draw -> SF / 3P / F linked -> completed', async () => {
    expect(INITIAL_TEAMS).toHaveLength(8);
    // The seeded auction has a player in the ring: the group draw waits for the auction.
    await expect(dataService.drawCommand(T, 'draw_start', { kind: 'group' })).rejects.toMatchObject({ code: 'auction_running' });
    const ring = (await dataService.getAuctionSession(T))!.current_player_id!;
    await dataService.markPlayerUnsold(T, ring);

    await dataService.drawCommand(T, 'draw_start', { kind: 'group' });
    let live = await dataService.getTournamentLive(T);
    expect(live.flow?.stage).toBe('group_draw');
    await expect(dataService.drawCommand(T, 'draw_end')).rejects.toMatchObject({ code: 'draw_incomplete' });
    const one = await dataService.drawCommand(T, 'draw_next');
    expect(one.pick).toMatchObject({ seq: 1, group_name: 'A' });
    await dataService.drawCommand(T, 'draw_undo');
    await dataService.drawCommand(T, 'draw_auto');
    await dataService.drawCommand(T, 'draw_end');
    live = await dataService.getTournamentLive(T);
    expect(live.flow?.stage).toBe('group_stage');
    expect(live.groups.map(g => g.teams.length)).toEqual([4, 4]);
    let matches = await dataService.getMatches(T);
    expect(matches).toHaveLength(12);
    expect(matches[0].home_team?.members).toBeDefined();
    await expect(dataService.drawCommand(T, 'draw_start', { kind: 'knockout' })).rejects.toMatchObject({ code: 'group_stage_incomplete' });

    for (const [i, m] of matches.entries()) await dataService.finalizeMatchResult(m.id, { home_score: i % 4 === 0 ? 1 : 2, away_score: i % 4 === 0 ? 1 : 0 });
    live = await dataService.getTournamentLive(T);
    expect(live.groupStageComplete).toBe(true);
    await expect(dataService.drawCommand(T, 'draw_reset')).rejects.toMatchObject({ code: 'matches_played' });

    await dataService.drawCommand(T, 'draw_start', { kind: 'knockout' });
    await dataService.drawCommand(T, 'draw_auto');
    await dataService.drawCommand(T, 'draw_end');
    matches = await dataService.getMatches(T);
    expect(matches.filter(m => m.is_knockout).map(m => m.code)).toEqual(['SF1', 'SF2', '3P', 'F']);
    const sf1 = await byCode('SF1');
    expect(sf1.home_source?.[1]).not.toBe(sf1.away_source?.[1]);

    // Level semi: penalties required, then decide; winner -> F home, loser -> 3P home.
    const err = await dataService.finalizeMatchResult(sf1.id, { home_score: 2, away_score: 2 }).catch(e => e);
    expect(codeOf(err)).toBe('penalties_required');
    await dataService.finalizeMatchResult(sf1.id, { home_score: 2, away_score: 2, home_pens: 5, away_pens: 3 });
    const sf2 = await byCode('SF2');
    await dataService.finalizeMatch(sf2.id, 0, 1);
    expect(await byCode('F')).toMatchObject({ home_team_id: sf1.home_team_id, away_team_id: sf2.away_team_id });
    expect(await byCode('3P')).toMatchObject({ home_team_id: sf1.away_team_id, away_team_id: sf2.home_team_id });

    await dataService.finalizeMatchResult((await byCode('3P')).id, { home_score: 1, away_score: 0 });
    await dataService.finalizeMatchResult((await byCode('F')).id, { home_score: 3, away_score: 1 });
    expect((await dataService.getTournamentLive(T)).flow?.stage).toBe('completed');
  });

  it('format save: validated, legacy columns in sync, structure locked after the draw starts', async () => {
    await expect(dataService.saveTournamentFormat(T, { groups: 0 })).rejects.toMatchObject({ code: 'invalid_format' });
    const s = await dataService.saveTournamentFormat(T, { type: 'league', points: { win: 2, draw: 1, loss: 0 } });
    expect(s).toMatchObject({ format: 'round_robin', num_groups: 1, points_win: 2 });
    expect((await dataService.getTournamentLive(T)).format.type).toBe('league');
    await dataService.saveTournamentFormat(T, null);
    const ring = (await dataService.getAuctionSession(T))!.current_player_id!;
    await dataService.markPlayerUnsold(T, ring);
    await dataService.drawCommand(T, 'draw_start', { kind: 'group' });
    await expect(dataService.saveTournamentFormat(T, { groups: 4 })).rejects.toMatchObject({ code: 'format_locked' });
  });

  it('kick-off and pitch edits', async () => {
    await dataService.generateSequentialFixtures(T, 'group_knockout', '2027-01-01T09:00:00');
    const [m] = await dataService.getMatches(T);
    const r = await dataService.updateMatchSchedule(m.id, { venue: 'Turf 2', scheduled_at: '2027-01-01T10:00:00Z' });
    expect(r).toMatchObject({ venue: 'Turf 2', scheduled_at: '2027-01-01T10:00:00.000Z' });
  });
});
