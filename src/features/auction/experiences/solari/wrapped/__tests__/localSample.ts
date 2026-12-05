/**
 * Local Wrapped sample for the Solari and Pit Wall skin tests (built against the contract before
 * the shared sample existed). `sparse()` is the same auction with every optional field empty.
 */
import type { WrappedPlayer, WrappedStats, WrappedTeam } from '../../../../wrapped/contract';

const team = (id: string, name: string, primary: string | null, secondary: string | null = null, logoUrl: string | null = null): WrappedTeam => ({
  id,
  name,
  logoUrl,
  primary,
  secondary,
});
const player = (id: string, name: string, position: string | null = 'MID', photoUrl: string | null = null): WrappedPlayer => ({ id, name, photoUrl, position });

export const T1 = team('t1', 'Malabar Strikers FC', '#ef4444', '#111111');
export const T2 = team('t2', 'Kochi Tuskers', '#0c0b09', '#ffc20a');
export const T3 = team('t3', 'Thrissur Royals United', '#06b6d4');
export const T4 = team('t4', 'Calicut', null, null);

export const LOCAL_SAMPLE: WrappedStats = {
  tournament: { id: 'tr1', name: 'Sevens Super League 2026', slug: 'ssl-2026', logoUrl: null, date: '2026-12-05' },
  totals: { playersSold: 48, randomised: 4, unsold: 3, bids: 412, spent: 186500, durationMin: 104, averagePrice: 3885 },
  topSigning: { player: player('p1', 'Muhammed Anas Valiyaparambil', 'FWD'), team: T1, price: 12500, bids: 31 },
  mostCompetitive: { player: player('p2', 'Rahul K', 'DEF'), team: T2, bids: 44, clubs: 5, startPrice: 500, price: 9000 },
  biggestSpender: { team: T1, spent: 52000, signings: 9, purse: 60000, share: 0.28 },
  mostActive: { team: T3, bids: 131, lotsBidOn: 37 },
  rivalry: { a: T1, b: T2, lots: 11, bidsBetween: 96 },
  bargain: { player: player('p3', 'Jo', 'GK'), team: T4, price: 100 },
  biggestJump: { player: player('p4', 'Sanju Samson Xavier', 'MID'), team: T3, from: 1500, to: 6000 },
  longestLot: { player: player('p5', 'Abdul Rasheed', 'FWD'), team: T2, seconds: 252 },
  quickestSale: { player: player('p6', 'Vineeth Mohan', 'DEF'), team: T4, seconds: 7, price: 800 },
  squads: [
    { team: T1, signings: 9, spent: 52000, topBuy: { player: player('p1', 'Muhammed Anas Valiyaparambil'), price: 12500 } },
    { team: T2, signings: 8, spent: 47250, topBuy: { player: player('p2', 'Rahul K'), price: 9000 } },
    { team: T3, signings: 8, spent: 41000, topBuy: null },
    { team: T4, signings: 7, spent: 22000, topBuy: null },
    { team: team('t5', 'Palakkad Panthers', '#8b5cf6'), signings: 8, spent: 15250, topBuy: null },
    { team: team('t6', 'Kannur Warriors', '#f97316', null), signings: 8, spent: 9000, topBuy: null },
  ],
};

/** Same auction with every nullable field null and nothing to list. */
export function sparse(): WrappedStats {
  return {
    tournament: { id: 'tr2', name: 'X', slug: 'x', logoUrl: null, date: null },
    totals: { playersSold: 0, randomised: 0, unsold: 0, bids: 0, spent: 0, durationMin: null, averagePrice: null },
    topSigning: null,
    mostCompetitive: null,
    biggestSpender: null,
    mostActive: null,
    rivalry: null,
    bargain: null,
    biggestJump: null,
    longestLot: null,
    quickestSale: null,
    squads: [],
  };
}

/** Variants that exercise the inner nullable fields (team null, price null, share null...). */
export function edgy(): WrappedStats {
  return {
    ...LOCAL_SAMPLE,
    tournament: { ...LOCAL_SAMPLE.tournament, logoUrl: 'https://example.invalid/logo.png', date: null },
    totals: { ...LOCAL_SAMPLE.totals, durationMin: null, averagePrice: null },
    mostCompetitive: { player: player('p2', 'Rahul', null), team: null, bids: 3, clubs: 1, startPrice: null, price: null },
    biggestSpender: { team: T4, spent: 1250000, signings: 1, purse: null, share: null },
    longestLot: { player: player('p5', 'Abdul Rasheed', null, 'https://example.invalid/p.jpg'), team: null, seconds: 42 },
    quickestSale: null,
    squads: Array.from({ length: 16 }, (_, i) => ({
      team: team(`x${i}`, `Team Number ${i + 1} With A Long Name`, i % 2 ? '#ffffff' : null),
      signings: 16 - i,
      spent: 1000000 - i * 50000,
      topBuy: null,
    })),
  };
}
