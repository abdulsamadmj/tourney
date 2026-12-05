/**
 * A realistic WrappedStats for previews, skins and tests (`/dev/wrapped`): 8 clubs, a full
 * auction of a Kerala sevens night. Numbers are internally consistent (squads add up to the total
 * spent, the top signing is the dearest sale, and so on). Some photos and one badge are filled so
 * skins can be checked with and without images; the rest fall back to initials / monograms.
 */
import type { WrappedPlayer, WrappedStats, WrappedTeam } from './contract';

const portrait = (id: string) => `https://images.unsplash.com/photo-${id}?w=900&h=1100&fit=crop&crop=faces&auto=format&q=80`;

const team = (id: string, name: string, primary: string | null, secondary: string | null, logoUrl: string | null = null): WrappedTeam => ({
  id,
  name,
  logoUrl,
  primary,
  secondary,
});

const player = (id: string, name: string, position: string | null, photo: string | null): WrappedPlayer => ({
  id,
  name,
  position,
  photoUrl: photo ? portrait(photo) : null,
});

export const SAMPLE_TEAMS = {
  kochi: team('t-kochi', 'Kochi Tuskers', '#f59e0b', '#1e1b4b'),
  malabar: team('t-malabar', 'Malabar Strikers', '#16a34a', '#fefce8'),
  trivandrum: team('t-trivandrum', 'Trivandrum Titans', '#2563eb', '#f8fafc'),
  calicut: team(
    't-calicut',
    'Calicut Cobras',
    '#dc2626',
    '#111827',
    'https://images.unsplash.com/photo-1511886929837-354d827aae26?w=300&auto=format&fit=crop&q=80'
  ),
  thrissur: team('t-thrissur', 'Thrissur Thunder', '#7c3aed', '#fef3c7'),
  kannur: team('t-kannur', 'Kannur Kings', null, null),
  alleppey: team('t-alleppey', 'Alleppey Anchors', '#0891b2', '#ecfeff'),
  palakkad: team('t-palakkad', 'Palakkad Panthers', '#111827', '#facc15'),
} as const;

export const SAMPLE_PLAYERS = {
  arjun: player('p-arjun', 'Arjun Menon', 'FWD', '1506794778202-cad84cf45f1d'),
  fahad: player('p-fahad', 'Fahad Rahman', 'MID', '1500648767791-00dcc994a43e'),
  vishnu: player('p-vishnu', 'Vishnu Prasad', 'DEF', null),
  nikhil: player('p-nikhil', 'Nikhil Varghese', 'GK', '1530268729831-4b0b9e170218'),
  shameer: player('p-shameer', 'Muhammed Shameer', 'FWD', '1535713875002-d1d0cf377fde'),
  rahul: player('p-rahul', 'Rahul Krishnan', 'MID', null),
  anand: player('p-anand', 'Anand Pillai', 'DEF', '1492562080023-ab3db95bfbce'),
  sreejith: player('p-sreejith', 'Sreejith Nair', 'MID', '1463453091185-61582044d556'),
  jithin: player('p-jithin', 'Jithin Joseph', 'FWD', null),
  akhil: player('p-akhil', 'Akhil Das', 'DEF', '1531427186611-ecfd6d936c79'),
} as const;

const T = SAMPLE_TEAMS;
const P = SAMPLE_PLAYERS;

export const SAMPLE_WRAPPED: WrappedStats = {
  tournament: { id: 'sample-tournament', name: 'Malabar Sevens Cup', slug: 'malabar-sevens', logoUrl: null, date: '2026-12-05' },
  totals: { playersSold: 48, randomised: 6, unsold: 2, bids: 386, spent: 6920, durationMin: 94, averagePrice: 144.17 },
  topSigning: { player: P.arjun, team: T.calicut, price: 480, bids: 19 },
  mostCompetitive: { player: P.fahad, team: T.kochi, bids: 27, clubs: 6, startPrice: 50, price: 410 },
  biggestSpender: { team: T.kochi, spent: 990, signings: 6, purse: 1000, share: 0.143 },
  mostActive: { team: T.malabar, bids: 71, lotsBidOn: 33 },
  rivalry: { a: T.kochi, b: T.calicut, lots: 17, bidsBetween: 88 },
  bargain: { player: P.vishnu, team: T.kannur, price: 50 },
  biggestJump: { player: P.shameer, team: T.trivandrum, from: 120, to: 250 },
  longestLot: { player: P.fahad, team: T.kochi, seconds: 142 },
  quickestSale: { player: P.nikhil, team: T.alleppey, seconds: 16, price: 60 },
  squads: [
    { team: T.kochi, signings: 6, spent: 990, topBuy: { player: P.fahad, price: 410 } },
    { team: T.calicut, signings: 6, spent: 970, topBuy: { player: P.arjun, price: 480 } },
    { team: T.trivandrum, signings: 6, spent: 920, topBuy: { player: P.shameer, price: 250 } },
    { team: T.malabar, signings: 6, spent: 890, topBuy: { player: P.sreejith, price: 300 } },
    { team: T.thrissur, signings: 6, spent: 840, topBuy: { player: P.rahul, price: 260 } },
    { team: T.palakkad, signings: 6, spent: 810, topBuy: { player: P.jithin, price: 220 } },
    { team: T.alleppey, signings: 6, spent: 780, topBuy: { player: P.anand, price: 240 } },
    { team: T.kannur, signings: 6, spent: 720, topBuy: { player: P.akhil, price: 200 } },
  ],
};
