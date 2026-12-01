-- ====================================================================
-- TRANSACTIONAL RPC FUNCTIONS (SECURE SERVER-SIDE LOGIC)
-- ====================================================================

-- 1. FUNCTION: place_bid
-- Atomic, race-condition protected bidding with FOR UPDATE row locks.
CREATE OR REPLACE FUNCTION public.place_bid(
    p_tournament_id UUID,
    p_player_id UUID,
    p_team_id UUID,
    p_amount INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_auction RECORD;
    v_auction_player RECORD;
    v_wallet RECORD;
    v_settings RECORD;
    v_caller_profile RECORD;
    v_caller_id UUID;
    v_team RECORD;
    v_current_squad_count INTEGER;
    v_auction_acquired_count INTEGER;
    v_min_increment INTEGER;
    v_required_bid INTEGER;
    v_new_bid_id UUID;
BEGIN
    v_caller_id := auth.uid();
    
    -- Check caller profile
    SELECT * INTO v_caller_profile FROM public.profiles WHERE id = v_caller_id;
    IF v_caller_profile IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: user profile not found';
    END IF;

    -- Fetch team and verify ownership if caller is captain
    SELECT * INTO v_team FROM public.teams WHERE id = p_team_id AND tournament_id = p_tournament_id;
    IF v_team IS NULL THEN
        RAISE EXCEPTION 'Team does not belong to this tournament';
    END IF;

    IF v_caller_profile.role = 'captain' AND v_team.captain_user_id != v_caller_id THEN
        RAISE EXCEPTION 'Unauthorized: you are not the captain of this team';
    END IF;

    -- Fetch tournament settings
    SELECT * INTO v_settings FROM public.tournament_settings WHERE tournament_id = p_tournament_id;
    IF v_settings IS NULL THEN
        RAISE EXCEPTION 'Tournament settings not found';
    END IF;

    -- Lock the auction record
    SELECT * INTO v_auction 
    FROM public.auctions 
    WHERE tournament_id = p_tournament_id 
    FOR UPDATE;

    IF v_auction IS NULL THEN
        RAISE EXCEPTION 'Auction session not found';
    END IF;

    IF v_auction.status != 'active' THEN
        RAISE EXCEPTION 'Auction is not currently active (status: %)', v_auction.status;
    END IF;

    IF v_auction.current_player_id IS NULL OR v_auction.current_player_id != p_player_id THEN
        RAISE EXCEPTION 'This player is not currently in the auction ring';
    END IF;

    -- Lock the auction_player record
    SELECT * INTO v_auction_player
    FROM public.auction_players
    WHERE tournament_id = p_tournament_id AND player_id = p_player_id
    FOR UPDATE;

    IF v_auction_player.status != 'in_ring' THEN
        RAISE EXCEPTION 'Player status is not in_ring';
    END IF;

    -- Check if team is already the highest bidder
    IF v_auction.current_bidder_team_id = p_team_id THEN
        RAISE EXCEPTION 'Your team already holds the highest bid';
    END IF;

    -- Calculate required minimum bid
    v_min_increment := COALESCE(v_settings.bid_increment, 10);
    IF v_auction.current_bidder_team_id IS NULL THEN
        -- First bid must meet starting bid
        v_required_bid := COALESCE(v_auction.current_bid, v_settings.min_starting_bid);
    ELSE
        v_required_bid := v_auction.current_bid + v_min_increment;
    END IF;

    IF p_amount < v_required_bid THEN
        RAISE EXCEPTION 'Bid amount (%) is below required minimum bid (%)', p_amount, v_required_bid;
    END IF;

    -- Lock the team wallet
    SELECT * INTO v_wallet
    FROM public.team_wallets
    WHERE team_id = p_team_id
    FOR UPDATE;

    IF v_wallet IS NULL THEN
        RAISE EXCEPTION 'Team wallet not found';
    END IF;

    -- Check available tokens
    IF (v_wallet.allocated_tokens - v_wallet.spent_tokens) < p_amount THEN
        RAISE EXCEPTION 'Insufficient token balance. Available: %, Bid: %', 
            (v_wallet.allocated_tokens - v_wallet.spent_tokens), p_amount;
    END IF;

    -- Check squad size constraint
    SELECT COUNT(*) INTO v_current_squad_count 
    FROM public.team_members 
    WHERE team_id = p_team_id;

    IF v_current_squad_count >= v_settings.max_squad_size THEN
        RAISE EXCEPTION 'Team squad is full (maximum: % players)', v_settings.max_squad_size;
    END IF;

    -- Check auction acquired limit
    SELECT COUNT(*) INTO v_auction_acquired_count
    FROM public.team_members
    WHERE team_id = p_team_id AND assignment_type = 'auction_acquired';

    IF v_auction_acquired_count >= v_settings.max_players_per_team_auction THEN
        RAISE EXCEPTION 'Team has reached maximum auction acquisition limit (%)', v_settings.max_players_per_team_auction;
    END IF;

    -- Insert bid into immutable log
    INSERT INTO public.bids (
        tournament_id,
        auction_id,
        player_id,
        team_id,
        captain_user_id,
        amount
    ) VALUES (
        p_tournament_id,
        v_auction.id,
        p_player_id,
        p_team_id,
        v_caller_id,
        p_amount
    ) RETURNING id INTO v_new_bid_id;

    -- Update auction session state
    UPDATE public.auctions
    SET 
        current_bid = p_amount,
        current_bidder_team_id = p_team_id,
        bid_count = bid_count + 1,
        timer_started_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_auction.id;

    RETURN jsonb_build_object(
        'success', true,
        'bid_id', v_new_bid_id,
        'amount', p_amount,
        'team_id', p_team_id,
        'team_name', v_team.name,
        'player_id', p_player_id
    );
END;
$$;

-- 2. FUNCTION: sell_player
-- Atomically confirms winning bid, deducts tokens, records transaction, assigns player to squad
CREATE OR REPLACE FUNCTION public.sell_player(
    p_tournament_id UUID,
    p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_auction RECORD;
    v_auction_player RECORD;
    v_player RECORD;
    v_winning_team RECORD;
    v_winning_amount INTEGER;
    v_wallet RECORD;
BEGIN
    -- Verify admin role
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND role = 'admin'
    ) THEN
        RAISE EXCEPTION 'Unauthorized: only admins can finalize a player sale';
    END IF;

    -- Lock auction
    SELECT * INTO v_auction
    FROM public.auctions
    WHERE tournament_id = p_tournament_id
    FOR UPDATE;

    IF v_auction IS NULL OR v_auction.current_player_id != p_player_id THEN
        RAISE EXCEPTION 'Player is not the current active auction player';
    END IF;

    IF v_auction.current_bidder_team_id IS NULL THEN
        RAISE EXCEPTION 'No bids have been placed for this player. Use mark_player_unsold instead.';
    END IF;

    v_winning_amount := v_auction.current_bid;

    -- Lock winning team wallet
    SELECT * INTO v_wallet
    FROM public.team_wallets
    WHERE team_id = v_auction.current_bidder_team_id
    FOR UPDATE;

    IF (v_wallet.allocated_tokens - v_wallet.spent_tokens) < v_winning_amount THEN
        RAISE EXCEPTION 'Team does not have enough tokens to finalize this purchase';
    END IF;

    -- Fetch details
    SELECT * INTO v_player FROM public.players WHERE id = p_player_id;
    SELECT * INTO v_winning_team FROM public.teams WHERE id = v_auction.current_bidder_team_id;

    -- 1. Deduct tokens from wallet
    UPDATE public.team_wallets
    SET 
        spent_tokens = spent_tokens + v_winning_amount,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_wallet.id;

    -- 2. Create token ledger transaction
    INSERT INTO public.token_transactions (
        tournament_id,
        team_id,
        transaction_type,
        amount,
        reference_id,
        description
    ) VALUES (
        p_tournament_id,
        v_winning_team.id,
        'auction_spend',
        v_winning_amount,
        p_player_id,
        'Acquired ' || v_player.full_name || ' in live auction'
    );

    -- 3. Assign player to team squad
    INSERT INTO public.team_members (
        tournament_id,
        team_id,
        player_id,
        assignment_type,
        acquisition_price
    ) VALUES (
        p_tournament_id,
        v_winning_team.id,
        p_player_id,
        'auction_acquired',
        v_winning_amount
    );

    -- 4. Update auction player status
    UPDATE public.auction_players
    SET 
        status = 'sold',
        final_price = v_winning_amount,
        winning_team_id = v_winning_team.id,
        auctioned_at = timezone('utc'::text, now())
    WHERE tournament_id = p_tournament_id AND player_id = p_player_id;

    -- 5. Clear current auction state
    UPDATE public.auctions
    SET 
        current_player_id = NULL,
        current_bid = 0,
        current_bidder_team_id = NULL,
        bid_count = 0,
        timer_started_at = NULL,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_auction.id;

    RETURN jsonb_build_object(
        'success', true,
        'player_id', p_player_id,
        'player_name', v_player.full_name,
        'winning_team_id', v_winning_team.id,
        'winning_team_name', v_winning_team.name,
        'final_price', v_winning_amount
    );
END;
$$;

-- 3. FUNCTION: mark_player_unsold
CREATE OR REPLACE FUNCTION public.mark_player_unsold(
    p_tournament_id UUID,
    p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_auction RECORD;
    v_player RECORD;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND role = 'admin'
    ) THEN
        RAISE EXCEPTION 'Unauthorized: only admins can mark a player unsold';
    END IF;

    SELECT * INTO v_auction
    FROM public.auctions
    WHERE tournament_id = p_tournament_id
    FOR UPDATE;

    SELECT * INTO v_player FROM public.players WHERE id = p_player_id;

    UPDATE public.auction_players
    SET 
        status = 'unsold',
        auctioned_at = timezone('utc'::text, now())
    WHERE tournament_id = p_tournament_id AND player_id = p_player_id;

    UPDATE public.auctions
    SET 
        current_player_id = NULL,
        current_bid = 0,
        current_bidder_team_id = NULL,
        bid_count = 0,
        timer_started_at = NULL,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_auction.id;

    RETURN jsonb_build_object(
        'success', true,
        'player_id', p_player_id,
        'player_name', v_player.full_name,
        'status', 'unsold'
    );
END;
$$;

-- 4. FUNCTION: nominate_player
CREATE OR REPLACE FUNCTION public.nominate_player(
    p_tournament_id UUID,
    p_player_id UUID,
    p_starting_bid INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_auction RECORD;
    v_settings RECORD;
    v_player RECORD;
    v_start_bid INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND role = 'admin'
    ) THEN
        RAISE EXCEPTION 'Unauthorized: only admins can nominate a player';
    END IF;

    SELECT * INTO v_settings FROM public.tournament_settings WHERE tournament_id = p_tournament_id;
    SELECT * INTO v_player FROM public.players WHERE id = p_player_id;

    IF v_player IS NULL THEN
        RAISE EXCEPTION 'Player not found';
    END IF;

    v_start_bid := COALESCE(p_starting_bid, v_settings.min_starting_bid, 50);

    -- Lock and update auction
    SELECT * INTO v_auction
    FROM public.auctions
    WHERE tournament_id = p_tournament_id
    FOR UPDATE;

    UPDATE public.auction_players
    SET 
        status = 'in_ring',
        starting_bid = v_start_bid
    WHERE tournament_id = p_tournament_id AND player_id = p_player_id;

    UPDATE public.auctions
    SET 
        status = 'active',
        current_player_id = p_player_id,
        current_bid = v_start_bid,
        current_bidder_team_id = NULL,
        bid_count = 0,
        timer_seconds = 30,
        timer_started_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_auction.id;

    RETURN jsonb_build_object(
        'success', true,
        'player_id', p_player_id,
        'player_name', v_player.full_name,
        'starting_bid', v_start_bid
    );
END;
$$;

-- 5. FUNCTION: finalize_match
-- Atomically completes match and advances knockout winners
CREATE OR REPLACE FUNCTION public.finalize_match(
    p_match_id UUID,
    p_home_score INTEGER,
    p_away_score INTEGER,
    p_winner_team_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_match RECORD;
    v_actual_winner UUID;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND role = 'admin'
    ) THEN
        RAISE EXCEPTION 'Unauthorized: only admins can finalize match results';
    END IF;

    SELECT * INTO v_match
    FROM public.matches
    WHERE id = p_match_id
    FOR UPDATE;

    IF v_match IS NULL THEN
        RAISE EXCEPTION 'Match not found';
    END IF;

    -- Determine winner
    IF p_winner_team_id IS NOT NULL THEN
        v_actual_winner := p_winner_team_id;
    ELSIF p_home_score > p_away_score THEN
        v_actual_winner := v_match.home_team_id;
    ELSIF p_away_score > p_home_score THEN
        v_actual_winner := v_match.away_team_id;
    ELSE
        v_actual_winner := NULL; -- Draw
    END IF;

    -- Update match
    UPDATE public.matches
    SET 
        home_score = p_home_score,
        away_score = p_away_score,
        winner_team_id = v_actual_winner,
        status = 'completed',
        completed_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_match_id;

    -- Knockout winner advancement
    IF v_match.is_knockout AND v_match.next_match_id IS NOT NULL AND v_actual_winner IS NOT NULL THEN
        IF v_match.next_match_slot = 'home' THEN
            UPDATE public.matches
            SET home_team_id = v_actual_winner, updated_at = timezone('utc'::text, now())
            WHERE id = v_match.next_match_id;
        ELSIF v_match.next_match_slot = 'away' THEN
            UPDATE public.matches
            SET away_team_id = v_actual_winner, updated_at = timezone('utc'::text, now())
            WHERE id = v_match.next_match_id;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'match_id', p_match_id,
        'home_score', p_home_score,
        'away_score', p_away_score,
        'winner_team_id', v_actual_winner
    );
END;
$$;
