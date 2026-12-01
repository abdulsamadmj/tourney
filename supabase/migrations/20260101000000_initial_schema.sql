-- ====================================================================
-- SEVENS FOOTBALL TOURNAMENT & LIVE AUCTION PLATFORM SCHEMA
-- ====================================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Tournament Status Enum Check
-- Lifecycle: draft -> registration -> auction -> ready -> in_progress -> completed

-- 1. TOURNAMENTS
CREATE TABLE IF NOT EXISTS public.tournaments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT,
    logo_url TEXT,
    banner_url TEXT,
    venue_name TEXT DEFAULT 'Tinker Football Arena Turf 1',
    venue_address TEXT DEFAULT '100 Stadium Road, Sports City',
    tournament_date DATE DEFAULT CURRENT_DATE,
    start_time TIME DEFAULT '09:00:00',
    end_time TIME DEFAULT '20:00:00',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'registration', 'auction', 'ready', 'in_progress', 'completed')),
    is_public BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. TOURNAMENT SETTINGS
CREATE TABLE IF NOT EXISTS public.tournament_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL UNIQUE REFERENCES public.tournaments(id) ON DELETE CASCADE,
    
    -- Team settings
    max_teams INTEGER NOT NULL DEFAULT 6 CHECK (max_teams >= 2),
    initial_registered_players_per_team INTEGER NOT NULL DEFAULT 4 CHECK (initial_registered_players_per_team >= 0),
    min_squad_size INTEGER NOT NULL DEFAULT 7 CHECK (min_squad_size >= 5),
    max_squad_size INTEGER NOT NULL DEFAULT 10 CHECK (max_squad_size >= min_squad_size),
    players_on_field INTEGER NOT NULL DEFAULT 7 CHECK (players_on_field >= 5),
    allow_edit_teams_after_auction BOOLEAN NOT NULL DEFAULT false,
    
    -- Auction settings
    token_budget_per_team INTEGER NOT NULL DEFAULT 1000 CHECK (token_budget_per_team > 0),
    min_starting_bid INTEGER NOT NULL DEFAULT 50 CHECK (min_starting_bid > 0),
    bid_increment INTEGER NOT NULL DEFAULT 10 CHECK (bid_increment > 0),
    min_player_acquisition_price INTEGER NOT NULL DEFAULT 50 CHECK (min_player_acquisition_price > 0),
    max_players_per_team_auction INTEGER NOT NULL DEFAULT 6 CHECK (max_players_per_team_auction >= 1),
    can_pass BOOLEAN NOT NULL DEFAULT true,
    nomination_by TEXT NOT NULL DEFAULT 'admin' CHECK (nomination_by IN ('admin', 'captain')),
    
    -- Match settings
    match_duration_minutes INTEGER NOT NULL DEFAULT 20 CHECK (match_duration_minutes > 0),
    half_duration_minutes INTEGER NOT NULL DEFAULT 10 CHECK (half_duration_minutes > 0),
    break_duration_minutes INTEGER NOT NULL DEFAULT 3 CHECK (break_duration_minutes >= 0),
    default_time_between_matches_minutes INTEGER NOT NULL DEFAULT 10 CHECK (default_time_between_matches_minutes >= 0),
    extra_time_enabled BOOLEAN NOT NULL DEFAULT false,
    penalties_enabled BOOLEAN NOT NULL DEFAULT true,
    
    -- Format & Standings
    format TEXT NOT NULL DEFAULT 'group_knockout' CHECK (format IN ('round_robin', 'group_knockout', 'straight_knockout')),
    num_groups INTEGER NOT NULL DEFAULT 2 CHECK (num_groups >= 1),
    teams_advancing_per_group INTEGER NOT NULL DEFAULT 2 CHECK (teams_advancing_per_group >= 1),
    points_win INTEGER NOT NULL DEFAULT 3,
    points_draw INTEGER NOT NULL DEFAULT 1,
    points_loss INTEGER NOT NULL DEFAULT 0,
    tie_breaker_rules JSONB NOT NULL DEFAULT '["points", "goal_difference", "goals_scored", "head_to_head"]'::jsonb,
    
    extra_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3. PROFILES (Extends auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    email TEXT,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'captain' CHECK (role IN ('admin', 'captain')),
    phone TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. TEAMS
CREATE TABLE IF NOT EXISTS public.teams (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    logo_url TEXT,
    primary_color TEXT NOT NULL DEFAULT '#10b981',
    secondary_color TEXT NOT NULL DEFAULT '#064e3b',
    captain_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'disqualified')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_tournament_team_name UNIQUE(tournament_id, name),
    CONSTRAINT unique_tournament_team_slug UNIQUE(tournament_id, slug)
);

