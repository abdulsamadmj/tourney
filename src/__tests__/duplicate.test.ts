import { describe, expect, it } from 'vitest';
import { copyName, duplicateData, duplicateStatus, type DuplicateSource } from '@/lib/tournament/duplicate';

const OLD = 'old-t';

function source(): DuplicateSource {
  return {
    teams: [
      // Derived captain fields of an API answer (0021): never copied.
      { id: 'tA', tournament_id: OLD, name: 'A', captain_user_id: 'capA', captain_player_id: 'p1' },
      { id: 'tB', tournament_id: OLD, name: 'B', captain_user_id: null, captain_player_id: 'p3' },
    ],
    wallets: [{ id: 'wA', tournament_id: OLD, team_id: 'tA', allocated_tokens: 1000, spent_tokens: 300 }],
    players: [
      // p1 captains A (pre-registered, stays on the squad); p3 captains B but was placed by the
      // randomiser (leaves the squad on a reset). Accounts are never copied.
      { id: 'p1', tournament_id: OLD, registration_status: 'pre_registered', is_captain: 1, user_id: 'capA' },
      { id: 'p2', tournament_id: OLD, registration_status: 'auction_pool' },
      { id: 'p3', tournament_id: OLD, registration_status: 'auction_pool', is_captain: 1, user_id: 'capB' },
      { id: 'p4', tournament_id: OLD, registration_status: 'auction_pool' },
      { id: 'p5', tournament_id: OLD, registration_status: 'auction_pool' },
    ],
    members: [
      { id: 'm1', tournament_id: OLD, team_id: 'tA', player_id: 'p1', assignment_type: 'pre_registered', acquisition_price: 0 },
      { id: 'm2', tournament_id: OLD, team_id: 'tA', player_id: 'p2', assignment_type: 'auction_acquired', acquisition_price: 300 },
      { id: 'm3', tournament_id: OLD, team_id: 'tB', player_id: 'p3', assignment_type: 'auction_acquired', acquisition_price: 0 },
    ],
    catalogue: [
      { id: 'a2', tournament_id: OLD, player_id: 'p2', order_index: 1, status: 'sold', starting_bid: 50, final_price: 300, winning_team_id: 'tA', auctioned_at: 'x', allocation: null },
      { id: 'a4', tournament_id: OLD, player_id: 'p4', order_index: 2, status: 'in_ring', starting_bid: 50, final_price: null, winning_team_id: null, auctioned_at: null, allocation: null },
      { id: 'a5', tournament_id: OLD, player_id: 'p5', order_index: 3, status: 'unsold', starting_bid: 70, final_price: null, winning_team_id: null, auctioned_at: 'y', allocation: null },
    ],
    groups: [{ id: 'g1', tournament_id: OLD, name: 'Group A' }],
    groupTeams: [{ id: 'gt1', group_id: 'g1', team_id: 'tA' }],
    matches: [
      { id: 'mx1', tournament_id: OLD, group_id: null, home_team_id: 'tA', away_team_id: 'tB', status: 'completed', home_score: 2, away_score: 1, winner_team_id: 'tA', next_match_id: 'mx2', next_match_slot: 'home', current_minute: 20 },
      { id: 'mx2', tournament_id: OLD, group_id: 'g1', home_team_id: 'tA', away_team_id: 'tB', status: 'scheduled', home_score: 0, away_score: 0, winner_team_id: null, next_match_id: null, next_match_slot: null },
    ],
    events: [{ id: 'e1', match_id: 'mx1', team_id: 'tA', player_id: 'p1', assist_player_id: 'p2', event_type: 'goal' }],
  };
}

let n = 0;
const opts = (resetPool: boolean) => ({
  tournamentId: 'new-t',
  resetPool,
  budget: 1000,
  minStartingBid: 50,
  now: '2026-12-05T00:00:00.000Z',
  newId: () => `n${++n}`,
});

const OLD_IDS = ['old-t', 'tA', 'tB', 'p1', 'p2', 'p3', 'p4', 'p5', 'g1', 'mx1', 'mx2', 'capA', 'capB', 'm1', 'm2', 'm3', 'a2', 'a4', 'a5', 'wA', 'gt1', 'e1'];

function expectNoOldIds(out: unknown) {
  const text = JSON.stringify(out);
  for (const id of OLD_IDS) expect(text).not.toContain(`"${id}"`);
}

