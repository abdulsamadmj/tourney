import { describe, it, expect, beforeEach } from 'vitest';
import { dataService } from '../lib/supabase/dataService';

describe('Standings Calculation & Tie-Breakers', () => {
  beforeEach(() => {
    dataService.resetDemoData();
  });

  it('accurately calculates points, wins, and goal difference from completed matches', async () => {
    const tournamentId = 'a0000000-0000-0000-0000-000000000001';
    const standings = await dataService.getStandings(tournamentId);

    expect(standings.length).toBeGreaterThan(0);

    // In seed data: Neon Strikers won 3-2 against Red Titans
    const neon = standings.find((s) => s.team_name === 'Neon Strikers FC');
    expect(neon).toBeDefined();
    expect(neon?.played).toBe(1);
    expect(neon?.won).toBe(1);
    expect(neon?.goals_for).toBe(3);
    expect(neon?.goals_against).toBe(2);
    expect(neon?.goal_difference).toBe(1);
    expect(neon?.points).toBe(3);

    const titans = standings.find((s) => s.team_name === 'Red Titans SC');
    expect(titans).toBeDefined();
    expect(titans?.played).toBe(1);
    expect(titans?.lost).toBe(1);
    expect(titans?.goals_for).toBe(2);
    expect(titans?.goals_against).toBe(3);
    expect(titans?.goal_difference).toBe(-1);
    expect(titans?.points).toBe(0);
  });
});
