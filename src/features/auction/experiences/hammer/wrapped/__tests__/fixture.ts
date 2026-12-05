/**
 * Local Wrapped fixtures for the hammer and kit-launch skin tests (independent of the core
 * sample, so these tests do not move when it changes): a full auction, and a sparse one with
 * every optional field null (no photos, no badges, no team colours, no date).
 */
import type { WrappedPlayer, WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';

const photo = (id: string) => `https://images.unsplash.com/photo-${id}?w=900&h=1100&fit=crop&crop=faces&auto=format&q=80`;

const team = (id: string, name: string, primary: string | null, secondary: string | null, logoUrl: string | null = null): WrappedTeam => ({
  id,
  name,
  logoUrl,
  primary,
  secondary,
});
const player = (id: string, name: string, photoUrl: string | null, position: string | null): WrappedPlayer => ({ id, name, photoUrl, position });

const neon = team('t1', 'Neon Strikers FC', '#10b981', '#0f172a');
const red = team('t2', 'Red Devils United', '#ef4444', '#111827');
const tide = team('t3', 'Cyan Tide', '#06b6d4', '#082f49');
const gold = team('t4', 'Golden Lions', '#f59e0b', '#1c1917');
const violet = team('t5', 'Violet Hawks', '#8b5cf6', '#f5f3ff');
const ember = team('t6', 'Ember City', '#f97316', '#1f2937');

const marcus = player('p1', 'Marcus Vance', photo('1506794778202-cad84cf45f1d'), 'FWD');
const leo = player('p2', 'Leonardo Albuquerque-Santos', photo('1500648767791-00dcc994a43e'), 'MID');
const sam = player('p3', 'Sam Okafor', null, 'DEF');
const ravi = player('p4', 'Ravi', photo('1507003211169-0a1dd7228f2d'), 'GK');

export const FULL: WrappedStats = {
  tournament: { id: 'tour1', name: 'Kochi Sunday League', slug: 'kochi-sunday', logoUrl: null, date: '2026-11-29' },
  totals: { playersSold: 48, randomised: 6, unsold: 4, bids: 412, spent: 18450, durationMin: 96, averagePrice: 384 },
  topSigning: { player: marcus, team: neon, price: 1250, bids: 31 },
  mostCompetitive: { player: leo, team: red, bids: 38, clubs: 5, startPrice: 100, price: 980 },
  biggestSpender: { team: red, spent: 4120, signings: 9, purse: 5000, share: 0.22 },
  mostActive: { team: tide, bids: 96, lotsBidOn: 31 },
  rivalry: { a: neon, b: red, lots: 12, bidsBetween: 74 },
  bargain: { player: sam, team: gold, price: 50 },
  biggestJump: { player: ravi, team: violet, from: 300, to: 800 },
  longestLot: { player: leo, team: red, seconds: 252 },
  quickestSale: { player: sam, team: gold, seconds: 4, price: 50 },
  squads: [
    { team: red, signings: 9, spent: 4120, topBuy: { player: leo, price: 980 } },
    { team: neon, signings: 8, spent: 3890, topBuy: { player: marcus, price: 1250 } },
    { team: tide, signings: 8, spent: 3010, topBuy: null },
    { team: violet, signings: 8, spent: 2760, topBuy: { player: ravi, price: 800 } },
    { team: ember, signings: 7, spent: 2470, topBuy: null },
    { team: gold, signings: 8, spent: 2200, topBuy: { player: sam, price: 50 } },
  ],
};

const bare = team('b1', 'Apex', null, null);
const bare2 = team('b2', 'Riverside Wanderers Athletic', null, null);
const nobody = player('n1', '', null, null);

/** Everything optional is null; names are empty or extreme. */
export const SPARSE: WrappedStats = {
  tournament: { id: 'tour2', name: 'X', slug: 'x', logoUrl: null, date: null },
  totals: { playersSold: 0, randomised: 0, unsold: 0, bids: 0, spent: 0, durationMin: null, averagePrice: null },
  topSigning: { player: nobody, team: bare, price: 0, bids: 0 },
  mostCompetitive: { player: nobody, team: null, bids: 1, clubs: 1, startPrice: null, price: null },
  biggestSpender: { team: bare2, spent: 0, signings: 0, purse: null, share: null },
  mostActive: { team: bare, bids: 1, lotsBidOn: 1 },
  rivalry: { a: bare, b: bare2, lots: 1, bidsBetween: 2 },
  bargain: { player: nobody, team: bare2, price: 0 },
  biggestJump: { player: nobody, team: bare, from: 0, to: 10 },
  longestLot: { player: nobody, team: null, seconds: 0 },
  quickestSale: null,
  squads: [],
};

/** Many clubs (the squads slide must cap its rows), one with a badge image. */
export const MANY: WrappedStats = {
  ...FULL,
  squads: Array.from({ length: 14 }, (_, i) => ({
    team: team(`m${i}`, `Club Number ${i + 1}`, i % 2 ? '#2563eb' : null, null, i === 0 ? 'https://example.com/badge.png' : null),
    signings: 14 - i,
    spent: 9000 - i * 500,
    topBuy: null,
  })),
};
