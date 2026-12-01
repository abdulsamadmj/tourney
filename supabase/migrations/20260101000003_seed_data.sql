-- ====================================================================
-- SEED DATA: SUPER 7s CHAMPIONS CUP 2026
-- ====================================================================

DO $$
DECLARE
    v_tourn_id UUID := 'a0000000-0000-0000-0000-000000000001'::UUID;
    v_team1_id UUID := 'b0000000-0000-0000-0000-000000000001'::UUID;
    v_team2_id UUID := 'b0000000-0000-0000-0000-000000000002'::UUID;
    v_team3_id UUID := 'b0000000-0000-0000-0000-000000000003'::UUID;
    v_team4_id UUID := 'b0000000-0000-0000-0000-000000000004'::UUID;
    v_team5_id UUID := 'b0000000-0000-0000-0000-000000000005'::UUID;
    v_team6_id UUID := 'b0000000-0000-0000-0000-000000000006'::UUID;
    
    v_grp_a_id UUID := 'c0000000-0000-0000-0000-000000000001'::UUID;
    v_grp_b_id UUID := 'c0000000-0000-0000-0000-000000000002'::UUID;
    
    v_p_id UUID;
    v_match_id UUID;
BEGIN
    -- 1. Create Tournament
    INSERT INTO public.tournaments (
        id, name, slug, description, venue_name, venue_address,
        tournament_date, start_time, end_time, status, is_public
    ) VALUES (
        v_tourn_id,
        'Super 7s Champions Cup 2026',
        'super-7s-champions-cup-2026',
        'The premier 1-day single-turf football tournament and live player auction.',
        'Metropolis Arena Turf 1',
        '45 Olympic Way, Sports District',
        CURRENT_DATE,
        '09:00:00',
        '20:00:00',
        'auction',
        true
    ) ON CONFLICT (id) DO NOTHING;

    -- 2. Tournament Settings
    INSERT INTO public.tournament_settings (
        tournament_id, max_teams, initial_registered_players_per_team, min_squad_size, max_squad_size,
        players_on_field, token_budget_per_team, min_starting_bid, bid_increment,
        max_players_per_team_auction, match_duration_minutes, half_duration_minutes,
        break_duration_minutes, default_time_between_matches_minutes, format, num_groups,
        teams_advancing_per_group, points_win, points_draw, points_loss
    ) VALUES (
        v_tourn_id, 6, 4, 7, 10,
        7, 1000, 50, 10,
        6, 20, 10,
        3, 10, 'group_knockout', 2,
        2, 3, 1, 0
    ) ON CONFLICT (tournament_id) DO NOTHING;

    -- 3. Create Teams
    INSERT INTO public.teams (id, tournament_id, name, slug, primary_color, secondary_color, status) VALUES
    (v_team1_id, v_tourn_id, 'Neon Strikers FC', 'neon-strikers-fc', '#10b981', '#064e3b', 'active'),
    (v_team2_id, v_tourn_id, 'Red Titans SC', 'red-titans-sc', '#ef4444', '#7f1d1d', 'active'),
    (v_team3_id, v_tourn_id, 'Blue Thunder', 'blue-thunder', '#06b6d4', '#164e63', 'active'),
    (v_team4_id, v_tourn_id, 'Golden Hawks', 'golden-hawks', '#f59e0b', '#78350f', 'active'),
    (v_team5_id, v_tourn_id, 'Shadow Wolves', 'shadow-wolves', '#8b5cf6', '#4c1d95', 'active'),
    (v_team6_id, v_tourn_id, 'Apex Predators', 'apex-predators', '#f97316', '#7c2d12', 'active')
    ON CONFLICT (id) DO NOTHING;

    -- 4. Create Team Wallets
    INSERT INTO public.team_wallets (tournament_id, team_id, allocated_tokens, spent_tokens) VALUES
    (v_tourn_id, v_team1_id, 1000, 0),
    (v_tourn_id, v_team2_id, 1000, 0),
    (v_tourn_id, v_team3_id, 1000, 0),
    (v_tourn_id, v_team4_id, 1000, 0),
    (v_tourn_id, v_team5_id, 1000, 0),
    (v_tourn_id, v_team6_id, 1000, 0)
    ON CONFLICT (team_id) DO NOTHING;

    -- 5. Groups & Group Memberships
    INSERT INTO public.tournament_groups (id, tournament_id, name, order_index) VALUES
    (v_grp_a_id, v_tourn_id, 'Group A', 1),
    (v_grp_b_id, v_tourn_id, 'Group B', 2)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.group_teams (group_id, team_id) VALUES
    (v_grp_a_id, v_team1_id),
    (v_grp_a_id, v_team2_id),
    (v_grp_a_id, v_team3_id),
    (v_grp_b_id, v_team4_id),
    (v_grp_b_id, v_team5_id),
    (v_grp_b_id, v_team6_id)
    ON CONFLICT (group_id, team_id) DO NOTHING;

    -- 6. Initialize Auction Session
    INSERT INTO public.auctions (
        tournament_id, status, current_bid, bid_count, timer_seconds
    ) VALUES (
        v_tourn_id, 'active', 0, 0, 30
    ) ON CONFLICT (tournament_id) DO NOTHING;

    -- 7. Insert Star Auction Players
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, stats, registration_status) VALUES
    ('d0000000-0000-0000-0000-000000000001'::UUID, v_tourn_id, 'Marcus Vance', 'The Bullet', 'FWD', 9, 88, '{"pace": 92, "shooting": 87, "passing": 75, "defense": 45, "physical": 82}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000002'::UUID, v_tourn_id, 'Lucas Silva', 'El Mago', 'MID', 10, 89, '{"pace": 80, "shooting": 82, "passing": 93, "defense": 65, "physical": 74}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000003'::UUID, v_tourn_id, 'Tariq Al-Mansoor', 'The Wall', 'DEF', 4, 86, '{"pace": 76, "shooting": 55, "passing": 79, "defense": 91, "physical": 88}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000004'::UUID, v_tourn_id, 'Dmitri Petrov', 'Spider', 'GK', 1, 87, '{"pace": 68, "shooting": 30, "passing": 72, "defense": 90, "physical": 84}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000005'::UUID, v_tourn_id, 'Mateo Rossi', 'Dynamo', 'ALL_ROUNDER', 8, 85, '{"pace": 84, "shooting": 80, "passing": 84, "defense": 81, "physical": 83}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000006'::UUID, v_tourn_id, 'Kofi Mensah', 'Flash', 'FWD', 7, 84, '{"pace": 94, "shooting": 81, "passing": 72, "defense": 40, "physical": 76}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000007'::UUID, v_tourn_id, 'Alejandro Gomez', 'Tank', 'DEF', 5, 83, '{"pace": 72, "shooting": 60, "passing": 74, "defense": 87, "physical": 90}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000008'::UUID, v_tourn_id, 'Siddharth Rao', 'Maestro', 'MID', 6, 82, '{"pace": 78, "shooting": 76, "passing": 86, "defense": 75, "physical": 72}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000009'::UUID, v_tourn_id, 'Hugo Laurent', 'Safehands', 'GK', 13, 83, '{"pace": 64, "shooting": 25, "passing": 70, "defense": 85, "physical": 82}', 'auction_pool'),
    ('d0000000-0000-0000-0000-000000000010'::UUID, v_tourn_id, 'Zayn Sterling', 'Sniper', 'FWD', 11, 81, '{"pace": 86, "shooting": 85, "passing": 70, "defense": 38, "physical": 71}', 'auction_pool')
    ON CONFLICT (id) DO NOTHING;

    -- 8. Auction Players Entry
    INSERT INTO public.auction_players (tournament_id, player_id, order_index, status, starting_bid) VALUES
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000001'::UUID, 1, 'in_ring', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000002'::UUID, 2, 'upcoming', 60),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000003'::UUID, 3, 'upcoming', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000004'::UUID, 4, 'upcoming', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000005'::UUID, 5, 'upcoming', 60),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000006'::UUID, 6, 'upcoming', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000007'::UUID, 7, 'upcoming', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000008'::UUID, 8, 'upcoming', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000009'::UUID, 9, 'upcoming', 50),
    (v_tourn_id, 'd0000000-0000-0000-0000-000000000010'::UUID, 10, 'upcoming', 50)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- Set active player in auction ring
    UPDATE public.auctions 
    SET current_player_id = 'd0000000-0000-0000-0000-000000000001'::UUID, current_bid = 50, timer_started_at = now()
    WHERE tournament_id = v_tourn_id;

    -- 9. Insert 4 Pre-registered players for each of the 6 teams
    -- Neon Strikers
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, registration_status) VALUES
    ('e0000000-0000-0000-0001-000000000001'::UUID, v_tourn_id, 'Aiden Walker', 'Captain Aiden', 'FWD', 9, 85, 'pre_registered'),
    ('e0000000-0000-0000-0001-000000000002'::UUID, v_tourn_id, 'Liam Cooper', 'Coop', 'MID', 8, 80, 'pre_registered'),
    ('e0000000-0000-0000-0001-000000000003'::UUID, v_tourn_id, 'Noah Miller', 'Shield', 'DEF', 3, 81, 'pre_registered'),
    ('e0000000-0000-0000-0001-000000000004'::UUID, v_tourn_id, 'Ethan Davis', 'Gloves', 'GK', 1, 79, 'pre_registered')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, jersey_number) VALUES
    (v_tourn_id, v_team1_id, 'e0000000-0000-0000-0001-000000000001'::UUID, 'pre_registered', 9),
    (v_tourn_id, v_team1_id, 'e0000000-0000-0000-0001-000000000002'::UUID, 'pre_registered', 8),
    (v_tourn_id, v_team1_id, 'e0000000-0000-0000-0001-000000000003'::UUID, 'pre_registered', 3),
    (v_tourn_id, v_team1_id, 'e0000000-0000-0000-0001-000000000004'::UUID, 'pre_registered', 1)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- Red Titans
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, registration_status) VALUES
    ('e0000000-0000-0000-0002-000000000001'::UUID, v_tourn_id, 'Vikram Seth', 'Captain Vik', 'FWD', 10, 86, 'pre_registered'),
    ('e0000000-0000-0000-0002-000000000002'::UUID, v_tourn_id, 'Rohan Mehra', 'Engine', 'MID', 7, 82, 'pre_registered'),
    ('e0000000-0000-0000-0002-000000000003'::UUID, v_tourn_id, 'Dev Patel', 'Anchor', 'DEF', 5, 80, 'pre_registered'),
    ('e0000000-0000-0000-0002-000000000004'::UUID, v_tourn_id, 'Samir Khan', 'Iron', 'GK', 1, 80, 'pre_registered')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, jersey_number) VALUES
    (v_tourn_id, v_team2_id, 'e0000000-0000-0000-0002-000000000001'::UUID, 'pre_registered', 10),
    (v_tourn_id, v_team2_id, 'e0000000-0000-0000-0002-000000000002'::UUID, 'pre_registered', 7),
    (v_tourn_id, v_team2_id, 'e0000000-0000-0000-0002-000000000003'::UUID, 'pre_registered', 5),
    (v_tourn_id, v_team2_id, 'e0000000-0000-0000-0002-000000000004'::UUID, 'pre_registered', 1)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- Blue Thunder
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, registration_status) VALUES
    ('e0000000-0000-0000-0003-000000000001'::UUID, v_tourn_id, 'Carlos Ramos', 'Captain Carlos', 'FWD', 9, 84, 'pre_registered'),
    ('e0000000-0000-0000-0003-000000000002'::UUID, v_tourn_id, 'Diego Torres', 'Dribbler', 'MID', 11, 83, 'pre_registered'),
    ('e0000000-0000-0000-0003-000000000003'::UUID, v_tourn_id, 'Javier Perez', 'Pillar', 'DEF', 2, 78, 'pre_registered'),
    ('e0000000-0000-0000-0003-000000000004'::UUID, v_tourn_id, 'Sergio Ortiz', 'Guardian', 'GK', 1, 79, 'pre_registered')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, jersey_number) VALUES
    (v_tourn_id, v_team3_id, 'e0000000-0000-0000-0003-000000000001'::UUID, 'pre_registered', 9),
    (v_tourn_id, v_team3_id, 'e0000000-0000-0000-0003-000000000002'::UUID, 'pre_registered', 11),
    (v_tourn_id, v_team3_id, 'e0000000-0000-0000-0003-000000000003'::UUID, 'pre_registered', 2),
    (v_tourn_id, v_team3_id, 'e0000000-0000-0000-0003-000000000004'::UUID, 'pre_registered', 1)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- Golden Hawks
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, registration_status) VALUES
    ('e0000000-0000-0000-0004-000000000001'::UUID, v_tourn_id, 'Oliver Queen', 'Captain Ollie', 'MID', 8, 86, 'pre_registered'),
    ('e0000000-0000-0000-0004-000000000002'::UUID, v_tourn_id, 'Harry Kane Jr', 'Striker', 'FWD', 9, 85, 'pre_registered'),
    ('e0000000-0000-0000-0004-000000000003'::UUID, v_tourn_id, 'Ben White', 'Roc', 'DEF', 4, 79, 'pre_registered'),
    ('e0000000-0000-0000-0004-000000000004'::UUID, v_tourn_id, 'Jordan Pick', 'Goalie', 'GK', 1, 81, 'pre_registered')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, jersey_number) VALUES
    (v_tourn_id, v_team4_id, 'e0000000-0000-0000-0004-000000000001'::UUID, 'pre_registered', 8),
    (v_tourn_id, v_team4_id, 'e0000000-0000-0000-0004-000000000002'::UUID, 'pre_registered', 9),
    (v_tourn_id, v_team4_id, 'e0000000-0000-0000-0004-000000000003'::UUID, 'pre_registered', 4),
    (v_tourn_id, v_team4_id, 'e0000000-0000-0000-0004-000000000004'::UUID, 'pre_registered', 1)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- Shadow Wolves
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, registration_status) VALUES
    ('e0000000-0000-0000-0005-000000000001'::UUID, v_tourn_id, 'Daisuke Sato', 'Captain Sato', 'MID', 10, 85, 'pre_registered'),
    ('e0000000-0000-0000-0005-000000000002'::UUID, v_tourn_id, 'Kenji Tanaka', 'Ninja', 'FWD', 7, 82, 'pre_registered'),
    ('e0000000-0000-0000-0005-000000000003'::UUID, v_tourn_id, 'Hiroshi Abe', 'Mountain', 'DEF', 3, 81, 'pre_registered'),
    ('e0000000-0000-0000-0005-000000000004'::UUID, v_tourn_id, 'Ren Suzuki', 'Cat', 'GK', 1, 79, 'pre_registered')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, jersey_number) VALUES
    (v_tourn_id, v_team5_id, 'e0000000-0000-0000-0005-000000000001'::UUID, 'pre_registered', 10),
    (v_tourn_id, v_team5_id, 'e0000000-0000-0000-0005-000000000002'::UUID, 'pre_registered', 7),
    (v_tourn_id, v_team5_id, 'e0000000-0000-0000-0005-000000000003'::UUID, 'pre_registered', 3),
    (v_tourn_id, v_team5_id, 'e0000000-0000-0000-0005-000000000004'::UUID, 'pre_registered', 1)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- Apex Predators
    INSERT INTO public.players (id, tournament_id, full_name, nickname, position, player_number, rating, registration_status) VALUES
    ('e0000000-0000-0000-0006-000000000001'::UUID, v_tourn_id, 'Maximiliano Diaz', 'Captain Max', 'FWD', 9, 87, 'pre_registered'),
    ('e0000000-0000-0000-0006-000000000002'::UUID, v_tourn_id, 'Bruno Fernandes Jr', 'Playmaker', 'MID', 8, 83, 'pre_registered'),
    ('e0000000-0000-0000-0006-000000000003'::UUID, v_tourn_id, 'Thiago Silva Jr', 'Commander', 'DEF', 4, 82, 'pre_registered'),
    ('e0000000-0000-0000-0006-000000000004'::UUID, v_tourn_id, 'Jan Oblak Jr', 'Shield', 'GK', 1, 80, 'pre_registered')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, jersey_number) VALUES
    (v_tourn_id, v_team6_id, 'e0000000-0000-0000-0006-000000000001'::UUID, 'pre_registered', 9),
    (v_tourn_id, v_team6_id, 'e0000000-0000-0000-0006-000000000002'::UUID, 'pre_registered', 8),
    (v_tourn_id, v_team6_id, 'e0000000-0000-0000-0006-000000000003'::UUID, 'pre_registered', 4),
    (v_tourn_id, v_team6_id, 'e0000000-0000-0000-0006-000000000004'::UUID, 'pre_registered', 1)
    ON CONFLICT (tournament_id, player_id) DO NOTHING;

    -- 10. Generate Sequential Single-Turf Fixtures
    -- Match 1: Group A - Neon Strikers vs Red Titans (10:00)
    INSERT INTO public.matches (
        id, tournament_id, group_id, home_team_id, away_team_id, stage,
        match_number, scheduled_at, status, venue, home_score, away_score, is_knockout
    ) VALUES (
        'f0000000-0000-0000-0000-000000000001'::UUID, v_tourn_id, v_grp_a_id,
        v_team1_id, v_team2_id, 'group', 1,
        CURRENT_DATE + TIME '10:00:00', 'completed', 'Turf 1', 3, 2, false
    ) ON CONFLICT (id) DO NOTHING;

    -- Goal events for Match 1
    INSERT INTO public.match_events (match_id, team_id, player_id, event_type, minute, description) VALUES
    ('f0000000-0000-0000-0000-000000000001'::UUID, v_team1_id, 'e0000000-0000-0000-0001-000000000001'::UUID, 'goal', 5, 'Curling finish into top right corner'),
    ('f0000000-0000-0000-0000-000000000001'::UUID, v_team2_id, 'e0000000-0000-0000-0002-000000000001'::UUID, 'goal', 9, 'Header from corner kick'),
    ('f0000000-0000-0000-0000-000000000001'::UUID, v_team1_id, 'e0000000-0000-0000-0001-000000000002'::UUID, 'goal', 14, 'Low drive from outside the penalty area'),
    ('f0000000-0000-0000-0000-000000000001'::UUID, v_team2_id, 'e0000000-0000-0000-0002-000000000002'::UUID, 'goal', 17, 'Rebound tap-in'),
    ('f0000000-0000-0000-0000-000000000001'::UUID, v_team1_id, 'e0000000-0000-0000-0001-000000000001'::UUID, 'goal', 19, 'Winning goal on counter-attack')
    ON CONFLICT DO NOTHING;

    -- Match 2: Group B - Golden Hawks vs Shadow Wolves (10:30) (Live)
    INSERT INTO public.matches (
        id, tournament_id, group_id, home_team_id, away_team_id, stage,
        match_number, scheduled_at, status, venue, home_score, away_score, is_knockout, current_minute
    ) VALUES (
        'f0000000-0000-0000-0000-000000000002'::UUID, v_tourn_id, v_grp_b_id,
        v_team4_id, v_team5_id, 'group', 2,
        CURRENT_DATE + TIME '10:30:00', 'live', 'Turf 1', 1, 1, false, 12
    ) ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.match_events (match_id, team_id, player_id, event_type, minute, description) VALUES
    ('f0000000-0000-0000-0000-000000000002'::UUID, v_team4_id, 'e0000000-0000-0000-0004-000000000002'::UUID, 'goal', 4, 'Left foot blast inside near post'),
    ('f0000000-0000-0000-0000-000000000002'::UUID, v_team5_id, 'e0000000-0000-0000-0005-000000000001'::UUID, 'goal', 10, 'Direct free kick goal')
    ON CONFLICT DO NOTHING;

    -- Match 3: Group A - Blue Thunder vs Neon Strikers (11:00)
    INSERT INTO public.matches (
        id, tournament_id, group_id, home_team_id, away_team_id, stage,
        match_number, scheduled_at, status, venue, home_score, away_score, is_knockout
    ) VALUES (
        'f0000000-0000-0000-0000-000000000003'::UUID, v_tourn_id, v_grp_a_id,
        v_team3_id, v_team1_id, 'group', 3,
        CURRENT_DATE + TIME '11:00:00', 'scheduled', 'Turf 1', 0, 0, false
    ) ON CONFLICT (id) DO NOTHING;

    -- Match 4: Group B - Apex Predators vs Golden Hawks (11:30)
    INSERT INTO public.matches (
        id, tournament_id, group_id, home_team_id, away_team_id, stage,
        match_number, scheduled_at, status, venue, home_score, away_score, is_knockout
    ) VALUES (
        'f0000000-0000-0000-0000-000000000004'::UUID, v_tourn_id, v_grp_b_id,
        v_team6_id, v_team4_id, 'group', 4,
        CURRENT_DATE + TIME '11:30:00', 'scheduled', 'Turf 1', 0, 0, false
    ) ON CONFLICT (id) DO NOTHING;

    -- Match 5: Group A - Red Titans vs Blue Thunder (12:00)
    INSERT INTO public.matches (
        id, tournament_id, group_id, home_team_id, away_team_id, stage,
        match_number, scheduled_at, status, venue, home_score, away_score, is_knockout
    ) VALUES (
        'f0000000-0000-0000-0000-000000000005'::UUID, v_tourn_id, v_grp_a_id,
        v_team2_id, v_team3_id, 'group', 5,
        CURRENT_DATE + TIME '12:00:00', 'scheduled', 'Turf 1', 0, 0, false
    ) ON CONFLICT (id) DO NOTHING;

    -- Match 6: Group B - Shadow Wolves vs Apex Predators (12:30)
    INSERT INTO public.matches (
        id, tournament_id, group_id, home_team_id, away_team_id, stage,
        match_number, scheduled_at, status, venue, home_score, away_score, is_knockout
    ) VALUES (
        'f0000000-0000-0000-0000-000000000006'::UUID, v_tourn_id, v_grp_b_id,
        v_team5_id, v_team6_id, 'group', 6,
        CURRENT_DATE + TIME '12:30:00', 'scheduled', 'Turf 1', 0, 0, false
    ) ON CONFLICT (id) DO NOTHING;

    -- Knockout Final: (15:00)
    INSERT INTO public.matches (
        id, tournament_id, stage, match_number, scheduled_at, status, venue, is_knockout
    ) VALUES (
        'f0000000-0000-0000-0000-000000000009'::UUID, v_tourn_id, 'final', 9,
        CURRENT_DATE + TIME '15:00:00', 'scheduled', 'Turf 1', true
    ) ON CONFLICT (id) DO NOTHING;

    -- Semi-Final 1 (13:30) -> advances winner to Final (Home slot)
    INSERT INTO public.matches (
        id, tournament_id, stage, match_number, scheduled_at, status, venue, is_knockout,
        next_match_id, next_match_slot
    ) VALUES (
        'f0000000-0000-0000-0000-000000000007'::UUID, v_tourn_id, 'semi_final', 7,
        CURRENT_DATE + TIME '13:30:00', 'scheduled', 'Turf 1', true,
        'f0000000-0000-0000-0000-000000000009'::UUID, 'home'
    ) ON CONFLICT (id) DO NOTHING;

    -- Semi-Final 2 (14:00) -> advances winner to Final (Away slot)
    INSERT INTO public.matches (
        id, tournament_id, stage, match_number, scheduled_at, status, venue, is_knockout,
        next_match_id, next_match_slot
    ) VALUES (
        'f0000000-0000-0000-0000-000000000008'::UUID, v_tourn_id, 'semi_final', 8,
        CURRENT_DATE + TIME '14:00:00', 'scheduled', 'Turf 1', true,
        'f0000000-0000-0000-0000-000000000009'::UUID, 'away'
    ) ON CONFLICT (id) DO NOTHING;

END $$;
