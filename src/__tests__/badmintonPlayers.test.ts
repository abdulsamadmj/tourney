/**
 * The admin Players page in a badminton tournament: the sport's features (no squads, no auction),
 * players.csv without positions, and a player's events (their entries) for the Events column.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { featuresOf } from '../lib/sport/sport';
import { PLAYER_COLUMNS, checkPlayers, playerColumnsFor } from '../lib/import/rules';
import { parseCsvRecords } from '../lib/import/csv';
import { badmintonSettings } from '../lib/sport/badminton';
import { playerEventLabel, playerEventsOf } from '../features/badminton/shared';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import type { Player, Team } from '../types/database.types';

const BADMINTON = featuresOf({ sport: 'badminton' });
const rec = (line: number, values: Record<string, string>) => ({ line, values });

describe('sport features', () => {
  it('football has squads (position, jersey, rating); badminton has none', () => {
    expect(featuresOf({ sport: 'football' }).squads).toBe(true);
    expect(featuresOf(null).squads).toBe(true);
    expect(BADMINTON).toMatchObject({ squads: false, auction: false, captains: false, categories: true });
  });
});

describe('players.csv without squads or an auction', () => {
  it('needs only full_name: no position means ALL_ROUNDER, everyone pre-registered', () => {
    expect(playerColumnsFor()).toBe(PLAYER_COLUMNS);
    expect(playerColumnsFor({ squads: false }).required).toEqual(['full_name']);
    const r = checkPlayers(['full_name', 'phone'], [rec(2, { full_name: 'Arun', phone: '98765 43210' }), rec(3, { full_name: 'Meera', phone: '' })], {
      teams: [],
      existingNames: [],
      features: BADMINTON,
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.rows.map(x => [x.full_name, x.position, x.registration_status, x.phone])).toEqual([
      ['Arun', 'ALL_ROUNDER', 'pre_registered', '+919876543210'],
      ['Meera', 'ALL_ROUNDER', 'pre_registered', null],
    ]);
  });

  it('refuses the auction pool and starting bids; a position given must still be a position', () => {
    const r = checkPlayers(
      ['full_name', 'position', 'registration_status', 'starting_bid'],
      [
        rec(2, { full_name: 'A', position: '', registration_status: 'auction_pool', starting_bid: '' }),
        rec(3, { full_name: 'B', position: '', registration_status: '', starting_bid: '100' }),
        rec(4, { full_name: 'C', position: 'striker', registration_status: '', starting_bid: '' }),
        rec(5, { full_name: 'D', position: 'mid', registration_status: 'pre_registered', starting_bid: '' }),
      ],
      { teams: [], existingNames: [], features: BADMINTON },
    );
    expect(r.rows).toEqual([]);
    expect(r.errors.map(e => [e.line, e.field])).toEqual([
      [2, 'registration_status'],
      [3, 'starting_bid'],
      [4, 'position'],
    ]);
  });

  it('football is unchanged: position required, auction pool by default', () => {
    const missing = checkPlayers(['full_name'], [rec(2, { full_name: 'A' })], { teams: [], existingNames: [] });
    expect(missing.errors).toEqual([expect.objectContaining({ line: 1, field: 'position' })]);
    const football = checkPlayers(['full_name', 'position'], [rec(2, { full_name: 'A', position: '' })], { teams: [], existingNames: [], features: featuresOf({ sport: 'football' }) });
    expect(football.errors).toEqual([expect.objectContaining({ line: 2, field: 'position' })]);
    const ok = checkPlayers(['full_name', 'position'], [rec(2, { full_name: 'A', position: 'GK' })], { teams: [], existingNames: [] });
    expect(ok.rows[0]).toMatchObject({ position: 'GK', registration_status: 'auction_pool' });
  });

  it('the badminton sample imports cleanly', async () => {
    const { readFileSync } = await import('node:fs');
    const p = parseCsvRecords(readFileSync(new URL('../../public/samples/badminton-players.csv', import.meta.url), 'utf8'));
    const r = checkPlayers(p.headers, p.records, { teams: [], existingNames: [], features: BADMINTON });
    expect(p.errors).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every(x => x.registration_status === 'pre_registered' && x.position === 'ALL_ROUNDER')).toBe(true);
  });
});

describe("a player's events", () => {
  const settings = badmintonSettings({
    badminton: {
      categories: [
        { id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false },
        { id: 'XD', name: 'Mixed Doubles', kind: 'XD', doubles: true },
      ],
    },
  });
  const player = (id: string, full_name: string) => ({ id, full_name }) as Player;
  const entry = (id: string, category: string | null, ...players: Player[]) =>
    ({ id, name: players.map(p => p.full_name).join(' / '), category, members: players.map(p => ({ player_id: p.id, player: p })) }) as unknown as Team;
  const arun = player('p1', 'Arun');
  const meera = player('p2', 'Meera');
  const rahul = player('p3', 'Rahul');
  const teams = [entry('t-xd', 'XD', arun, meera), entry('t-ms', 'MS', arun), entry('t-old', 'GONE', rahul)];

  it('lists every entry in category order, with the doubles partner', () => {
    const events = playerEventsOf('p1', teams, settings);
    expect(events.map(e => e.team.id)).toEqual(['t-ms', 't-xd']);
    expect(events.map(playerEventLabel)).toEqual(["Men's Singles", 'Mixed Doubles · with Meera']);
    expect(playerEventsOf('p2', teams, settings).map(playerEventLabel)).toEqual(['Mixed Doubles · with Arun']);
  });

  it('a removed category still shows the entry; a player in no entry has no events', () => {
    expect(playerEventsOf('p3', teams, settings).map(playerEventLabel)).toEqual(['No category']);
    expect(playerEventsOf('p9', teams, settings)).toEqual([]);
  });
});

describe('demo store: badminton players', () => {
  const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };
  beforeEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData();
  });
  afterEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(null);
  });

  it('imports players.csv without positions, pre-registered and out of the auction', async () => {
    const T = (await dataService.createTournament({ name: 'Shuttle Demo', slug: 'shuttle-demo', sport: 'badminton' })).tournament.id;
    const res = await dataService.importPlayers(T, ['full_name', 'nickname'], [rec(2, { full_name: 'Arun', nickname: '' }), rec(3, { full_name: 'Meera', nickname: 'Meeru' })]);
    expect(res.created).toBe(2);
    expect(res.pre_registered).toBe(2);
    expect(res.auction_pool).toBe(0);
    const players = (await dataService.getPlayers(T)).filter(p => ['Arun', 'Meera'].includes(p.full_name));
    expect(players.map(p => [p.full_name, p.position, p.registration_status])).toEqual(
      expect.arrayContaining([
        ['Arun', 'ALL_ROUNDER', 'pre_registered'],
        ['Meera', 'ALL_ROUNDER', 'pre_registered'],
      ]),
    );
    expect((await dataService.getAuctionPlayers(T)).some(a => players.some(p => p.id === a.player_id))).toBe(false);
  });
});
