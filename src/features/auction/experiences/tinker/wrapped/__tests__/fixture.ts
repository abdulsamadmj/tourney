/**
 * Fixtures for the tinker and home-colours Wrapped skin tests, derived from the core sample:
 * SPARSE has every nullable field null (no photos, badges, colours, duration, rivalry, ...),
 * QUICK has only the quickest sale on the longestLot slide, MANY has 14 clubs, long names and
 * big numbers.
 */
import type { WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';

const bare = (t: WrappedTeam): WrappedTeam => ({ ...t, logoUrl: null, primary: null, secondary: null });

export const SPARSE: WrappedStats = {
  tournament: { ...SAMPLE_WRAPPED.tournament, logoUrl: null, date: null },
  totals: { playersSold: 1, randomised: 0, unsold: 0, bids: 1, spent: 50, durationMin: null, averagePrice: null },
  topSigning: {
    player: { id: 'p', name: 'Ravi', photoUrl: null, position: null },
    team: bare(SAMPLE_WRAPPED.squads[0].team),
    price: 50,
    bids: 1,
  },
  mostCompetitive: { player: { id: 'p2', name: 'Sam Okafor', photoUrl: null, position: null }, team: null, bids: 1, clubs: 1, startPrice: null, price: null },
  biggestSpender: { team: bare(SAMPLE_WRAPPED.squads[0].team), spent: 50, signings: 1, purse: null, share: null },
  mostActive: null,
  rivalry: null,
  bargain: null,
  biggestJump: null,
  longestLot: { player: { id: 'p3', name: 'Lone Wolf', photoUrl: null, position: null }, team: null, seconds: 7 },
  quickestSale: null,
  squads: [],
};

export const QUICK: WrappedStats = { ...SAMPLE_WRAPPED, longestLot: null };

const names = [
  'Kozhikode Royal Challengers United',
  'Thiruvananthapuram Titans',
  'Ernakulam Express',
  'Wayanad Warriors',
  'Idukki Highlanders',
  'Pathanamthitta Panthers',
  'Kollam Kings',
  'Kottayam Comets',
  'Malappuram Mavericks',
  'Kasaragod Knights',
  'Alappuzha Arrows',
  'Thrissur Tigers',
  'Palakkad Pumas',
  'Kannur Kites',
];
const many = names.map((name, i) => ({
  team: { id: `m${i}`, name, logoUrl: null, primary: i % 3 === 0 ? null : '#1d4ed8', secondary: i % 2 ? '#ffffff' : null },
  signings: 14 - i,
  spent: 250000 - i * 9000,
  topBuy: null,
}));

export const MANY: WrappedStats = {
  ...SAMPLE_WRAPPED,
  totals: { ...SAMPLE_WRAPPED.totals, bids: 12840, spent: 3150000, durationMin: 412 },
  topSigning: {
    ...SAMPLE_WRAPPED.topSigning!,
    player: { id: 'pl', name: 'Alexander Oxlade-Chamberlain Junior', photoUrl: null, position: 'ALL_ROUNDER' },
    team: many[0].team,
    price: 1250000,
  },
  biggestJump: { ...SAMPLE_WRAPPED.biggestJump!, from: 10000, to: 250000 },
  longestLot: { ...SAMPLE_WRAPPED.longestLot!, seconds: 3725 },
  rivalry: { a: many[0].team, b: many[1].team, lots: 1, bidsBetween: 2 },
  squads: many,
};
