import { supabase, isSupabaseConfigured } from './client';
import type {
  Tournament,
  TournamentSettings,
  Team,
  Player,
  TeamMember,
  Auction,
  AuctionPlayer,
  Bid,
  Match,
  MatchEvent,
  StandingsRow,
  TeamWallet,
  TokenTransaction,
  Profile,
} from '@/types/database.types';

// ============================================================================
// INITIAL SEED DATA FOR DEMO & OFFLINE RESILIENCE
// ============================================================================
const DEFAULT_TOURNAMENT_ID = 'a0000000-0000-0000-0000-000000000001';

/**
 * Bump whenever the local demo seed changes shape or content. A saved
 * localStorage snapshot with a different version is discarded and replaced
 * with the fresh seed on load.
 */
export const LOCAL_SEED_VERSION = 3;
const LOCAL_STORE_KEY = 'tinker_tournament_store';
/** Same-tab broadcast fired (coalesced, async) after every local store write. */
export const LOCAL_STORE_EVENT = 'tinker-store-update';

/** Large, face-cropped Unsplash portrait (hero-ready). All ids verified to return 200. */
const portrait = (photoId: string) =>
  `https://images.unsplash.com/photo-${photoId}?w=900&h=1100&fit=crop&crop=faces&auto=format&q=80`;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const INITIAL_TOURNAMENT: Tournament = {
  id: DEFAULT_TOURNAMENT_ID,
  name: 'Super 7s Champions Cup 2026',
  slug: 'super-7s-champions-cup-2026',
  description: 'The premier 1-day single-turf football tournament and live player auction.',
  logo_url: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=150&auto=format&fit=crop&q=80',
  banner_url: 'https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=1200&auto=format&fit=crop&q=80',
  venue_name: 'Metropolis Arena Turf 1',
  venue_address: '45 Olympic Way, Sports District',
  tournament_date: new Date().toISOString().split('T')[0],
  start_time: '09:00:00',
  end_time: '20:00:00',
  status: 'auction',
  is_public: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const INITIAL_SETTINGS: TournamentSettings = {
  id: 's0000000-0000-0000-0000-000000000001',
  tournament_id: DEFAULT_TOURNAMENT_ID,
  max_teams: 6,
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
  match_duration_minutes: 20,
  half_duration_minutes: 10,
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
  extra_settings: {},
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const INITIAL_TEAMS: Team[] = [
  {
    id: 'b0000000-0000-0000-0000-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Neon Strikers FC',
    slug: 'neon-strikers-fc',
    logo_url: 'https://images.unsplash.com/photo-1511886929837-354d827aae26?w=100&auto=format&fit=crop&q=80',
    primary_color: '#10b981',
    secondary_color: '#064e3b',
    captain_user_id: '00000000-0000-0000-0000-000000000001',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Red Titans SC',
    slug: 'red-titans-sc',
    logo_url: 'https://images.unsplash.com/photo-1560272564-c83b66b1ad12?w=100&auto=format&fit=crop&q=80',
    primary_color: '#ef4444',
    secondary_color: '#7f1d1d',
    captain_user_id: null,
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000003',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Blue Thunder',
    slug: 'blue-thunder',
    logo_url: 'https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?w=100&auto=format&fit=crop&q=80',
    primary_color: '#06b6d4',
    secondary_color: '#164e63',
    captain_user_id: null,
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000004',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Golden Hawks',
    slug: 'golden-hawks',
    logo_url: 'https://images.unsplash.com/photo-1522778119026-d647f0596c20?w=100&auto=format&fit=crop&q=80',
    primary_color: '#f59e0b',
    secondary_color: '#78350f',
    captain_user_id: null,
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000005',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Shadow Wolves',
    slug: 'shadow-wolves',
    logo_url: 'https://images.unsplash.com/photo-1518091043644-c1d4457512c6?w=100&auto=format&fit=crop&q=80',
    primary_color: '#8b5cf6',
    secondary_color: '#4c1d95',
    captain_user_id: null,
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'b0000000-0000-0000-0000-000000000006',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    name: 'Apex Predators',
    slug: 'apex-predators',
    logo_url: 'https://images.unsplash.com/photo-1517466787929-bc90951d0974?w=100&auto=format&fit=crop&q=80',
    primary_color: '#f97316',
    secondary_color: '#7c2d12',
    captain_user_id: null,
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

const INITIAL_WALLETS: Record<string, TeamWallet> = INITIAL_TEAMS.reduce((acc, t) => {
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
function poolPlayer(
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

const INITIAL_PLAYERS: Player[] = [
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
];

const INITIAL_TEAM_MEMBERS: TeamMember[] = [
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
];

const INITIAL_AUCTION: Auction = {
  id: 'auc-00000000-0000-0000-0000-000000000001',
  tournament_id: DEFAULT_TOURNAMENT_ID,
  status: 'active',
  current_player_id: 'd0000000-0000-0000-0000-000000000001',
  current_bid: 50,
  current_bidder_team_id: null,
  bid_count: 0,
  timer_seconds: 30,
  timer_started_at: new Date().toISOString(),
  started_at: new Date().toISOString(),
  ended_at: null,
  updated_at: new Date().toISOString(),
};

/** Starting bids keyed by pool order (1-based). Player 1 opens in the ring at 50. */
const POOL_STARTING_BIDS: Record<number, number> = {
  1: 50, 2: 60, 3: 50, 4: 50, 5: 60, 6: 50, 7: 70, 8: 60,
  9: 50, 10: 60, 11: 50, 12: 50, 13: 60, 14: 70, 15: 50, 16: 50,
};

// Every auction-pool player gets an auction_players row, in pool order.
const INITIAL_AUCTION_PLAYERS: AuctionPlayer[] = INITIAL_PLAYERS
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

const INITIAL_MATCHES: Match[] = [
  {
    id: 'f0000000-0000-0000-0000-000000000001',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: 'c0000000-0000-0000-0000-000000000001',
    home_team_id: 'b0000000-0000-0000-0000-000000000001',
    away_team_id: 'b0000000-0000-0000-0000-000000000002',
    stage: 'group',
    match_number: 1,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T10:00:00Z`,
    status: 'completed',
    venue: 'Turf 1',
    home_score: 3,
    away_score: 2,
    winner_team_id: 'b0000000-0000-0000-0000-000000000001',
    is_knockout: false,
    next_match_id: null,
    next_match_slot: null,
    current_minute: 20,
    started_at: null,
    completed_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    home_team: INITIAL_TEAMS[0],
    away_team: INITIAL_TEAMS[1],
  },
  {
    id: 'f0000000-0000-0000-0000-000000000002',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: 'c0000000-0000-0000-0000-000000000002',
    home_team_id: 'b0000000-0000-0000-0000-000000000004',
    away_team_id: 'b0000000-0000-0000-0000-000000000005',
    stage: 'group',
    match_number: 2,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T10:30:00Z`,
    status: 'live',
    venue: 'Turf 1',
    home_score: 1,
    away_score: 1,
    winner_team_id: null,
    is_knockout: false,
    next_match_id: null,
    next_match_slot: null,
    current_minute: 14,
    started_at: new Date().toISOString(),
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    home_team: INITIAL_TEAMS[3],
    away_team: INITIAL_TEAMS[4],
  },
  {
    id: 'f0000000-0000-0000-0000-000000000003',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: 'c0000000-0000-0000-0000-000000000001',
    home_team_id: 'b0000000-0000-0000-0000-000000000003',
    away_team_id: 'b0000000-0000-0000-0000-000000000001',
    stage: 'group',
    match_number: 3,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T11:00:00Z`,
    status: 'scheduled',
    venue: 'Turf 1',
    home_score: 0,
    away_score: 0,
    winner_team_id: null,
    is_knockout: false,
    next_match_id: null,
    next_match_slot: null,
    current_minute: 0,
    started_at: null,
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    home_team: INITIAL_TEAMS[2],
    away_team: INITIAL_TEAMS[0],
  },
  {
    id: 'f0000000-0000-0000-0000-000000000004',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: 'c0000000-0000-0000-0000-000000000002',
    home_team_id: 'b0000000-0000-0000-0000-000000000006',
    away_team_id: 'b0000000-0000-0000-0000-000000000004',
    stage: 'group',
    match_number: 4,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T11:30:00Z`,
    status: 'scheduled',
    venue: 'Turf 1',
    home_score: 0,
    away_score: 0,
    winner_team_id: null,
    is_knockout: false,
    next_match_id: null,
    next_match_slot: null,
    current_minute: 0,
    started_at: null,
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    home_team: INITIAL_TEAMS[5],
    away_team: INITIAL_TEAMS[3],
  },
  // Knockout Final
  {
    id: 'f0000000-0000-0000-0000-000000000009',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: null,
    home_team_id: null,
    away_team_id: null,
    stage: 'final',
    match_number: 9,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T15:00:00Z`,
    status: 'scheduled',
    venue: 'Turf 1',
    home_score: 0,
    away_score: 0,
    winner_team_id: null,
    is_knockout: true,
    next_match_id: null,
    next_match_slot: null,
    current_minute: 0,
    started_at: null,
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  // Semi Finals
  {
    id: 'f0000000-0000-0000-0000-000000000007',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: null,
    home_team_id: 'b0000000-0000-0000-0000-000000000001',
    away_team_id: 'b0000000-0000-0000-0000-000000000005',
    stage: 'semi_final',
    match_number: 7,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T13:30:00Z`,
    status: 'scheduled',
    venue: 'Turf 1',
    home_score: 0,
    away_score: 0,
    winner_team_id: null,
    is_knockout: true,
    next_match_id: 'f0000000-0000-0000-0000-000000000009',
    next_match_slot: 'home',
    current_minute: 0,
    started_at: null,
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    home_team: INITIAL_TEAMS[0],
    away_team: INITIAL_TEAMS[4],
  },
  {
    id: 'f0000000-0000-0000-0000-000000000008',
    tournament_id: DEFAULT_TOURNAMENT_ID,
    group_id: null,
    home_team_id: 'b0000000-0000-0000-0000-000000000004',
    away_team_id: 'b0000000-0000-0000-0000-000000000002',
    stage: 'semi_final',
    match_number: 8,
    scheduled_at: `${new Date().toISOString().split('T')[0]}T14:00:00Z`,
    status: 'scheduled',
    venue: 'Turf 1',
    home_score: 0,
    away_score: 0,
    winner_team_id: null,
    is_knockout: true,
    next_match_id: 'f0000000-0000-0000-0000-000000000009',
    next_match_slot: 'away',
    current_minute: 0,
    started_at: null,
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    home_team: INITIAL_TEAMS[3],
    away_team: INITIAL_TEAMS[1],
  },
];

const INITIAL_MATCH_EVENTS: MatchEvent[] = [
  {
    id: 'me-1',
    match_id: 'f0000000-0000-0000-0000-000000000001',
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000001',
    assist_player_id: null,
    event_type: 'goal',
    minute: 5,
    description: 'Curling finish into top right corner',
    created_at: new Date().toISOString(),
  },
  {
    id: 'me-2',
    match_id: 'f0000000-0000-0000-0000-000000000001',
    team_id: 'b0000000-0000-0000-0000-000000000002',
    player_id: 'e0000000-0000-0000-0002-000000000001',
    assist_player_id: null,
    event_type: 'goal',
    minute: 9,
    description: 'Header from corner kick',
    created_at: new Date().toISOString(),
  },
  {
    id: 'me-3',
    match_id: 'f0000000-0000-0000-0000-000000000001',
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000002',
    assist_player_id: null,
    event_type: 'goal',
    minute: 14,
    description: 'Low drive from outside penalty box',
    created_at: new Date().toISOString(),
  },
  {
    id: 'me-4',
    match_id: 'f0000000-0000-0000-0000-000000000001',
    team_id: 'b0000000-0000-0000-0000-000000000002',
    player_id: 'e0000000-0000-0000-0002-000000000002',
    assist_player_id: null,
    event_type: 'goal',
    minute: 17,
    description: 'Rebound tap-in',
    created_at: new Date().toISOString(),
  },
  {
    id: 'me-5',
    match_id: 'f0000000-0000-0000-0000-000000000001',
    team_id: 'b0000000-0000-0000-0000-000000000001',
    player_id: 'e0000000-0000-0000-0001-000000000001',
    assist_player_id: null,
    event_type: 'goal',
    minute: 19,
    description: 'Winning goal on counter-attack',
    created_at: new Date().toISOString(),
  },
  // Match 2 live events
  {
    id: 'me-6',
    match_id: 'f0000000-0000-0000-0000-000000000002',
    team_id: 'b0000000-0000-0000-0000-000000000004',
    player_id: null,
    assist_player_id: null,
    event_type: 'goal',
    minute: 4,
    description: 'Left foot blast inside near post',
    created_at: new Date().toISOString(),
  },
  {
    id: 'me-7',
    match_id: 'f0000000-0000-0000-0000-000000000002',
    team_id: 'b0000000-0000-0000-0000-000000000005',
    player_id: null,
    assist_player_id: null,
    event_type: 'goal',
    minute: 10,
    description: 'Direct free kick goal',
    created_at: new Date().toISOString(),
  },
];

// In-memory / localStorage state container
/** Fresh copy of the seed auction with "now" timestamps (player 1 in the ring, active). */
function freshAuction(): Auction {
  const now = new Date().toISOString();
  return { ...clone(INITIAL_AUCTION), timer_started_at: now, started_at: now, updated_at: now };
}

// In-memory / localStorage state container.
// Every field starts as a deep copy so runtime mutations never leak into the seed constants.
class LocalTournamentStore {
  tournament: Tournament = clone(INITIAL_TOURNAMENT);
  settings: TournamentSettings = clone(INITIAL_SETTINGS);
  teams: Team[] = clone(INITIAL_TEAMS);
  wallets: Record<string, TeamWallet> = clone(INITIAL_WALLETS);
  players: Player[] = clone(INITIAL_PLAYERS);
  teamMembers: TeamMember[] = clone(INITIAL_TEAM_MEMBERS);
  auction: Auction = freshAuction();
  auctionPlayers: AuctionPlayer[] = clone(INITIAL_AUCTION_PLAYERS);
  bids: Bid[] = [];
  matches: Match[] = clone(INITIAL_MATCHES);
  matchEvents: MatchEvent[] = clone(INITIAL_MATCH_EVENTS);
  transactions: TokenTransaction[] = [];

  private notifyScheduled = false;

  constructor() {
    this.loadFromStorage();
  }

  loadFromStorage() {
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        const saved = window.localStorage.getItem(LOCAL_STORE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed?.seedVersion !== LOCAL_SEED_VERSION) {
            // Stale snapshot from an older seed: replace it with the current seed.
            this.resetToDefault();
            return;
          }
          this.tournament = parsed.tournament || this.tournament;
          this.settings = parsed.settings || this.settings;
          this.teams = parsed.teams || this.teams;
          this.wallets = parsed.wallets || this.wallets;
          this.players = parsed.players || this.players;
          this.teamMembers = parsed.teamMembers || this.teamMembers;
          this.auction = parsed.auction || this.auction;
          this.auctionPlayers = parsed.auctionPlayers || this.auctionPlayers;
          this.bids = parsed.bids || this.bids;
          this.matches = parsed.matches || this.matches;
          this.matchEvents = parsed.matchEvents || this.matchEvents;
        }
      }
    } catch (e) {
      // ignore
    }
  }

  saveToStorage() {
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem(
          LOCAL_STORE_KEY,
          JSON.stringify({
            seedVersion: LOCAL_SEED_VERSION,
            tournament: this.tournament,
            settings: this.settings,
            teams: this.teams,
            wallets: this.wallets,
            players: this.players,
            teamMembers: this.teamMembers,
            auction: this.auction,
            auctionPlayers: this.auctionPlayers,
            bids: this.bids,
            matches: this.matches,
            matchEvents: this.matchEvents,
          })
        );
      }
    } catch (e) {
      // ignore
    }
    this.notifySameTab();
  }

  /**
   * `storage` events only reach OTHER tabs, so broadcast writes to this tab too.
   * Coalesced into one async dispatch per microtask: several writes in a row
   * produce one event, and a listener that writes again cannot recurse synchronously.
   */
  private notifySameTab() {
    if (typeof window === 'undefined' || this.notifyScheduled) return;
    this.notifyScheduled = true;
    queueMicrotask(() => {
      this.notifyScheduled = false;
      try {
        window.dispatchEvent(new CustomEvent(LOCAL_STORE_EVENT));
      } catch (e) {
        // ignore
      }
    });
  }

  resetToDefault() {
    this.tournament = clone(INITIAL_TOURNAMENT);
    this.settings = clone(INITIAL_SETTINGS);
    this.teams = clone(INITIAL_TEAMS);
    this.wallets = clone(INITIAL_WALLETS);
    this.players = clone(INITIAL_PLAYERS);
    this.teamMembers = clone(INITIAL_TEAM_MEMBERS);
    this.auction = freshAuction();
    this.auctionPlayers = clone(INITIAL_AUCTION_PLAYERS);
    this.bids = [];
    this.matches = clone(INITIAL_MATCHES);
    this.matchEvents = clone(INITIAL_MATCH_EVENTS);
    this.saveToStorage();
  }
}

const localStore = new LocalTournamentStore();

/**
 * Local-mode realtime: re-read the shared localStorage snapshot when another tab
 * writes it (`storage`), and react to same-tab writes (LOCAL_STORE_EVENT, where the
 * in-memory store is already current). Returns an unsubscribe function.
 */
function subscribeLocalStore(onUpdate: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== LOCAL_STORE_KEY) return;
    localStore.loadFromStorage();
    onUpdate();
  };
  const onLocal = () => onUpdate();
  window.addEventListener('storage', onStorage);
  window.addEventListener(LOCAL_STORE_EVENT, onLocal);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(LOCAL_STORE_EVENT, onLocal);
  };
}

