/**
 * Demo seed for the offline demo store (and the D1 demo seed, via
 * scripts/migrate-supabase-to-cloudflare.ts --source demo).
 *
 * Pure data: type-only imports, so Node can load this file directly
 * (node --experimental-strip-types) without the Vite alias resolver.
 */
import type {
  Tournament,
  TournamentSettings,
  Team,
  Player,
  TeamMember,
  Auction,
  AuctionPlayer,
  Match,
  MatchEvent,
  TeamWallet,
  TournamentGroup,
} from '../../types/database.types';

export const DEFAULT_TOURNAMENT_ID = 'a0000000-0000-0000-0000-000000000001';

/** The owner's match day: Sun 13 Dec 2026, 18:00-22:00 (venue time). */
export const OWNER_MATCH_DAY = { date: '2026-12-13', start: '18:00', end: '22:00' } as const;

/** Large, face-cropped Unsplash portrait (hero-ready). All ids verified to return 200. */
export const portrait = (photoId: string) =>
  `https://images.unsplash.com/photo-${photoId}?w=900&h=1100&fit=crop&crop=faces&auto=format&q=80`;

export const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

export const INITIAL_TOURNAMENT: Tournament = {
  id: DEFAULT_TOURNAMENT_ID,
  name: 'Super 7s Champions Cup 2026',
  slug: 'super-7s-champions-cup-2026',
  description: 'The premier 1-day single-turf football tournament and live player auction.',
  logo_url: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=150&auto=format&fit=crop&q=80',
  banner_url: 'https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=1200&auto=format&fit=crop&q=80',
  venue_name: 'Metropolis Arena Turf 1',
  venue_address: '45 Olympic Way, Sports District',
  // The owner's evening: "ours is Dec 13th 6 PM to 10 PM and that's it".
  tournament_date: OWNER_MATCH_DAY.date,
  start_time: `${OWNER_MATCH_DAY.start}:00`,
  end_time: `${OWNER_MATCH_DAY.end}:00`,
  status: 'auction',
  is_public: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

export const INITIAL_SETTINGS: TournamentSettings = {
  id: 's0000000-0000-0000-0000-000000000001',
  tournament_id: DEFAULT_TOURNAMENT_ID,
  max_teams: 8,
  initial_registered_players_per_team: 4,
  min_squad_size: 7,
  max_squad_size: 10,
  players_on_field: 7,
  allow_edit_teams_after_auction: false,
  token_budget_per_team: 1000,
  min_starting_bid: 50,
  bid_increment: 10,
  min_player_acquisition_price: 50,
  max_players_per_team_auction: 6,
  can_pass: true,
  nomination_by: 'admin',
  match_duration_minutes: 10,
  half_duration_minutes: 5,
  break_duration_minutes: 3,
  default_time_between_matches_minutes: 10,
  extra_time_enabled: false,
  penalties_enabled: true,
  format: 'group_knockout',
  num_groups: 2,
  teams_advancing_per_group: 2,
  points_win: 3,
  points_draw: 1,
  points_loss: 0,
  tie_breaker_rules: ['points', 'goal_difference', 'goals_scored', 'head_to_head'],
  // The owner's schedule: one match day, 10-minute matches (2 x 5), one pitch, breaks fitted to
  // the time (src/lib/tournament/format/schedule.ts). No UTC offset: the demo runs at the venue
  // (the demo store reads the times in this browser's zone).
  extra_settings: {
    format: { schedule: { days: [OWNER_MATCH_DAY], matchMinutes: 10, pitches: 1, breakMode: 'fit', knockoutGapMinutes: 15 } },
  },
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

/**
 * Club badges: sample SVGs under public/samples/badges (square shield, wide wordmark, tall white
 * badge on transparent, opaque square). Two clubs have none, so the monogram fallback shows too.
 */
/**
 * The demo captain's sign-in account (AuthContext `?as=captain`). A captain is only a player
 * (migration 0021): the seeded player Aiden Walker signs in with it and is flagged is_captain on
 * Neon Strikers FC. Teams hold no captain field of their own.
 */
export const DEMO_CAPTAIN_ACCOUNT_ID = '00000000-0000-0000-0000-000000000001';
export const DEMO_CAPTAIN_PLAYER_ID = 'e0000000-0000-0000-0001-000000000001';

export const INITIAL_TEAMS: Team[] = [
  {
    id: 'b0000000-0000-0000-0000-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Neon Strikers FC',
    slug: 'neon-strikers-fc',
    logo_url: '/samples/badges/neon-strikers.svg',
    primary_color: '#10b981',
    secondary_color: '#064e3b',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Red Titans SC',
    slug: 'red-titans-sc',
    logo_url: '/samples/badges/red-titans.svg',
    primary_color: '#ef4444',
    secondary_color: '#7f1d1d',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000003',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Blue Thunder',
    slug: 'blue-thunder',
    logo_url: '/samples/badges/blue-thunder.svg',
    primary_color: '#06b6d4',
    secondary_color: '#164e63',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000004',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Golden Hawks',
    slug: 'golden-hawks',
    logo_url: '/samples/badges/golden-hawks.svg',
    primary_color: '#f59e0b',
    secondary_color: '#78350f',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000005',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Shadow Wolves',
    slug: 'shadow-wolves',
    logo_url: null,
    primary_color: '#8b5cf6',
    secondary_color: '#4c1d95',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000006',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Apex Predators',
    slug: 'apex-predators',
    logo_url: null,
    primary_color: '#f97316',
    secondary_color: '#7c2d12',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  // Teams 7 and 8: the owner's 2 groups of 4 (docs/design/TOURNAMENT_FORMAT.md) need 8 teams.
  {
    id: 'b0000000-0000-0000-0000-000000000007',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Iron Lions',
    slug: 'iron-lions',
    logo_url: null,
    primary_color: '#64748b',
    secondary_color: '#1e293b',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000008',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Coastal Kings',
    slug: 'coastal-kings',
    logo_url: null,
    primary_color: '#0ea5e9',
    secondary_color: '#0c4a6e',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

export const INITIAL_WALLETS: Record<string, TeamWallet> = INITIAL_TEAMS.reduce((acc, t) => {
  acc[t.id] = {
    id: `w-${t.id}`,
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: t.id,
    allocated_tokens: 1000,
    spent_tokens: 0,
    updated_at: new Date().toISOString(),
  };
  return acc;
}, {} as Record<string, TeamWallet>);

/** Compact builder for auction-pool demo players (ids d0000000-…-0000000000NN). */
export function poolPlayer(
  n: number,
  full_name: string,
  nickname: string,
  photoId: string,
  position: Player['position'],
  player_number: number,
  rating: number,
  stats: Player['stats'],
  notes: string
): Player {
  return {
    id: `d0000000-0000-0000-0000-${String(n).padStart(12, '0')}`,
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name,
    nickname,
    photo_url: portrait(photoId),
    position,
    player_number,
    rating,
    stats,
    notes,
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export const INITIAL_PLAYERS: Player[] = [
  // Star Auction Pool Players
  {
    id: 'd0000000-0000-0000-0000-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Marcus Vance',
    nickname: 'The Bullet',
    photo_url: portrait('1506794778202-cad84cf45f1d'),
    position: 'FWD',
    player_number: 9,
    rating: 88,
    stats: { pace: 92, shooting: 87, passing: 75, defense: 45, physical: 82 },
    notes: 'Lethal finisher with unmatched acceleration in 7s.',
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'd0000000-0000-0000-0000-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Lucas Silva',
    nickname: 'El Mago',
    photo_url: portrait('1500648767791-00dcc994a43e'),
    position: 'MID',
    player_number: 10,
    rating: 89,
    stats: { pace: 80, shooting: 82, passing: 93, defense: 65, physical: 74 },
    notes: 'Incredible midfield vision and playmaking control.',
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'd0000000-0000-0000-0000-000000000003',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Tariq Al-Mansoor',
    nickname: 'The Wall',
    photo_url: portrait('1530268729831-4b0b9e170218'),
    position: 'DEF',
    player_number: 4,
    rating: 86,
    stats: { pace: 76, shooting: 55, passing: 79, defense: 91, physical: 88 },
    notes: 'Dominant aerial presence and 1v1 tackling machine.',
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'd0000000-0000-0000-0000-000000000004',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Dmitri Petrov',
    nickname: 'Spider',
    photo_url: portrait('1535713875002-d1d0cf377fde'),
    position: 'GK',
    player_number: 1,
    rating: 87,
    stats: { pace: 68, shooting: 30, passing: 72, defense: 90, physical: 84 },
    notes: 'Elite reflexes and shot stopping inside the small box.',
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'd0000000-0000-0000-0000-000000000005',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Mateo Rossi',
    nickname: 'Dynamo',
    photo_url: portrait('1492562080023-ab3db95bfbce'),
    position: 'ALL_ROUNDER',
    player_number: 8,
    rating: 85,
    stats: { pace: 84, shooting: 80, passing: 84, defense: 81, physical: 83 },
    notes: 'Box-to-box stamina engine who covers the full turf.',
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'd0000000-0000-0000-0000-000000000006',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Kofi Mensah',
    nickname: 'Flash',
    photo_url: portrait('1463453091185-61582044d556'),
    position: 'FWD',
    player_number: 7,
    rating: 84,
    stats: { pace: 94, shooting: 81, passing: 72, defense: 40, physical: 76 },
    notes: 'Blistering pace down the wing.',
    registration_status: 'auction_pool',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  poolPlayer(7, 'Hiro Tanaka', 'Metronome', '1542909168-82c3e7fdca5c', 'MID', 6, 84,
    { pace: 78, shooting: 72, passing: 90, defense: 70, physical: 66 },
    'Never gives the ball away. Dictates tempo with one-touch passing.'),
  poolPlayer(8, 'Diego Ramírez', 'El Toro', '1564564321837-a57b7070ac4f', 'FWD', 20, 83,
    { pace: 80, shooting: 88, passing: 68, defense: 42, physical: 90 },
    'Bullies centre-backs and buries everything inside the box.'),
  poolPlayer(9, 'Sven Lindqvist', 'Viking', '1599566150163-29194dcaad36', 'DEF', 5, 82,
    { pace: 70, shooting: 48, passing: 74, defense: 88, physical: 91 },
    'Towering stopper who wins every header and organises the back line.'),
  poolPlayer(10, 'Andre Okafor', 'Octopus', '1566492031773-4f4e44671857', 'GK', 12, 85,
    { pace: 72, shooting: 35, passing: 78, defense: 89, physical: 82 },
    'Sweeper-keeper with long arms and a laser distribution game.'),
  poolPlayer(11, 'Rafael Costa', 'Ginga', '1605462863863-10d9e47e15ee', 'ALL_ROUNDER', 11, 81,
    { pace: 86, shooting: 78, passing: 80, defense: 72, physical: 74 },
    'Street-football flair. Can play anywhere and nutmeg anyone.'),
  poolPlayer(12, 'Tane Kealoha', 'The Rock', '1507003211169-0a1dd7228f2d', 'DEF', 2, 79,
    { pace: 74, shooting: 50, passing: 70, defense: 84, physical: 89 },
    'Physical full-back who loves a crunching, clean slide tackle.'),
  poolPlayer(13, 'Oliver Brandt', 'Professor', '1570295999919-56ceb5ecca61', 'MID', 14, 80,
    { pace: 72, shooting: 76, passing: 86, defense: 74, physical: 70 },
    'Reads the game two passes ahead. Set-piece specialist.'),
  poolPlayer(14, 'Arjun Nair', 'Cobra', '1595152452543-e5fc28ebc2b8', 'FWD', 17, 82,
    { pace: 89, shooting: 84, passing: 74, defense: 38, physical: 68 },
    'Strikes like lightning off the shoulder of the last defender.'),
  poolPlayer(15, 'Callum Reid', 'Safe Hands', '1590086782957-93c06ef21604', 'GK', 23, 78,
    { pace: 62, shooting: 30, passing: 68, defense: 82, physical: 78 },
    'Calm, positional keeper who rarely needs a dramatic save.'),
  poolPlayer(16, 'Nico Moreau', 'Le Petit', '1513956589380-bad6acb9b9d4', 'MID', 19, 77,
    { pace: 88, shooting: 70, passing: 79, defense: 60, physical: 58 },
    'Teenage wildcard. Tiny, fearless, and impossible to knock off the ball.'),
  // 4 Pre-registered players for Neon Strikers
  {
    id: 'e0000000-0000-0000-0001-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Aiden Walker',
    nickname: 'Captain Aiden',
    photo_url: portrait('1531427186611-ecfd6d936c79'),
    position: 'FWD',
    player_number: 9,
    rating: 85,
    stats: { pace: 85, shooting: 86, passing: 78, defense: 50, physical: 80 },
    notes: 'Captain of Neon Strikers FC.',
    registration_status: 'pre_registered',
    is_captain: true,
    user_id: DEMO_CAPTAIN_ACCOUNT_ID,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0001-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Liam Cooper',
    nickname: 'Coop',
    photo_url: portrait('1539571696357-5a69c17a67c6'),
    position: 'MID',
    player_number: 8,
    rating: 80,
    stats: { pace: 80, shooting: 78, passing: 84, defense: 70, physical: 75 },
    notes: 'Midfield pivot.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0001-000000000003',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Noah Miller',
    nickname: 'Shield',
    photo_url: portrait('1557862921-37829c790f19'),
    position: 'DEF',
    player_number: 3,
    rating: 81,
    stats: { pace: 77, shooting: 50, passing: 76, defense: 85, physical: 84 },
    notes: 'Defensive rock.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0001-000000000004',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Ethan Davis',
    nickname: 'Gloves',
    photo_url: portrait('1615109398623-88346a601842'),
    position: 'GK',
    player_number: 1,
    rating: 79,
    stats: { pace: 65, shooting: 25, passing: 70, defense: 84, physical: 78 },
    notes: 'Starting keeper for Neon Strikers.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  // Red Titans pre-registered
  {
    id: 'e0000000-0000-0000-0002-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Vikram Seth',
    nickname: 'Captain Vik',
    photo_url: portrait('1548372290-8d01b6c8e78c'),
    position: 'FWD',
    player_number: 10,
    rating: 86,
    stats: { pace: 87, shooting: 88, passing: 79, defense: 44, physical: 81 },
    notes: 'Captain of Red Titans SC.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0002-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Rohan Mehra',
    nickname: 'Engine',
    photo_url: portrait('1607990281513-2c110a25bd8c'),
    position: 'MID',
    player_number: 7,
    rating: 82,
    stats: { pace: 81, shooting: 79, passing: 83, defense: 71, physical: 76 },
    notes: 'Midfield engine.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0002-000000000003',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Dev Patel',
    nickname: 'Anchor',
    photo_url: portrait('1633332755192-727a05c4013d'),
    position: 'DEF',
    player_number: 5,
    rating: 80,
    stats: { pace: 74, shooting: 52, passing: 75, defense: 83, physical: 85 },
    notes: 'Central defender.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0002-000000000004',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Samir Khan',
    nickname: 'Iron',
    photo_url: portrait('1519085360753-af0119f7cbe7'),
    position: 'GK',
    player_number: 1,
    rating: 80,
    stats: { pace: 66, shooting: 28, passing: 71, defense: 85, physical: 80 },
    notes: 'Goalkeeper.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  // Iron Lions and Coastal Kings pre-registered
  {
    id: 'e0000000-0000-0000-0007-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Rahul Menon',
    nickname: 'Captain Rahul',
    photo_url: portrait('1531427186611-ecfd6d936c79'),
    position: 'FWD',
    player_number: 9,
    rating: 83,
    stats: { pace: 84, shooting: 85, passing: 76, defense: 46, physical: 79 },
    notes: 'Captain of Iron Lions.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0007-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Joel Thomas',
    nickname: 'Wall',
    photo_url: portrait('1615109398623-88346a601842'),
    position: 'GK',
    player_number: 1,
    rating: 78,
    stats: { pace: 63, shooting: 24, passing: 69, defense: 83, physical: 79 },
    notes: 'Goalkeeper.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0008-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Kevin Joseph',
    nickname: 'Captain Kev',
    photo_url: portrait('1548372290-8d01b6c8e78c'),
    position: 'FWD',
    player_number: 11,
    rating: 82,
    stats: { pace: 86, shooting: 83, passing: 75, defense: 44, physical: 77 },
    notes: 'Captain of Coastal Kings.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'e0000000-0000-0000-0008-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    full_name: 'Sandeep Pillai',
    nickname: 'Rock',
    photo_url: portrait('1633332755192-727a05c4013d'),
    position: 'DEF',
    player_number: 4,
    rating: 79,
    stats: { pace: 73, shooting: 50, passing: 74, defense: 84, physical: 84 },
    notes: 'Central defender.',
    registration_status: 'pre_registered',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

export const INITIAL_TEAM_MEMBERS: TeamMember[] = [
  {
    id: 'tm-1-1',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000001',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 9,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0001-000000000001'),
  },
  {
    id: 'tm-1-2',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000002',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 8,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0001-000000000002'),
  },
  {
    id: 'tm-1-3',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000003',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 3,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0001-000000000003'),
  },
  {
    id: 'tm-1-4',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000004',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 1,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0001-000000000004'),
  },
  // Red titans members
  {
    id: 'tm-2-1',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000002',
    player_id: 'e0000000-0000-0000-0002-000000000001',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 10,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0002-000000000001'),
  },
  {
    id: 'tm-2-2',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000002',
    player_id: 'e0000000-0000-0000-0002-000000000002',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 7,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0002-000000000002'),
  },
  // Iron Lions and Coastal Kings
  {
    id: 'tm-7-1',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000007',
    player_id: 'e0000000-0000-0000-0007-000000000001',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 9,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0007-000000000001'),
  },
  {
    id: 'tm-7-2',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000007',
    player_id: 'e0000000-0000-0000-0007-000000000002',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 1,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0007-000000000002'),
  },
  {
    id: 'tm-8-1',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000008',
    player_id: 'e0000000-0000-0000-0008-000000000001',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 11,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0008-000000000001'),
  },
  {
    id: 'tm-8-2',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    team_id: 'b0000000-0000-0000-0000-000000000008',
    player_id: 'e0000000-0000-0000-0008-000000000002',
    assignment_type: 'pre_registered',
    acquisition_price: 0,
    jersey_number: 4,
    assigned_at: new Date().toISOString(),
    player: INITIAL_PLAYERS.find(p => p.id === 'e0000000-0000-0000-0008-000000000002'),
  },
];

export const INITIAL_AUCTION: Auction = {
  id: 'auc-00000000-0000-0000-0000-000000000001',
  tournament_id: DEFAULT_TOURNAMENT_ID,
  status: 'active',
  current_player_id: 'd0000000-0000-0000-0000-000000000001',
  current_bid: 50,
  current_bidder_team_id: null,
  bid_count: 0,
  timer_seconds: 20,
  bid_reset_seconds: 15,
  timer_started_at: new Date().toISOString(),
  started_at: new Date().toISOString(),
  ended_at: null,
  updated_at: new Date().toISOString(),
};

/** Starting bids keyed by pool order (1-based). Player 1 opens in the ring at 50. */
export const POOL_STARTING_BIDS: Record<number, number> = {
  1: 50, 2: 60, 3: 50, 4: 50, 5: 60, 6: 50, 7: 70, 8: 60,
  9: 50, 10: 60, 11: 50, 12: 50, 13: 60, 14: 70, 15: 50, 16: 50,
};

// Every auction-pool player gets an auction_players row, in pool order.
export const INITIAL_AUCTION_PLAYERS: AuctionPlayer[] = INITIAL_PLAYERS
  .filter(p => p.registration_status === 'auction_pool')
  .map((p, i) => ({
    id: `ap-${i + 1}`,
    tournament_id: DEFAULT_TOURNAMENT_ID,
    player_id: p.id,
    order_index: i + 1,
    status: i === 0 ? 'in_ring' : 'upcoming',
    starting_bid: POOL_STARTING_BIDS[i + 1] ?? 50,
    final_price: null,
    winning_team_id: null,
    auctioned_at: null,
    player: p,
  }));

/**
 * No fixtures in the seed: the demo starts at stage `setup`, so the owner's whole flow runs from
 * the start (group draw -> fixtures -> results -> knockout draw -> SF / 3P / F). See
 * docs/design/TOURNAMENT_FORMAT.md and src/lib/tournament/format.
 */
export const INITIAL_MATCHES: Match[] = [];

export const INITIAL_MATCH_EVENTS: MatchEvent[] = [];

/** Groups come from the live group draw (none in the seed). */
export const INITIAL_GROUPS: TournamentGroup[] = [];

export const INITIAL_GROUP_TEAMS: { id: string; group_id: string; team_id: string; position?: number | null; pot?: number | null }[] = [];

/**
 * The whole demo seed as plain table rows (embedded relations such as `player` or
 * `home_team` are left in; consumers keep only real columns). Used to build seed/demo.sql.
 */
export function demoSeedTables(): Record<string, Record<string, unknown>[]> {
  const now = new Date().toISOString();
  const rows = <T,>(list: T[]) => clone(list) as unknown as Record<string, unknown>[];
  return {
    tournaments: rows([INITIAL_TOURNAMENT]),
    tournament_settings: rows([INITIAL_SETTINGS]),
    teams: rows(INITIAL_TEAMS),
    team_wallets: rows(Object.values(INITIAL_WALLETS)),
    // No sign-in accounts in the D1 demo seed, so no captain either (the database refuses a
    // captain flag on insert; it is set after the squads, by the Captains page).
    players: rows(INITIAL_PLAYERS).map(({ user_id: _u, ...p }) => ({ ...p, is_captain: false })),
    team_members: rows(INITIAL_TEAM_MEMBERS),
    auctions: rows([{ ...INITIAL_AUCTION, timer_started_at: now, started_at: now, updated_at: now }]),
    auction_players: rows(INITIAL_AUCTION_PLAYERS),
    tournament_groups: rows(INITIAL_GROUPS),
    group_teams: rows(INITIAL_GROUP_TEAMS),
    matches: rows(INITIAL_MATCHES),
    match_events: rows(INITIAL_MATCH_EVENTS),
  };
}
