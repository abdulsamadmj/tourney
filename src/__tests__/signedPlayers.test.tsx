/**
 * Signed players on the captain console (src/features/auction/console/signings.ts and
 * SignedPlayers.tsx): the list derived from the live snapshot, for the captain's own squad and
 * every team; missing lines; randomiser picks free; new signings detected without flashing on load.
 * Positions only, never ratings or stats (owner rule).
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AuctionPlayer, Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import {
  allTeamSignings,
  freshIds,
  missingPositions,
  signedIds,
  signingLabel,
  signingsContext,
  teamSignings,
  toDialogEntries,
} from '@/features/auction/console/signings';
import { SignedPlayers } from '@/features/auction/console/SignedPlayers';
import type { LiveAuctionState } from '@/features/auction/live';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day' }) }));

const player = (id: string, name: string, position: PlayerPosition): Player => ({
  id,
  tournament_id: 't1',
  full_name: name,
  nickname: null,
  photo_url: null,
  position,
  player_number: null,
  rating: 97,
  stats: { goals: 41 } as unknown as Player['stats'],
  notes: null,
  registration_status: 'auction_pool',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
});

const member = (team: string, p: Player | null, assignment_type: TeamMember['assignment_type'], price = 0, playerId = p?.id ?? 'x'): TeamMember => ({
  id: `m-${playerId}`,
  tournament_id: 't1',
  team_id: team,
  player_id: playerId,
  assignment_type,
  acquisition_price: price,
  jersey_number: null,
  assigned_at: '2026-12-05T10:00:00.000Z',
  ...(p ? { player: p } : {}),
});

const team = (id: string, name: string, members: TeamMember[], spent: number | null): Team =>
  ({
    id,
    tournament_id: 't1',
    name,
    slug: id,
    logo_url: null,
    primary_color: '#d11',
    secondary_color: '#fff',
    captain_user_id: null,
    status: 'active',
    members,
    wallet: spent == null ? undefined : { id: `w-${id}`, tournament_id: 't1', team_id: id, allocated_tokens: 1000, spent_tokens: spent, updated_at: '' },
  }) as unknown as Team;

const ap = (playerId: string, teamId: string, over: Partial<AuctionPlayer> = {}): AuctionPlayer => ({
  id: `ap-${playerId}`,
  tournament_id: 't1',
  player_id: playerId,
  order_index: 0,
  status: 'sold',
  starting_bid: 50,
  final_price: 0,
  winning_team_id: teamId,
  auctioned_at: '2026-12-05T11:00:00.000Z',
  ...over,
});

const cap = player('cap', 'Zed Captain', 'MID');
const pre = player('pre', 'Ann Keeper', 'GK');
const bought = player('buy', 'Ben Striker', 'FWD');
const pick = player('rnd', 'Cal Random', 'MID');
const other = player('oth', 'Dee Other', 'DEF');

const lions = team('A', 'Red Lions', [
  member('A', cap, 'captain'),
  member('A', pre, 'pre_registered'),
  member('A', bought, 'auction_acquired', 180),
  member('A', pick, 'auction_acquired', 0),
], 180);
const sharks = team('B', 'Blue Sharks', [member('B', other, 'auction_acquired', 90)], 90);

const live = {
  randomised: [ap('rnd', 'A', { allocation: 'random' })],
  auctionPlayers: [ap('buy', 'A', { final_price: 180, auctioned_at: '2026-12-05T11:30:00.000Z' }), ap('rnd', 'A', { allocation: 'random' }), ap('oth', 'B', { final_price: 90 })],
};
const ctx = signingsContext(live, { maxSquad: 10, budget: 1000 });

describe('own squad', () => {
  const s = teamSignings(lions, ctx);

  it('lists every member in line-up order: captain, GK, then by line', () => {
    expect(s.rows.map(r => r.player.full_name)).toEqual(['Zed Captain', 'Ann Keeper', 'Cal Random', 'Ben Striker']);
  });

  it('says how each joined: captain, pre-registered, bought with the price, randomiser pick free', () => {
    const by = Object.fromEntries(s.rows.map(r => [r.player.id, [r.how, r.price, signingLabel(r)]]));
    expect(by.cap).toEqual(['captain', null, 'Captain']);
    expect(by.pre).toEqual(['pre_registered', null, 'Pre-reg']);
    expect(by.buy).toEqual(['auction', 180, '180 tkn']);
    expect(by.rnd).toEqual(['random', null, 'Free']);
  });

  it('counts against the max squad, sums the auction spend (picks free) and reads tokens left from the wallet', () => {
    expect(s.count).toBe(4);
    expect(s.maxSquad).toBe(10);
    expect(s.open).toBe(6);
    expect(s.spent).toBe(180);
    expect(s.left).toBe(820);
  });

  it('without a wallet row, tokens left = budget - spent', () => {
    expect(teamSignings({ ...lions, wallet: undefined } as Team, ctx).left).toBe(820);
  });

  it('a randomiser pick is free even when no live auction row says so (price 0 falls back to the row)', () => {
    const noRows = signingsContext({ randomised: [], auctionPlayers: [] }, { maxSquad: 10 });
    const r = teamSignings(lions, noRows).rows.find(x => x.player.id === 'rnd')!;
    expect([r.how, r.price, signingLabel(r)]).toEqual(['random', null, 'Free']);
    expect(teamSignings(lions, noRows).spent).toBe(180);
  });

  it('carries the sale time for the dialog and marks the pick as randomised', () => {
    const entries = toDialogEntries(s.rows);
    expect(entries.map(e => e.player.id)).toEqual(['cap', 'pre', 'rnd', 'buy']);
    expect(entries.find(e => e.player.id === 'buy')!.auctionedAt).toBe('2026-12-05T11:30:00.000Z');
    expect(entries.find(e => e.player.id === 'rnd')!.randomised).toBe(true);
    expect(entries.find(e => e.player.id === 'buy')!.randomised).toBe(false);
  });

  it('fills a member without a player from the lookup; counts it even when unknown', () => {
    const t = team('C', 'Gold', [member('C', null, 'auction_acquired', 60, 'late'), member('C', null, 'auction_acquired', 70, 'ghost')], 130);
    const withLookup = signingsContext(live, { maxSquad: 10 }, id => (id === 'late' ? player('late', 'Lou Late', 'DEF') : undefined));
    const s2 = teamSignings(t, withLookup);
    expect(s2.rows.map(r => r.player.full_name)).toEqual(['Lou Late']);
    expect(s2.count).toBe(2);
  });

  it('a full squad has no open slots, never negative', () => {
    expect(teamSignings(lions, { ...ctx, maxSquad: 3 }).open).toBe(0);
  });
});

describe('missing positions', () => {
  it('lists the empty lines in line-up order', () => {
    expect(teamSignings(lions, ctx).missing).toEqual(['DEF']);
    expect(missingPositions([])).toEqual(['GK', 'DEF', 'MID', 'FWD']);
    expect(missingPositions([{ position: 'FWD' }, { position: 'GK' }])).toEqual(['DEF', 'MID']);
  });
  it('an all-rounder fills no single line', () => {
    expect(missingPositions([{ position: 'ALL_ROUNDER' }])).toEqual(['GK', 'DEF', 'MID', 'FWD']);
  });
  it('none when every line has someone', () => {
    expect(missingPositions(['GK', 'DEF', 'MID', 'FWD'].map(position => ({ position: position as PlayerPosition })))).toEqual([]);
  });
});

describe('all teams', () => {
  it('every team with count and spend, mine first', () => {
    const all = allTeamSignings([sharks, lions], ctx, 'A');
    expect(all.map(s => [s.team.name, s.count, s.spent])).toEqual([
      ['Red Lions', 4, 180],
      ['Blue Sharks', 1, 90],
    ]);
  });
  it('keeps the snapshot order without a team of mine', () => {
    expect(allTeamSignings([sharks, lions], ctx).map(s => s.team.id)).toEqual(['B', 'A']);
  });
});

describe('new signings', () => {
  it('nothing is new on the first snapshot', () => {
    expect(freshIds(null, ['a', 'b'])).toEqual([]);
  });
  it('ids that joined since the last snapshot', () => {
    expect(freshIds(new Set(['a']), ['a', 'b', 'c'])).toEqual(['b', 'c']);
    expect(freshIds(new Set(['a', 'b']), ['a'])).toEqual([]);
  });
  it('every team member counts', () => {
    expect(signedIds([lions, sharks]).sort()).toEqual(['buy', 'cap', 'oth', 'pre', 'rnd']);
  });
});

describe('SignedPlayers', () => {
  const state = {
    ...live,
    teams: [sharks, lions],
    teamsById: { A: lions, B: sharks },
    settings: null,
  } as unknown as LiveAuctionState;
  const render = (tab: 'mine' | 'all', allOnly = false) =>
    renderToStaticMarkup(
      <SignedPlayers live={state} myTeam={lions} maxSquad={10} lookup={() => undefined} fresh={new Set(['buy'])} tab={tab} onTab={() => undefined} allOnly={allOnly} />,
    ).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('my squad: count, spent, left, missing lines, every player with how they joined; no ratings or stats', () => {
    const t = render('mine');
    expect(t).toContain('4/10');
    expect(t).toContain('180');
    expect(t).toContain('820');
    expect(t).toMatch(/Still need DEF/);
    for (const n of ['Zed Captain', 'Ann Keeper', 'Ben Striker', 'Cal Random']) expect(t).toContain(n);
    expect(t).toContain('180 tkn');
    expect(t).toContain('Free');
    expect(t).not.toContain('Dee Other');
    expect(t).not.toMatch(/\b97\b|rating|OVR|goals/i);
  });

  it('all teams: each team with count and spend', () => {
    const t = render('all');
    expect(t).toContain('Red Lions');
    expect(t).toContain('Blue Sharks');
    expect(t).toContain('1/10 · 90 tkn');
    expect(t).toContain('Dee Other');
    expect(t).not.toMatch(/\b97\b|rating|OVR/i);
  });

  it('final screen: all teams only (the squad is already listed there)', () => {
    const t = render('mine', true);
    expect(t).not.toContain('My squad');
    expect(t).toContain('All teams');
    expect(t).toContain('Blue Sharks');
  });

  it('flags the new signing for the highlight', () => {
    const html = renderToStaticMarkup(
      <SignedPlayers live={state} myTeam={lions} maxSquad={10} lookup={() => undefined} fresh={new Set(['buy'])} tab="mine" onTab={() => undefined} />,
    );
    expect(html.match(/data-fresh="true"/g)).toHaveLength(1);
  });
});