describe('duplicateData', () => {
  it('exact copy: same shape, every id new, every reference remapped', () => {
    const out = duplicateData(source(), opts(false));
    expectNoOldIds(out);
    expect(out.teams).toHaveLength(2);
    expect(out.players).toHaveLength(5);
    expect(out.members).toHaveLength(3);
    expect(out.catalogue).toHaveLength(3);
    expect(out.events).toHaveLength(1);
    const teamA = out.teams.find(t => t.name === 'A')!;
    expect('captain_user_id' in teamA || 'captain_player_id' in teamA).toBe(false);
    // Captains stay captain of their copied squad, unflagged and account-less in the rows (the
    // caller flags them after the squads are in).
    expect(out.captains).toEqual([out.players[0].id, out.players[2].id]);
    for (const p of out.players) expect(p).toMatchObject(p.is_captain === undefined ? {} : { is_captain: 0 });
    expect(out.players.filter(p => 'user_id' in p).every(p => p.user_id === null)).toBe(true);
    expect(out.wallets.find(w => w.team_id === teamA.id)).toMatchObject({ allocated_tokens: 1000, spent_tokens: 300 });
    // Team B had no wallet: it gets the configured budget.
    expect(out.wallets).toHaveLength(2);
    expect(out.ledger.filter(l => l.team_id === teamA.id).map(l => [l.transaction_type, l.amount])).toEqual([
      ['initial_allocation', 1000],
      ['auction_spend', 300],
    ]);
    const sold = out.catalogue.find(a => a.status === 'sold')!;
    expect(sold).toMatchObject({ final_price: 300, winning_team_id: teamA.id });
    // The ring is empty in the copy.
    expect(out.catalogue.map(a => a.status)).toEqual(['sold', 'upcoming', 'unsold']);
    const [m1, m2] = out.matches;
    expect(m1).toMatchObject({ status: 'completed', home_score: 2, winner_team_id: teamA.id, next_match_id: m2.id });
    expect(m2.group_id).toBe(out.groups[0].id);
    expect(out.groupTeams[0]).toMatchObject({ group_id: out.groups[0].id, team_id: teamA.id });
  });

  it('reset pool: base squads stay, bought / randomiser players go back to the pool, purses and results reset', () => {
    const out = duplicateData(source(), opts(true));
    expectNoOldIds(out);
    // B's captain was placed by the randomiser: back in the pool, so no longer a captain.
    expect(out.captains).toEqual([out.players[0].id]);
    expect(out.members).toHaveLength(1);
    expect(out.members[0].assignment_type).toBe('pre_registered');
    const status = (i: number) => out.players[i].registration_status;
    expect([status(0), status(1), status(2)]).toEqual(['pre_registered', 'auction_pool', 'auction_pool']);
    // p2 (bought), p4 (in the ring), p5 (unsold) keep their rows reset; p3 (randomiser, no row) is appended.
    expect(out.catalogue).toHaveLength(4);
    for (const a of out.catalogue) expect(a).toMatchObject({ status: 'upcoming', final_price: null, winning_team_id: null, auctioned_at: null, allocation: null });
    expect(out.catalogue.at(-1)).toMatchObject({ player_id: out.players[2].id, order_index: 4, starting_bid: 50 });
    expect(out.catalogue.find(a => a.player_id === out.players[4].id)?.starting_bid).toBe(70);
    for (const w of out.wallets) expect(w).toMatchObject({ allocated_tokens: 1000, spent_tokens: 0 });
    expect(out.ledger.every(l => l.transaction_type === 'initial_allocation')).toBe(true);
    const [m1, m2] = out.matches;
    expect(m1).toMatchObject({ status: 'scheduled', home_score: 0, away_score: 0, winner_team_id: null, current_minute: 0 });
    // mx1's winner had filled mx2's home slot.
    expect(m2.home_team_id).toBeNull();
    expect(m2.away_team_id).toBe(out.teams[1].id);
    expect(out.events).toEqual([]);
  });

  it('status and name helpers', () => {
    expect(duplicateStatus('completed', true)).toBe('registration');
    expect(duplicateStatus('draft', true)).toBe('draft');
    expect(duplicateStatus('completed', false)).toBe('completed');
    expect(copyName('Cup')).toBe('Cup (copy)');
    expect(copyName('x'.repeat(130))).toHaveLength(120);
  });
});