-- 5. TEAM WALLETS
CREATE TABLE IF NOT EXISTS public.team_wallets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    team_id UUID NOT NULL UNIQUE REFERENCES public.teams(id) ON DELETE CASCADE,
    allocated_tokens INTEGER NOT NULL DEFAULT 1000 CHECK (allocated_tokens >= 0),
    spent_tokens INTEGER NOT NULL DEFAULT 0 CHECK (spent_tokens >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT valid_tokens_balance CHECK (spent_tokens <= allocated_tokens)
);

-- 6. TOKEN TRANSACTIONS (Auditable Ledger)
CREATE TABLE IF NOT EXISTS public.token_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    transaction_type TEXT NOT NULL CHECK (transaction_type IN ('initial_allocation', 'auction_spend', 'adjustment', 'refund')),
    amount INTEGER NOT NULL,
    reference_id UUID,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 7. PLAYERS
CREATE TABLE IF NOT EXISTS public.players (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    nickname TEXT,
    photo_url TEXT,
    position TEXT NOT NULL CHECK (position IN ('GK', 'DEF', 'MID', 'FWD', 'ALL_ROUNDER')),
    player_number INTEGER,
    rating INTEGER DEFAULT 75 CHECK (rating BETWEEN 40 AND 99),
    stats JSONB DEFAULT '{"pace": 70, "shooting": 70, "passing": 70, "defense": 70, "physical": 70}'::jsonb,
    notes TEXT,
    registration_status TEXT NOT NULL DEFAULT 'auction_pool' CHECK (registration_status IN ('pre_registered', 'auction_pool', 'withdrawn')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 8. TEAM MEMBERS (Assigned Squad)
CREATE TABLE IF NOT EXISTS public.team_members (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
    assignment_type TEXT NOT NULL DEFAULT 'auction_acquired' CHECK (assignment_type IN ('pre_registered', 'auction_acquired', 'captain', 'replacement')),
    acquisition_price INTEGER NOT NULL DEFAULT 0 CHECK (acquisition_price >= 0),
    jersey_number INTEGER,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_tournament_player UNIQUE(tournament_id, player_id)
);

-- 9. AUCTIONS (Current active session state)
CREATE TABLE IF NOT EXISTS public.auctions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL UNIQUE REFERENCES public.tournaments(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'paused', 'completed')),
    current_player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
    current_bid INTEGER NOT NULL DEFAULT 0 CHECK (current_bid >= 0),
    current_bidder_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
    bid_count INTEGER NOT NULL DEFAULT 0 CHECK (bid_count >= 0),
    timer_seconds INTEGER NOT NULL DEFAULT 30,
    timer_started_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 10. AUCTION PLAYERS (Auction catalogue & individual player auction status)
CREATE TABLE IF NOT EXISTS public.auction_players (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'in_ring', 'sold', 'unsold', 'passed')),
    starting_bid INTEGER NOT NULL DEFAULT 50 CHECK (starting_bid > 0),
    final_price INTEGER CHECK (final_price IS NULL OR final_price >= 0),
    winning_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
    auctioned_at TIMESTAMPTZ,
    CONSTRAINT unique_tournament_auction_player UNIQUE(tournament_id, player_id)
);

