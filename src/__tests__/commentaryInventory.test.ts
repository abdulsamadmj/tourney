import { describe, it, expect } from 'vitest';
import type { PlayerPosition } from '@/types/database.types';
import {
  ML_PHRASEBOOK,
  bareTeamName,
  buildInventory,
  buildRoster,
  expansionsOf,
  inventoryStats,
  priceLadder,
  type CommentaryRoster,
} from '@/lib/commentary';

/** A tournament the size of the real one: 9 teams, 66 players, prices up to 1000 in steps of 10. */
function realSizeRoster(): CommentaryRoster {
  const teams = Array.from({ length: 9 }, (_, i) => ({ id: `t${i + 1}`, name: `Team Captain${i + 1}` }));
  const orgs = ['Model Engineering College', 'CUSAT', 'Rajagiri College', 'TKM College', 'Infopark FC', "St. Albert's College", "Maharaja's College", 'UST Global'];
  const positions: PlayerPosition[] = ['GK', 'DEF', 'DEF', 'MID', 'MID', 'FWD', 'FWD', 'ALL_ROUNDER'];
  const players = Array.from({ length: 66 }, (_, i) => ({
    id: `p${i + 1}`,
    full_name: `Player ${i + 1}`,
    position: positions[i % positions.length],
    notes: i % 4 === 3 ? null : `${orgs[i % orgs.length]} · Also Defence`,
  }));
  return buildRoster({
    teams,
    players,
    settings: { bid_increment: 10, min_starting_bid: 50, token_budget_per_team: 1000 },
    auctionPlayers: players.map(() => ({ starting_bid: 50 })),
    maxPrice: 1000,
  });
}

describe('inventory', () => {
  it('the price ladder: each opening price plus whole increments, only prices with a word', () => {
    expect(priceLadder({ startingBids: [50], increment: 10, maxPrice: 100 })).toEqual([50, 60, 70, 80, 90, 100]);
    expect(priceLadder({ startingBids: [25, 50], increment: 10, maxPrice: 60 })).toEqual([25, 35, 45, 50, 55, 60]);
    expect(priceLadder({ startingBids: [50], increment: 7, maxPrice: 70 })).toEqual([50]); // 57 and 64 have no word
  });

  it('drops the "Team" prefix for the {team} slot (templates say "ടീം {team}")', () => {
    expect(bareTeamName('Team Kiran')).toBe('Kiran');
    expect(bareTeamName('ടീം കിരൺ')).toBe('കിരൺ');
    expect(bareTeamName('Blue Thunder')).toBe('Blue Thunder');
  });

  it('expands each template over the right entities: prices, teams, players with an organisation', () => {
    const roster = realSizeRoster();
    const byId = (id: string) => ML_PHRASEBOOK.templates.find(t => t.id === id)!;
    expect(expansionsOf(byId('part.price.rising'), roster)).toHaveLength(96);
    expect(expansionsOf(byId('part.team.rising'), roster)).toHaveLength(9);
    expect(expansionsOf(byId('part.player.rising'), roster)).toHaveLength(66);
    expect(expansionsOf(byId('nominate.origin.1'), roster).length).toBe(roster.players.filter(p => p.org).length);
    expect(expansionsOf(byId('bid.raise.calm.1'), roster)).toEqual([{}]);
  });

  it('is deduplicated by (ref, text) and records every template behind a clip', () => {
    const items = buildInventory(ML_PHRASEBOOK, realSizeRoster());
    const keys = items.map(i => `${i.ref}|${i.text}`);
    expect(new Set(keys).size).toBe(keys.length);
    // "ഒന്നാം വിളി..." is both a calm and a hush first call: one clip, two sources.
    const once = items.find(i => i.ref === 'calm' && i.text === 'ഒന്നാം വിളി...')!;
    expect(once.sources.length).toBeGreaterThanOrEqual(2);
    // Organisation lines are per organisation, not per player.
    const roster = realSizeRoster();
    const orgs = new Set(roster.players.map(p => p.org).filter(Boolean));
    expect(orgs.size).toBeGreaterThan(3);
    expect(items.filter(i => i.sources.includes('nominate.origin.1'))).toHaveLength(orgs.size);
  });

  it('size for a 9-team / 66-player tournament with prices up to 1000', async () => {
    const items = buildInventory(ML_PHRASEBOOK, realSizeRoster());
    const stats = inventoryStats(ML_PHRASEBOOK, items);
    // Draft 2 (Shaiju vocabulary, 6-12 variants per core pool): about 1,490 clips, of which 288 price
    // calls, 90 per-team and 440 per-player / organisation lines; about 30k characters to render.
    expect(stats.total).toBeGreaterThan(1200);
    expect(stats.total).toBeLessThan(1800);
    await expect(JSON.stringify({ templates: ML_PHRASEBOOK.templates.length, ...stats }, null, 2) + '\n').toMatchFileSnapshot('./__snapshots__/commentaryInventory.stats.json');
  });
});
