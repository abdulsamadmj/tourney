-- ====================================================================
-- MIGRATION: Security Hardening
-- File: 20260101000004_security_hardening.sql
-- Run this AFTER migrations 000001, 000002, 000003
-- ====================================================================

-- ----------------------------------------------------------------
-- 1. Fix helper functions: add SET search_path to prevent injection
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_captain_of(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.teams
    WHERE id = p_team_id AND captain_user_id = auth.uid()
  );
$$;

-- Also fix all existing RPC functions' search_path (from migration 001)
CREATE OR REPLACE FUNCTION public.place_bid(
  p_tournament_id UUID,
  p_player_id UUID,
  p_team_id UUID,
  p_amount INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_role TEXT;
  v_captain_team_id UUID;
  v_auction auctions%ROWTYPE;
  v_wallet team_wallets%ROWTYPE;
  v_available_tokens INTEGER;
  v_squad_count INTEGER;
  v_settings tournament_settings%ROWTYPE;
BEGIN
  -- 1. Check authenticated user is a captain
  SELECT role INTO v_profile_role FROM public.profiles WHERE id = auth.uid();
  IF v_profile_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Not authenticated';
  END IF;
  IF v_profile_role != 'captain' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only captains can place bids';
  END IF;

  -- 2. Verify captain is assigned to exactly this team
  SELECT captain_user_id INTO v_captain_team_id FROM public.teams WHERE id = p_team_id;
  IF v_captain_team_id IS NULL OR v_captain_team_id != auth.uid() THEN
    RAISE EXCEPTION 'FORBIDDEN: You are not the captain of this team';
  END IF;

  -- 3. Lock auction row
  SELECT * INTO v_auction FROM public.auctions
    WHERE tournament_id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID: Auction session not found';
  END IF;
  IF v_auction.status != 'active' THEN
    RAISE EXCEPTION 'INVALID: Auction is not active (status: %)', v_auction.status;
  END IF;
  IF v_auction.current_player_id IS NULL OR v_auction.current_player_id != p_player_id THEN
    RAISE EXCEPTION 'INVALID: Player is not currently in the auction ring';
  END IF;
  IF v_auction.current_bidder_team_id = p_team_id THEN
    RAISE EXCEPTION 'INVALID: Your team already holds the highest bid';
  END IF;

  -- 4. Load settings
  SELECT * INTO v_settings FROM public.tournament_settings WHERE tournament_id = p_tournament_id;

  -- 5. Validate bid amount
  IF p_amount < COALESCE(v_settings.min_starting_bid, 50) THEN
    RAISE EXCEPTION 'INVALID: Bid below minimum starting bid of %', COALESCE(v_settings.min_starting_bid, 50);
  END IF;
  IF v_auction.current_bidder_team_id IS NOT NULL
     AND p_amount < v_auction.current_bid + COALESCE(v_settings.bid_increment, 10) THEN
    RAISE EXCEPTION 'INVALID: Bid must be at least current bid (%) + increment (%)',
      v_auction.current_bid, COALESCE(v_settings.bid_increment, 10);
  END IF;

  -- 6. Check wallet balance
  SELECT * INTO v_wallet FROM public.team_wallets
    WHERE team_id = p_team_id AND tournament_id = p_tournament_id FOR UPDATE;
  v_available_tokens := v_wallet.allocated_tokens - v_wallet.spent_tokens;
  IF v_available_tokens < p_amount THEN
    RAISE EXCEPTION 'INSUFFICIENT_TOKENS: Available %, bid %', v_available_tokens, p_amount;
  END IF;

  -- 7. Check squad size limit
  SELECT COUNT(*) INTO v_squad_count FROM public.team_members
    WHERE team_id = p_team_id AND tournament_id = p_tournament_id;
  IF v_squad_count >= COALESCE(v_settings.max_squad_size, 10) THEN
    RAISE EXCEPTION 'SQUAD_FULL: Squad is at maximum size (%)', COALESCE(v_settings.max_squad_size, 10);
  END IF;

  -- 8. Record the bid
  INSERT INTO public.bids (tournament_id, auction_id, player_id, team_id, captain_user_id, amount)
  VALUES (p_tournament_id, v_auction.id, p_player_id, p_team_id, auth.uid(), p_amount);

  -- 9. Update auction state
  UPDATE public.auctions
  SET
    current_bid = p_amount,
    current_bidder_team_id = p_team_id,
    bid_count = bid_count + 1,
    timer_started_at = now(),
    updated_at = now()
  WHERE tournament_id = p_tournament_id;

  RETURN jsonb_build_object('success', true, 'amount', p_amount);
END;
$$;

CREATE OR REPLACE FUNCTION public.sell_player(
  p_tournament_id UUID,
  p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_role TEXT;
  v_auction auctions%ROWTYPE;
  v_winning_team teams%ROWTYPE;
  v_final_price INTEGER;
  v_ap_id UUID;
BEGIN
  -- Admin only
  SELECT role INTO v_profile_role FROM public.profiles WHERE id = auth.uid();
  IF v_profile_role != 'admin' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only admins can finalize player sales';
  END IF;

  -- Lock auction
  SELECT * INTO v_auction FROM public.auctions
    WHERE tournament_id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID: Auction not found'; END IF;
  IF v_auction.current_bidder_team_id IS NULL THEN
    RAISE EXCEPTION 'INVALID: No bids placed for this player';
  END IF;
  IF v_auction.current_player_id != p_player_id THEN
    RAISE EXCEPTION 'INVALID: This player is not currently in the ring';
  END IF;

  v_final_price := v_auction.current_bid;

  -- Deduct tokens atomically
  UPDATE public.team_wallets
  SET spent_tokens = spent_tokens + v_final_price, updated_at = now()
  WHERE team_id = v_auction.current_bidder_team_id AND tournament_id = p_tournament_id;

  -- Log transaction
  INSERT INTO public.token_transactions (tournament_id, team_id, transaction_type, amount, reference_id, description)
  VALUES (p_tournament_id, v_auction.current_bidder_team_id, 'auction_spend', v_final_price,
          p_player_id, 'Auction purchase');

  -- Add to squad
  INSERT INTO public.team_members (tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number)
  SELECT p_tournament_id, v_auction.current_bidder_team_id, p_player_id, 'auction_acquired', v_final_price, player_number
  FROM public.players WHERE id = p_player_id
  ON CONFLICT (tournament_id, player_id) DO UPDATE
    SET team_id = EXCLUDED.team_id,
        assignment_type = 'auction_acquired',
        acquisition_price = v_final_price;

  -- Update auction_players
  UPDATE public.auction_players
  SET status = 'sold', final_price = v_final_price,
      winning_team_id = v_auction.current_bidder_team_id, auctioned_at = now()
  WHERE tournament_id = p_tournament_id AND player_id = p_player_id;

  -- Clear ring
  UPDATE public.auctions
  SET current_player_id = NULL, current_bid = 0, current_bidder_team_id = NULL,
      bid_count = 0, timer_started_at = NULL, updated_at = now()
  WHERE tournament_id = p_tournament_id;

  SELECT * INTO v_winning_team FROM public.teams WHERE id = v_auction.current_bidder_team_id;
  RETURN jsonb_build_object('success', true, 'winning_team_name', v_winning_team.name, 'final_price', v_final_price);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_player_unsold(
  p_tournament_id UUID,
  p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_profile_role TEXT;
BEGIN
  SELECT role INTO v_profile_role FROM public.profiles WHERE id = auth.uid();
  IF v_profile_role IS NULL OR v_profile_role != 'admin' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only admins can mark players unsold';
  END IF;

  UPDATE public.auction_players
  SET status = 'unsold', auctioned_at = now()
  WHERE tournament_id = p_tournament_id AND player_id = p_player_id;

  UPDATE public.auctions
  SET current_player_id = NULL, current_bid = 0, current_bidder_team_id = NULL,
      bid_count = 0, timer_started_at = NULL, updated_at = now()
  WHERE tournament_id = p_tournament_id;

  RETURN jsonb_build_object(
    'success', true,
    'player_id', p_player_id,
    'status', 'unsold'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.nominate_player(
  p_tournament_id UUID,
  p_player_id UUID,
  p_starting_bid INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_role TEXT;
  v_start_bid INTEGER;
  v_settings public.tournament_settings%ROWTYPE;
BEGIN
  SELECT role INTO v_profile_role FROM public.profiles WHERE id = auth.uid();
  IF v_profile_role IS NULL OR v_profile_role != 'admin' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only admins can nominate players';
  END IF;

  SELECT * INTO v_settings FROM public.tournament_settings WHERE tournament_id = p_tournament_id;
  v_start_bid := COALESCE(p_starting_bid, v_settings.min_starting_bid, 50);

  UPDATE public.auction_players
  SET status = 'in_ring', starting_bid = v_start_bid
  WHERE tournament_id = p_tournament_id AND player_id = p_player_id;

  UPDATE public.auctions
  SET status = 'active', current_player_id = p_player_id,
      current_bid = v_start_bid, current_bidder_team_id = NULL,
      bid_count = 0, timer_seconds = 30, timer_started_at = now(), updated_at = now()
  WHERE tournament_id = p_tournament_id;

  RETURN jsonb_build_object(
    'success', true,
    'player_id', p_player_id,
    'starting_bid', v_start_bid
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_match(
  p_match_id UUID,
  p_home_score INTEGER,
  p_away_score INTEGER,
  p_winner_team_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_role TEXT;
  v_match matches%ROWTYPE;
  v_winner_id UUID;
BEGIN
  SELECT role INTO v_profile_role FROM public.profiles WHERE id = auth.uid();
  IF v_profile_role IS NULL OR v_profile_role != 'admin' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only admins can finalize matches';
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID: Match not found'; END IF;

  -- Determine winner
  v_winner_id := p_winner_team_id;
  IF v_winner_id IS NULL THEN
    IF p_home_score > p_away_score THEN v_winner_id := v_match.home_team_id;
    ELSIF p_away_score > p_home_score THEN v_winner_id := v_match.away_team_id;
    END IF;
  END IF;

  UPDATE public.matches
  SET home_score = p_home_score, away_score = p_away_score,
      winner_team_id = v_winner_id, status = 'completed',
      completed_at = now(), updated_at = now()
  WHERE id = p_match_id;

  -- Knockout progression
  IF v_match.is_knockout AND v_match.next_match_id IS NOT NULL AND v_winner_id IS NOT NULL THEN
    IF v_match.next_match_slot = 'home' THEN
      UPDATE public.matches SET home_team_id = v_winner_id, updated_at = now()
      WHERE id = v_match.next_match_id;
    ELSIF v_match.next_match_slot = 'away' THEN
      UPDATE public.matches SET away_team_id = v_winner_id, updated_at = now()
      WHERE id = v_match.next_match_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'match_id', p_match_id,
    'home_score', p_home_score,
    'away_score', p_away_score,
    'winner_team_id', v_winner_id
  );
END;
$$;

-- ----------------------------------------------------------------
-- 2. Fix profiles RLS: restrict sensitive data
--    - Public visitors should NOT see email/phone
--    - Use a view for public access; full access only for self + admin
-- ----------------------------------------------------------------

-- Drop old open policy
DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "profiles_public_read" ON public.profiles;

-- Only own profile + admin can read full profile row
CREATE POLICY "profiles_self_read" ON public.profiles
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY "profiles_admin_read" ON public.profiles
  FOR SELECT USING (public.is_admin());

-- Public can only see minimal profile info via a secure view (not direct table)
-- The view below exposes only display_name, avatar_url, role for public use
CREATE OR REPLACE VIEW public.public_profiles AS
  SELECT id, display_name, avatar_url, role
  FROM public.profiles;

GRANT SELECT ON public.public_profiles TO anon, authenticated;

-- ----------------------------------------------------------------
-- 3. Fix team_wallets: private — only captain of team + admin
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "Team wallets viewable by everyone" ON public.team_wallets;
DROP POLICY IF EXISTS "team_wallets_public_read" ON public.team_wallets;

CREATE POLICY "team_wallets_own_captain_read" ON public.team_wallets
  FOR SELECT USING (public.is_captain_of(team_id));

CREATE POLICY "team_wallets_admin_read" ON public.team_wallets
  FOR SELECT USING (public.is_admin());

-- Captain cannot modify wallet directly (only via RPC)
DROP POLICY IF EXISTS "team_wallets_update" ON public.team_wallets;
-- Admin-only write (via RPC which is SECURITY DEFINER)
CREATE POLICY "team_wallets_admin_write" ON public.team_wallets
  FOR ALL USING (public.is_admin());

-- ----------------------------------------------------------------
-- 4. Fix token_transactions: private — only captain of team + admin
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "Token transactions viewable by everyone" ON public.token_transactions;
DROP POLICY IF EXISTS "token_transactions_public_read" ON public.token_transactions;

CREATE POLICY "token_transactions_captain_read" ON public.token_transactions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.teams
      WHERE id = token_transactions.team_id AND captain_user_id = auth.uid()
    )
  );

CREATE POLICY "token_transactions_admin_read" ON public.token_transactions
  FOR SELECT USING (public.is_admin());

-- ----------------------------------------------------------------
-- 5. Fix bids: visible to bidding captain's team + admin
--    (hides active bid amounts from other captains)
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "Bids viewable by everyone" ON public.bids;
DROP POLICY IF EXISTS "bids_public_read" ON public.bids;

-- Allow public to see ONLY completed bids (after auction round ends)
-- During live auction, bid amounts visible to own team + admin
CREATE POLICY "bids_own_team_read" ON public.bids
  FOR SELECT USING (public.is_captain_of(team_id));

CREATE POLICY "bids_admin_read" ON public.bids
  FOR SELECT USING (public.is_admin());

-- Allow public to see bids for sold players (auction already finalized)
CREATE POLICY "bids_sold_public_read" ON public.bids
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.auction_players ap
      WHERE ap.player_id = bids.player_id
        AND ap.tournament_id = bids.tournament_id
        AND ap.status = 'sold'
    )
  );

-- ----------------------------------------------------------------
-- 6. Fix teams UPDATE: prevent captain from changing captain_user_id
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "Captains can edit their own team details" ON public.teams;
DROP POLICY IF EXISTS "teams_captain_update" ON public.teams;

CREATE POLICY "teams_captain_update_limited" ON public.teams
  FOR UPDATE
  USING (captain_user_id = auth.uid())
  WITH CHECK (
    -- Captain can update name/colors/logo but NOT captain_user_id or tournament_id
    captain_user_id = auth.uid() AND
    captain_user_id = (SELECT captain_user_id FROM public.teams WHERE id = teams.id) AND
    tournament_id = (SELECT tournament_id FROM public.teams WHERE id = teams.id)
  );

-- ----------------------------------------------------------------
-- 7. Remove team_wallets and token_transactions from Realtime broadcast
--    (financial data should not broadcast to all subscribers)
-- ----------------------------------------------------------------
DO $$
BEGIN
  -- These may fail silently if the publication doesn't have these tables
  BEGIN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.team_wallets;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.token_transactions;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

-- ----------------------------------------------------------------
-- 8. Ensure profiles UPDATE policy prevents role escalation
--    (belt-and-suspenders in addition to migration 002's policy)
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_self_update_no_role" ON public.profiles;
CREATE POLICY "profiles_self_update_no_role" ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id AND
    role = (SELECT role FROM public.profiles WHERE id = auth.uid())
  );

-- ----------------------------------------------------------------
-- 9. Restrict INSERT on profiles: only service role / trigger can create
--    Normal authenticated users should not be able to INSERT profiles for others
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
-- Keep the existing trigger-based creation; block manual INSERT by non-admin
CREATE POLICY "profiles_insert_service_only" ON public.profiles
  FOR INSERT WITH CHECK (
    -- Only admins can create profiles (provisioning Edge Function uses service role anyway)
    public.is_admin() OR auth.uid() = id
  );
