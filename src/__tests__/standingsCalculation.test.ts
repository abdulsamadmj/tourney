import { describe, it, expect, beforeEach } from 'vitest';
import { dataService } from '../lib/supabase/dataService';
import { DEFAULT_TOURNAMENT_ID } from '../lib/demo/seed';

describe('Standings Calculation & Tie-Breakers', () => {
  beforeEach(() => {
    dataService.resetDemoData();
  });

  it('accurately calculates points, wins, and goal difference from completed matches', async () => {
    // The seed has no fixtures: generate them (one-shot, engine), then finalise one result.
    await dataService.generateSequentialFixtures(DEFAULT_TOURNAMENT_ID, 'group_knockout', '2027-01-01T09:00:00');
    const [m] = await dataService.getMatches(DEFAULT_TOURNAMENT_ID);
    await dataService.finalizeMatch(m.id, 3, 2);
    const standings = await dataService.getStandings(DEFAULT_TOURNAMENT_ID);

    expect(standings.length).toBe(8);
    const home = standings.find(s => s.team_id === m.home_team_id);
    expect(home).toMatchObject({ played: 1, won: 1, goals_for: 3, goals_against: 2, goal_difference: 1, points: 3 });
    const away = standings.find(s => s.team_id === m.away_team_id);
    expect(away).toMatchObject({ played: 1, lost: 1, goals_for: 2, goals_against: 3, goal_difference: -1, points: 0 });

    // The engine's standings (per group, with ranks) agree.
    const live = await dataService.getTournamentLive(DEFAULT_TOURNAMENT_ID);
    const group = Object.values(live.standings).find(rows => rows.some(r => r.team_id === m.home_team_id))!;
    expect(group[0]).toMatchObject({ team_id: m.home_team_id, points: 3, rank: 1, qualifies: true });
  });
});
