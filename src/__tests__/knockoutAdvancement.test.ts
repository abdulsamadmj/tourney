import { describe, it, expect, beforeEach } from 'vitest';
import { dataService } from '../lib/supabase/dataService';

describe('Knockout Winner Advancement', () => {
  beforeEach(() => {
    dataService.resetDemoData();
  });

  it('automatically advances semifinal winner to grand final match slot', async () => {
    const semiFinal1Id = 'f0000000-0000-0000-0000-000000000007';
    const finalMatchId = 'f0000000-0000-0000-0000-000000000009';
    const winningTeamId = 'b0000000-0000-0000-0000-000000000001'; // Neon Strikers

    // Finalize Semi-Final 1: 2 - 1 for Neon Strikers
    await dataService.finalizeMatch(semiFinal1Id, 2, 1, winningTeamId);

    // Verify final match received the winner in 'home' slot
    const matches = await dataService.getMatches('a0000000-0000-0000-0000-000000000001');
    const finalMatch = matches.find((m) => m.id === finalMatchId);

    expect(finalMatch).toBeDefined();
    expect(finalMatch?.home_team_id).toBe(winningTeamId);
  });
});