/**
 * Resizes and compresses an image file in the browser using an offscreen canvas.
 */
async function compressImageToWebp(file: File, maxDimension = 600, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Failed to initialize image compression canvas.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob) {
          resolve(webpBlob);
          return;
        }
        // Fallback to JPEG if WebP encoding isn't supported
        canvas.toBlob(
          (jpgBlob) => (jpgBlob ? resolve(jpgBlob) : reject(new Error('Image compression failed.'))),
          'image/jpeg',
          quality
        );
      },
      'image/webp',
      quality
    );
  });
}

// ============================================================================
// DATA SERVICE IMPLEMENTATION
// ============================================================================
export const dataService = {
  // 1. TOURNAMENT & SETTINGS
  async getTournament(slug?: string): Promise<{ tournament: Tournament; settings: TournamentSettings }> {
    if (isSupabaseConfigured()) {
      // Live mode: errors must surface — never fall back to demo data
      const query = supabase.from('tournaments').select('*');
      if (slug) {
        query.eq('slug', slug);
      } else {
        query.limit(1);
      }
      const { data: tourData, error: tourError } = await query.single();
      if (tourError) throw tourError;
      if (!tourData) throw new Error('No tournament found in database.');

      const { data: setData, error: setError } = await supabase
        .from('tournament_settings')
        .select('*')
        .eq('tournament_id', tourData.id)
        .single();
      if (setError) throw setError;
      if (!setData) throw new Error('No tournament settings found in database.');

      return { tournament: tourData as Tournament, settings: setData as TournamentSettings };
    }
    // Demo / offline mode only
    return { tournament: localStore.tournament, settings: localStore.settings };
  },

  async updateTournament(id: string, updates: Partial<Tournament>): Promise<Tournament> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournaments')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return data as Tournament;
    }
    localStore.tournament = { ...localStore.tournament, ...updates, updated_at: new Date().toISOString() };
    localStore.saveToStorage();
    return localStore.tournament;
  },

  async updateTournamentSettings(tournamentId: string, updates: Partial<TournamentSettings>): Promise<TournamentSettings> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournament_settings')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('tournament_id', tournamentId)
        .select()
        .single();
      if (error) throw error;
      return data as TournamentSettings;
    }
    localStore.settings = { ...localStore.settings, ...updates, updated_at: new Date().toISOString() };
    localStore.saveToStorage();
    return localStore.settings;
  },

  // 2. TEAMS
  async getTeams(tournamentId: string): Promise<Team[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .select(`
          *,
          wallet:team_wallets(*),
          members:team_members(*, player:players(*))
        `)
        .eq('tournament_id', tournamentId)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Team[];
    }
    return localStore.teams.map(t => ({
      ...t,
      wallet: localStore.wallets[t.id],
      members: localStore.teamMembers.filter(m => m.team_id === t.id),
    }));
  },

  async getTeam(teamId: string): Promise<Team | null> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .select(`
          *,
          wallet:team_wallets(*),
          members:team_members(*, player:players(*))
        `)
        .eq('id', teamId)
        .single();
      if (error) throw error;
      return data as Team;
    }
    const t = localStore.teams.find(item => item.id === teamId);
    if (!t) return null;
    return {
      ...t,
      wallet: localStore.wallets[t.id],
      members: localStore.teamMembers.filter(m => m.team_id === t.id),
    };
  },

  async getCaptains(): Promise<Profile[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('role', 'captain')
        .order('display_name');
      if (error) throw error;
      return (data ?? []) as Profile[];
    }
    return [];
  },

  async createTeam(teamData: { tournament_id: string; name: string; primary_color?: string; logo_url?: string; captain_user_id?: string | null }): Promise<Team> {
    const slug = teamData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .insert({ ...teamData, slug })
        .select()
        .single();
      if (error) throw error;
      // create wallet
      await supabase.from('team_wallets').insert({
        tournament_id: teamData.tournament_id,
        team_id: data.id,
        allocated_tokens: 1000,
        spent_tokens: 0,
      });
      return data as Team;
    }
    const newTeam: Team = {
      id: `team-${Date.now()}`,
      tournament_id: teamData.tournament_id,
      name: teamData.name,
      slug,
      logo_url: teamData.logo_url || null,
      primary_color: teamData.primary_color || '#10b981',
      secondary_color: '#064e3b',
      captain_user_id: null,
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localStore.teams.push(newTeam);
    localStore.wallets[newTeam.id] = {
      id: `w-${newTeam.id}`,
      tournament_id: teamData.tournament_id,
      team_id: newTeam.id,
      allocated_tokens: localStore.settings.token_budget_per_team,
      spent_tokens: 0,
      updated_at: new Date().toISOString(),
    };
    localStore.saveToStorage();
    return newTeam;
  },

  async updateTeam(teamId: string, updates: Partial<Team>): Promise<Team> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', teamId)
        .select()
        .single();
      if (error) throw error;
      return data as Team;
    }
    const idx = localStore.teams.findIndex(t => t.id === teamId);
    if (idx !== -1) {
      localStore.teams[idx] = { ...localStore.teams[idx], ...updates, updated_at: new Date().toISOString() };
      localStore.saveToStorage();
      return localStore.teams[idx];
    }
    throw new Error('Team not found');
  },

  async deleteTeam(teamId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('teams').delete().eq('id', teamId);
      if (error) throw error;
      return;
    }
    localStore.teams = localStore.teams.filter(t => t.id !== teamId);
    delete localStore.wallets[teamId];
    localStore.teamMembers = localStore.teamMembers.filter(m => m.team_id !== teamId);
    localStore.saveToStorage();
  },

  // 3. PLAYERS
  async getPlayers(tournamentId: string): Promise<Player[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('rating', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Player[];
    }
    return localStore.players;
  },

  async createPlayer(playerData: Omit<Player, 'id' | 'created_at' | 'updated_at'>): Promise<Player> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .insert(playerData)
        .select()
        .single();
      if (error) throw error;
      if (playerData.registration_status === 'auction_pool') {
        await supabase.from('auction_players').insert({
          tournament_id: playerData.tournament_id,
          player_id: data.id,
          order_index: 99,
          status: 'upcoming',
          starting_bid: 50,
        });
      }
      return data as Player;
    }
    const newPlayer: Player = {
      id: `p-${Date.now()}`,
      ...playerData,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localStore.players.push(newPlayer);
    if (playerData.registration_status === 'auction_pool') {
      localStore.auctionPlayers.push({
        id: `ap-${newPlayer.id}`,
        tournament_id: playerData.tournament_id,
        player_id: newPlayer.id,
        order_index: localStore.auctionPlayers.length + 1,
        status: 'upcoming',
        starting_bid: 50,
        final_price: null,
        winning_team_id: null,
        auctioned_at: null,
        player: newPlayer,
      });
    }
    localStore.saveToStorage();
    return newPlayer;
  },

  async updatePlayer(playerId: string, updates: Partial<Player>): Promise<Player> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('players')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', playerId)
        .select()
        .single();
      if (error) throw error;
      return data as Player;
    }
    const idx = localStore.players.findIndex(p => p.id === playerId);
    if (idx !== -1) {
      localStore.players[idx] = { ...localStore.players[idx], ...updates, updated_at: new Date().toISOString() };
      localStore.saveToStorage();
      return localStore.players[idx];
    }
    throw new Error('Player not found');
  },

  async deletePlayer(playerId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.from('players').delete().eq('id', playerId);
      if (error) throw error;
      return;
    }
    localStore.players = localStore.players.filter(p => p.id !== playerId);
    localStore.auctionPlayers = localStore.auctionPlayers.filter(ap => ap.player_id !== playerId);
    localStore.teamMembers = localStore.teamMembers.filter(tm => tm.player_id !== playerId);
    localStore.saveToStorage();
  },

  async uploadPlayerPhoto(file: File, tournamentId: string): Promise<string> {
    if (!isSupabaseConfigured()) {
      throw new Error('Supabase must be configured to upload player photos.');
    }
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      throw new Error('Only JPG, PNG, or WebP images are allowed.');
    }
    if (file.size > 20 * 1024 * 1024) {
      throw new Error('Original image must be smaller than 20 MB.');
    }

    // Auto-resize & compress in-browser (max 600px, WebP/JPEG) to save storage & load fast
    const compressedBlob = await compressImageToWebp(file, 600, 0.82);
    if (compressedBlob.size > 5 * 1024 * 1024) {
      throw new Error('Compressed image still exceeds 5 MB.');
    }

    const ext = compressedBlob.type === 'image/webp' ? 'webp' : 'jpg';
    const filePath = `${tournamentId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('player-photos')
      .upload(filePath, compressedBlob, {
        contentType: compressedBlob.type,
        cacheControl: '3600',
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from('player-photos').getPublicUrl(filePath);
    return data.publicUrl;
  },

  // 4. AUCTION SYSTEM
  async getAuctionSession(tournamentId: string): Promise<Auction | null> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('auctions')
        .select(`
          *,
          current_player:players(*),
          current_bidder_team:teams(*)
        `)
        .eq('tournament_id', tournamentId)
        .maybeSingle();
      if (error) throw error;
      return data as Auction | null;
    }
    const auc = localStore.auction;
    const player = localStore.players.find(p => p.id === auc.current_player_id);
    const team = localStore.teams.find(t => t.id === auc.current_bidder_team_id);
    return {
      ...auc,
      current_player: player,
      current_bidder_team: team,
    };
  },

  async getAuctionPlayers(tournamentId: string): Promise<AuctionPlayer[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('auction_players')
        .select(`
          *,
          player:players(*),
          winning_team:teams(*)
        `)
        .eq('tournament_id', tournamentId)
        .order('order_index');
      if (error) throw error;
      return (data ?? []) as AuctionPlayer[];
    }
    return localStore.auctionPlayers.map(ap => ({
      ...ap,
      player: localStore.players.find(p => p.id === ap.player_id),
      winning_team: localStore.teams.find(t => t.id === ap.winning_team_id),
    }));
  },

  async getBids(auctionId: string, limit = 20): Promise<Bid[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('bids')
        .select(`
          *,
          team:teams(*),
          captain:profiles(id, display_name, avatar_url)
        `)
        .eq('auction_id', auctionId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as Bid[];
    }
    return localStore.bids.slice(0, limit);
  },

  // TRANSACTIONAL BIDDING: place_bid
  async placeBid(tournamentId: string, playerId: string, teamId: string, amount: number): Promise<{ success: boolean; message?: string }> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.rpc('place_bid', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
        p_team_id: teamId,
        p_amount: amount,
      });
      if (error) throw error;
      return data;
    }

    // Local atomic validation
    const team = localStore.teams.find(t => t.id === teamId);
    if (!team) throw new Error('Team not found');

    const wallet = localStore.wallets[teamId];
    if (!wallet) throw new Error('Team wallet not found');

    const availableTokens = wallet.allocated_tokens - wallet.spent_tokens;
    if (availableTokens < amount) {
      throw new Error(`Insufficient tokens. Available: ${availableTokens}, Bid: ${amount}`);
    }

    const currentSquadCount = localStore.teamMembers.filter(m => m.team_id === teamId).length;
    if (currentSquadCount >= localStore.settings.max_squad_size) {
      throw new Error(`Squad is full (max ${localStore.settings.max_squad_size} players)`);
    }

    if (localStore.auction.current_bidder_team_id === teamId) {
      throw new Error('Your team already holds the highest bid');
    }

    // Update auction state
    localStore.auction.current_bid = amount;
    localStore.auction.current_bidder_team_id = teamId;
    localStore.auction.bid_count += 1;
    localStore.auction.timer_started_at = new Date().toISOString();
    localStore.auction.updated_at = new Date().toISOString();

    const newBid: Bid = {
      id: `bid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tournament_id: tournamentId,
      auction_id: localStore.auction.id,
      player_id: playerId,
      team_id: teamId,
      captain_user_id: team.captain_user_id,
      amount,
      created_at: new Date().toISOString(),
      team,
    };
    localStore.bids.unshift(newBid);
    localStore.saveToStorage();

    return { success: true };
  },

  // TRANSACTIONAL SALE: sell_player
  async sellPlayer(tournamentId: string, playerId: string): Promise<{ success: boolean; winning_team_name?: string }> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.rpc('sell_player', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
      });
      if (error) throw error;
      return data;
    }

    const auction = localStore.auction;
    if (!auction.current_bidder_team_id) {
      throw new Error('No bids have been placed for this player.');
    }

    const teamId = auction.current_bidder_team_id;
    const finalPrice = auction.current_bid;
    const team = localStore.teams.find(t => t.id === teamId);
    const player = localStore.players.find(p => p.id === playerId);

    // 1. Deduct tokens
    localStore.wallets[teamId].spent_tokens += finalPrice;
    localStore.wallets[teamId].updated_at = new Date().toISOString();

    // 2. Add squad member
    localStore.teamMembers.push({
      id: `tm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tournament_id: tournamentId,
      team_id: teamId,
      player_id: playerId,
      assignment_type: 'auction_acquired',
      acquisition_price: finalPrice,
      jersey_number: player?.player_number || null,
      assigned_at: new Date().toISOString(),
      player,
      team,
    });

    // 3. Update auction player status
    const ap = localStore.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'sold';
      ap.final_price = finalPrice;
      ap.winning_team_id = teamId;
      ap.auctioned_at = new Date().toISOString();
    }

    // 4. Clear ring
    localStore.auction.current_player_id = null;
    localStore.auction.current_bid = 0;
    localStore.auction.current_bidder_team_id = null;
    localStore.auction.bid_count = 0;
    localStore.auction.timer_started_at = null;
    localStore.auction.updated_at = new Date().toISOString();

    localStore.saveToStorage();
    return { success: true, winning_team_name: team?.name };
  },

  // TRANSACTIONAL UNSOLD
  async markPlayerUnsold(tournamentId: string, playerId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('mark_player_unsold', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
      });
      if (error) throw error;
      return;
    }
    const ap = localStore.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'unsold';
      ap.auctioned_at = new Date().toISOString();
    }
    localStore.auction.current_player_id = null;
    localStore.auction.current_bid = 0;
    localStore.auction.current_bidder_team_id = null;
    localStore.auction.bid_count = 0;
    localStore.auction.timer_started_at = null;
    localStore.auction.updated_at = new Date().toISOString();
    localStore.saveToStorage();
  },

  // NOMINATE PLAYER INTO RING
  async nominatePlayer(tournamentId: string, playerId: string, startingBid?: number): Promise<void> {
    const startBid = startingBid || localStore.settings.min_starting_bid || 50;
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('nominate_player', {
        p_tournament_id: tournamentId,
        p_player_id: playerId,
        p_starting_bid: startBid,
      });
      if (error) throw error;
      return;
    }

    const ap = localStore.auctionPlayers.find(p => p.player_id === playerId);
    if (ap) {
      ap.status = 'in_ring';
      ap.starting_bid = startBid;
    }

    localStore.auction.status = 'active';
    localStore.auction.current_player_id = playerId;
    localStore.auction.current_bid = startBid;
    localStore.auction.current_bidder_team_id = null;
    localStore.auction.bid_count = 0;
    localStore.auction.timer_seconds = 30;
    localStore.auction.timer_started_at = new Date().toISOString();
    localStore.auction.updated_at = new Date().toISOString();

    localStore.saveToStorage();
  },

  async updateAuctionStatus(tournamentId: string, status: 'pending' | 'active' | 'paused' | 'completed'): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('auctions')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('tournament_id', tournamentId);
      if (error) throw error;
      return;
    }
    localStore.auction.status = status;
    localStore.auction.updated_at = new Date().toISOString();
    localStore.saveToStorage();
  },

  // 5. FIXTURES & MATCH MANAGEMENT
  async getMatches(tournamentId: string): Promise<Match[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('matches')
        .select(`
          *,
          home_team:teams!matches_home_team_id_fkey(*),
          away_team:teams!matches_away_team_id_fkey(*),
          winner_team:teams!matches_winner_team_id_fkey(*),
          events:match_events(*, player:players!match_events_player_id_fkey(*), team:teams(*))
        `)
        .eq('tournament_id', tournamentId)
        .order('match_number');
      if (error) throw error;
      return (data ?? []) as Match[];
    }
    return localStore.matches.map(m => ({
      ...m,
      home_team: localStore.teams.find(t => t.id === m.home_team_id),
      away_team: localStore.teams.find(t => t.id === m.away_team_id),
      winner_team: localStore.teams.find(t => t.id === m.winner_team_id),
      events: localStore.matchEvents.filter(e => e.match_id === m.id),
    }));
  },

  async createMatch(matchData: Partial<Match>): Promise<Match> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('matches').insert(matchData).select().single();
      if (error) throw error;
      return data as Match;
    }
    const newMatch: Match = {
      id: `match-${Date.now()}`,
      tournament_id: matchData.tournament_id || DEFAULT_TOURNAMENT_ID,
      group_id: matchData.group_id || null,
      home_team_id: matchData.home_team_id || null,
      away_team_id: matchData.away_team_id || null,
      stage: matchData.stage || 'group',
      match_number: matchData.match_number || localStore.matches.length + 1,
      scheduled_at: matchData.scheduled_at || new Date().toISOString(),
      status: matchData.status || 'scheduled',
      venue: matchData.venue || 'Turf 1',
      home_score: 0,
      away_score: 0,
      winner_team_id: null,
      is_knockout: matchData.is_knockout || false,
      next_match_id: matchData.next_match_id || null,
      next_match_slot: matchData.next_match_slot || null,
      current_minute: 0,
      started_at: null,
      completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localStore.matches.push(newMatch);
    localStore.saveToStorage();
    return newMatch;
  },

  // SEQUENTIAL SINGLE-TURF FIXTURE SCHEDULER
  async generateSequentialFixtures(
    tournamentId: string,
    format: 'round_robin' | 'group_knockout' | 'straight_knockout',
    startDateTimeStr: string,
    matchDurationMinutes: number = 20,
    breakMinutes: number = 10,
    venueName: string = 'Turf 1'
  ): Promise<Match[]> {
    // Always fetch teams from Supabase when configured
    let teams: Team[];
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('teams')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('name');
      if (error) throw error;
      teams = (data ?? []) as Team[];
    } else {
      teams = localStore.teams;
    }
    if (teams.length < 2) throw new Error('Need at least 2 teams to generate fixtures');

    const fixtures: Match[] = [];
    let currentMatchNumber = 1;
    let matchTime = new Date(startDateTimeStr);
    const totalSlotMinutes = matchDurationMinutes + breakMinutes;

    if (format === 'round_robin') {
      // Round Robin pairs
      for (let i = 0; i < teams.length; i++) {
        for (let j = i + 1; j < teams.length; j++) {
          fixtures.push({
            id: `rr-${currentMatchNumber}-${Date.now()}`,
            tournament_id: tournamentId,
            group_id: null,
            home_team_id: teams[i].id,
            away_team_id: teams[j].id,
            stage: 'group',
            match_number: currentMatchNumber++,
            scheduled_at: matchTime.toISOString(),
            status: 'scheduled',
            venue: venueName,
            home_score: 0,
            away_score: 0,
            winner_team_id: null,
            is_knockout: false,
            next_match_id: null,
            next_match_slot: null,
            current_minute: 0,
            started_at: null,
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            home_team: teams[i],
            away_team: teams[j],
          });
          matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);
        }
      }
    } else if (format === 'group_knockout') {
      // 2 Groups: Group A (even indexed) and Group B (odd indexed)
      const groupA = teams.filter((_, idx) => idx % 2 === 0);
      const groupB = teams.filter((_, idx) => idx % 2 !== 0);

      // Group A fixtures
      for (let i = 0; i < groupA.length; i++) {
        for (let j = i + 1; j < groupA.length; j++) {
          fixtures.push({
            id: `ga-${currentMatchNumber}-${Date.now()}`,
            tournament_id: tournamentId,
            group_id: 'group-a',
            home_team_id: groupA[i].id,
            away_team_id: groupA[j].id,
            stage: 'group',
            match_number: currentMatchNumber++,
            scheduled_at: matchTime.toISOString(),
            status: 'scheduled',
            venue: venueName,
            home_score: 0,
            away_score: 0,
            winner_team_id: null,
            is_knockout: false,
            next_match_id: null,
            next_match_slot: null,
            current_minute: 0,
            started_at: null,
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            home_team: groupA[i],
            away_team: groupA[j],
          });
          matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);
        }
      }

      // Group B fixtures
      for (let i = 0; i < groupB.length; i++) {
        for (let j = i + 1; j < groupB.length; j++) {
          fixtures.push({
            id: `gb-${currentMatchNumber}-${Date.now()}`,
            tournament_id: tournamentId,
            group_id: 'group-b',
            home_team_id: groupB[i].id,
            away_team_id: groupB[j].id,
            stage: 'group',
            match_number: currentMatchNumber++,
            scheduled_at: matchTime.toISOString(),
            status: 'scheduled',
            venue: venueName,
            home_score: 0,
            away_score: 0,
            winner_team_id: null,
            is_knockout: false,
            next_match_id: null,
            next_match_slot: null,
            current_minute: 0,
            started_at: null,
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            home_team: groupB[i],
            away_team: groupB[j],
          });
          matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);
        }
      }

      // Knockout Final Match placeholder
      const finalMatchId = `final-${Date.now()}`;
      const finalMatch: Match = {
        id: finalMatchId,
        tournament_id: tournamentId,
        group_id: null,
        home_team_id: null,
        away_team_id: null,
        stage: 'final',
        match_number: currentMatchNumber + 2,
        scheduled_at: new Date(matchTime.getTime() + totalSlotMinutes * 2 * 60000).toISOString(),
        status: 'scheduled',
        venue: venueName,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        is_knockout: true,
        next_match_id: null,
        next_match_slot: null,
        current_minute: 0,
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      // Semi-Final 1 (Winner A vs Runner-up B)
      const semi1: Match = {
        id: `sf1-${Date.now()}`,
        tournament_id: tournamentId,
        group_id: null,
        home_team_id: groupA[0]?.id || null,
        away_team_id: groupB[1]?.id || null,
        stage: 'semi_final',
        match_number: currentMatchNumber++,
        scheduled_at: matchTime.toISOString(),
        status: 'scheduled',
        venue: venueName,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        is_knockout: true,
        next_match_id: finalMatchId,
        next_match_slot: 'home',
        current_minute: 0,
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        home_team: groupA[0],
        away_team: groupB[1],
      };
      matchTime = new Date(matchTime.getTime() + totalSlotMinutes * 60000);

      // Semi-Final 2 (Winner B vs Runner-up A)
      const semi2: Match = {
        id: `sf2-${Date.now()}`,
        tournament_id: tournamentId,
        group_id: null,
        home_team_id: groupB[0]?.id || null,
        away_team_id: groupA[1]?.id || null,
        stage: 'semi_final',
        match_number: currentMatchNumber++,
        scheduled_at: matchTime.toISOString(),
        status: 'scheduled',
        venue: venueName,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        is_knockout: true,
        next_match_id: finalMatchId,
        next_match_slot: 'away',
        current_minute: 0,
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        home_team: groupB[0],
        away_team: groupA[1],
      };

      fixtures.push(semi1, semi2, finalMatch);
    }

    localStore.matches = fixtures;
    localStore.saveToStorage();
    return fixtures;
  },

  async updateMatchStatus(matchId: string, status: 'scheduled' | 'live' | 'completed' | 'postponed'): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('matches')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', matchId);
      if (error) throw error;
      return;
    }
    const m = localStore.matches.find(item => item.id === matchId);
    if (m) {
      m.status = status;
      if (status === 'live' && !m.started_at) m.started_at = new Date().toISOString();
      m.updated_at = new Date().toISOString();
      localStore.saveToStorage();
    }
  },

  async updateMatchScore(matchId: string, homeScore: number, awayScore: number, currentMinute?: number): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase
        .from('matches')
        .update({
          home_score: homeScore,
          away_score: awayScore,
          current_minute: currentMinute ?? 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', matchId);
      if (error) throw error;
      return;
    }
    const m = localStore.matches.find(item => item.id === matchId);
    if (m) {
      m.home_score = homeScore;
      m.away_score = awayScore;
      if (currentMinute !== undefined) m.current_minute = currentMinute;
      m.updated_at = new Date().toISOString();
      localStore.saveToStorage();
    }
  },

  async addMatchEvent(matchId: string, event: Omit<MatchEvent, 'id' | 'created_at'>): Promise<MatchEvent> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.from('match_events').insert(event).select().single();
      if (error) throw error;
      return data as MatchEvent;
    }
    const newEvent: MatchEvent = {
      id: `me-${Date.now()}`,
      ...event,
      created_at: new Date().toISOString(),
      player: localStore.players.find(p => p.id === event.player_id),
      team: localStore.teams.find(t => t.id === event.team_id),
    };
    localStore.matchEvents.push(newEvent);

    // If goal, auto-increment match score
    const m = localStore.matches.find(item => item.id === matchId);
    if (m && (event.event_type === 'goal' || event.event_type === 'penalty_goal')) {
      if (m.home_team_id === event.team_id) {
        m.home_score += 1;
      } else if (m.away_team_id === event.team_id) {
        m.away_score += 1;
      }
    }
    localStore.saveToStorage();
    return newEvent;
  },

  // TRANSACTIONAL MATCH FINALIZATION & KNOCKOUT PROGRESSION
  async finalizeMatch(matchId: string, homeScore: number, awayScore: number, winnerTeamId?: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const { error } = await supabase.rpc('finalize_match', {
        p_match_id: matchId,
        p_home_score: homeScore,
        p_away_score: awayScore,
        p_winner_team_id: winnerTeamId || null,
      });
      if (error) throw error;
      return;
    }

    const m = localStore.matches.find(item => item.id === matchId);
    if (!m) throw new Error('Match not found');

    let winnerId = winnerTeamId;
    if (!winnerId) {
      if (homeScore > awayScore) winnerId = m.home_team_id || undefined;
      else if (awayScore > homeScore) winnerId = m.away_team_id || undefined;
    }

    m.home_score = homeScore;
    m.away_score = awayScore;
    m.winner_team_id = winnerId || null;
    m.status = 'completed';
    m.completed_at = new Date().toISOString();
    m.updated_at = new Date().toISOString();

    // Automatic Knockout advancement
    if (m.is_knockout && m.next_match_id && winnerId) {
      const nextMatch = localStore.matches.find(item => item.id === m.next_match_id);
      if (nextMatch) {
        if (m.next_match_slot === 'home') {
          nextMatch.home_team_id = winnerId;
          nextMatch.home_team = localStore.teams.find(t => t.id === winnerId);
        } else if (m.next_match_slot === 'away') {
          nextMatch.away_team_id = winnerId;
          nextMatch.away_team = localStore.teams.find(t => t.id === winnerId);
        }
        nextMatch.updated_at = new Date().toISOString();
      }
    }

    localStore.saveToStorage();
  },

  // 6. STANDINGS CALCULATION (CONFIGURABLE RULES: PTS, GD, GS)
  async getStandings(tournamentId: string): Promise<StandingsRow[]> {
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase
        .from('tournament_standings_view')
        .select('*')
        .eq('tournament_id', tournamentId);
      if (error) throw error;
      return (data ?? []) as StandingsRow[];
    }

    // Dynamic calculation from completed group matches
    const completedMatches = localStore.matches.filter(
      m => m.tournament_id === tournamentId && m.status === 'completed' && m.stage === 'group'
    );

    const standingsMap = new Map<string, StandingsRow>();

    // Initialize map with all teams
    localStore.teams.forEach(team => {
      standingsMap.set(team.id, {
        tournament_id: tournamentId,
        group_id: null,
        group_name: null,
        team_id: team.id,
        team_name: team.name,
        team_logo: team.logo_url,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goals_for: 0,
        goals_against: 0,
        goal_difference: 0,
        points: 0,
      });
    });

    const ptsWin = localStore.settings.points_win ?? 3;
    const ptsDraw = localStore.settings.points_draw ?? 1;
    const ptsLoss = localStore.settings.points_loss ?? 0;

    completedMatches.forEach(match => {
      const home = match.home_team_id ? standingsMap.get(match.home_team_id) : null;
      const away = match.away_team_id ? standingsMap.get(match.away_team_id) : null;

      if (home) {
        home.played += 1;
        home.goals_for += match.home_score;
        home.goals_against += match.away_score;
        home.goal_difference = home.goals_for - home.goals_against;

        if (match.home_score > match.away_score) {
          home.won += 1;
          home.points += ptsWin;
        } else if (match.home_score === match.away_score) {
          home.drawn += 1;
          home.points += ptsDraw;
        } else {
          home.lost += 1;
          home.points += ptsLoss;
        }
      }

      if (away) {
        away.played += 1;
        away.goals_for += match.away_score;
        away.goals_against += match.home_score;
        away.goal_difference = away.goals_for - away.goals_against;

        if (match.away_score > match.home_score) {
          away.won += 1;
          away.points += ptsWin;
        } else if (match.away_score === match.home_score) {
          away.drawn += 1;
          away.points += ptsDraw;
        } else {
          away.lost += 1;
          away.points += ptsLoss;
        }
      }
    });

    return Array.from(standingsMap.values()).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.goal_difference !== a.goal_difference) return b.goal_difference - a.goal_difference;
      return b.goals_for - a.goals_for;
    });
  },

  // 7. REALTIME SUBSCRIPTION HELPERS
  subscribeAuction(tournamentId: string, onUpdate: () => void) {
    if (!isSupabaseConfigured()) {
      // Local mode: cross-tab `storage` events (reloads the store) + same-tab write events
      return subscribeLocalStore(onUpdate);
    }

    const channel = supabase
      .channel(`auction-${tournamentId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'auctions', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'bids', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'auction_players', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  subscribeLiveMatches(tournamentId: string, onUpdate: () => void) {
    if (!isSupabaseConfigured()) {
      // Local mode: cross-tab `storage` events (reloads the store) + same-tab write events
      return subscribeLocalStore(onUpdate);
    }

    const channel = supabase
      .channel(`matches-${tournamentId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches', filter: `tournament_id=eq.${tournamentId}` },
        () => onUpdate()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_events' },
        () => onUpdate()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  // Reset demo state helper
  resetDemoData() {
    localStore.resetToDefault();
  },
};