-- 11. BIDS (Immutable log of live bids)
CREATE TABLE IF NOT EXISTS public.bids (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    auction_id UUID NOT NULL REFERENCES public.auctions(id) ON DELETE CASCADE,
    player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    captain_user_id UUID REFERENCES public.profiles(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 12. TOURNAMENT GROUPS
CREATE TABLE IF NOT EXISTS public.tournament_groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    order_index INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT unique_tournament_group_name UNIQUE(tournament_id, name)
);

-- 13. GROUP TEAMS
CREATE TABLE IF NOT EXISTS public.group_teams (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    group_id UUID NOT NULL REFERENCES public.tournament_groups(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    CONSTRAINT unique_group_team UNIQUE(group_id, team_id)
);

-- 14. MATCHES
CREATE TABLE IF NOT EXISTS public.matches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
    group_id UUID REFERENCES public.tournament_groups(id) ON DELETE SET NULL,
    home_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
    away_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
    stage TEXT NOT NULL DEFAULT 'group' CHECK (stage IN ('group', 'quarter_final', 'semi_final', 'third_place', 'final')),
    match_number INTEGER NOT NULL,
    scheduled_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed', 'postponed', 'cancelled')),
    venue TEXT DEFAULT 'Turf 1',
    home_score INTEGER NOT NULL DEFAULT 0 CHECK (home_score >= 0),
    away_score INTEGER NOT NULL DEFAULT 0 CHECK (away_score >= 0),
    winner_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
    is_knockout BOOLEAN NOT NULL DEFAULT false,
    next_match_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
    next_match_slot TEXT CHECK (next_match_slot IN ('home', 'away')),
    current_minute INTEGER DEFAULT 0,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 15. MATCH EVENTS
CREATE TABLE IF NOT EXISTS public.match_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
    assist_player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('goal', 'yellow_card', 'red_card', 'own_goal', 'penalty_goal', 'substitution')),
    minute INTEGER NOT NULL DEFAULT 0,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 16. INDEXES FOR PERFORMANCE
CREATE INDEX IF NOT EXISTS idx_teams_tournament ON public.teams(tournament_id);
CREATE INDEX IF NOT EXISTS idx_players_tournament ON public.players(tournament_id);
CREATE INDEX IF NOT EXISTS idx_team_members_team ON public.team_members(team_id);
CREATE INDEX IF NOT EXISTS idx_team_members_player ON public.team_members(player_id);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON public.bids(auction_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bids_team ON public.bids(team_id);
CREATE INDEX IF NOT EXISTS idx_matches_tournament ON public.matches(tournament_id, match_number);
CREATE INDEX IF NOT EXISTS idx_match_events_match ON public.match_events(match_id, minute);

-- 17. STANDINGS VIEW
CREATE OR REPLACE VIEW public.tournament_standings_view AS
WITH match_records AS (
    -- Home team perspective
    SELECT 
        m.tournament_id,
        m.group_id,
        m.home_team_id AS team_id,
        1 AS played,
        CASE WHEN m.home_score > m.away_score THEN 1 ELSE 0 END AS won,
        CASE WHEN m.home_score = m.away_score THEN 1 ELSE 0 END AS drawn,
        CASE WHEN m.home_score < m.away_score THEN 1 ELSE 0 END AS lost,
        m.home_score AS goals_for,
        m.away_score AS goals_against,
        CASE 
            WHEN m.home_score > m.away_score THEN COALESCE(s.points_win, 3)
            WHEN m.home_score = m.away_score THEN COALESCE(s.points_draw, 1)
            ELSE COALESCE(s.points_loss, 0)
        END AS points
    FROM public.matches m
    JOIN public.tournament_settings s ON s.tournament_id = m.tournament_id
    WHERE m.status = 'completed' AND m.home_team_id IS NOT NULL AND m.away_team_id IS NOT NULL AND m.stage = 'group'
    
    UNION ALL
    
    -- Away team perspective
    SELECT 
        m.tournament_id,
        m.group_id,
        m.away_team_id AS team_id,
        1 AS played,
        CASE WHEN m.away_score > m.home_score THEN 1 ELSE 0 END AS won,
        CASE WHEN m.away_score = m.home_score THEN 1 ELSE 0 END AS drawn,
        CASE WHEN m.away_score < m.home_score THEN 1 ELSE 0 END AS lost,
        m.away_score AS goals_for,
        m.home_score AS goals_against,
        CASE 
            WHEN m.away_score > m.home_score THEN COALESCE(s.points_win, 3)
            WHEN m.away_score = m.home_score THEN COALESCE(s.points_draw, 1)
            ELSE COALESCE(s.points_loss, 0)
        END AS points
    FROM public.matches m
    JOIN public.tournament_settings s ON s.tournament_id = m.tournament_id
    WHERE m.status = 'completed' AND m.home_team_id IS NOT NULL AND m.away_team_id IS NOT NULL AND m.stage = 'group'
)
SELECT 
    t.tournament_id,
    gt.group_id,
    g.name AS group_name,
    t.id AS team_id,
    t.name AS team_name,
    t.logo_url AS team_logo,
    COALESCE(SUM(mr.played), 0)::INTEGER AS played,
    COALESCE(SUM(mr.won), 0)::INTEGER AS won,
    COALESCE(SUM(mr.drawn), 0)::INTEGER AS drawn,
    COALESCE(SUM(mr.lost), 0)::INTEGER AS lost,
    COALESCE(SUM(mr.goals_for), 0)::INTEGER AS goals_for,
    COALESCE(SUM(mr.goals_against), 0)::INTEGER AS goals_against,
    (COALESCE(SUM(mr.goals_for), 0) - COALESCE(SUM(mr.goals_against), 0))::INTEGER AS goal_difference,
    COALESCE(SUM(mr.points), 0)::INTEGER AS points
FROM public.teams t
LEFT JOIN public.group_teams gt ON gt.team_id = t.id
LEFT JOIN public.tournament_groups g ON g.id = gt.group_id
LEFT JOIN match_records mr ON mr.team_id = t.id
GROUP BY t.tournament_id, gt.group_id, g.name, t.id, t.name, t.logo_url
ORDER BY points DESC, goal_difference DESC, goals_for DESC;
