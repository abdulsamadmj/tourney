-- ====================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES & REALTIME REPLICATION
-- ====================================================================

-- Enable RLS on all tables
ALTER TABLE public.tournaments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.token_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auction_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_events ENABLE ROW LEVEL SECURITY;

-- Helper function: is_admin()
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role = 'admin'
    );
$$;

-- Helper function: is_captain_of(team_id)
CREATE OR REPLACE FUNCTION public.is_captain_of(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.teams
        WHERE id = p_team_id AND captain_user_id = auth.uid()
    );
$$;

-- 1. TOURNAMENTS
CREATE POLICY "Public tournaments are viewable by everyone" 
ON public.tournaments FOR SELECT 
USING (is_public = true OR public.is_admin());

CREATE POLICY "Admins have full access to tournaments" 
ON public.tournaments FOR ALL 
USING (public.is_admin());

-- 2. TOURNAMENT SETTINGS
CREATE POLICY "Tournament settings viewable by everyone" 
ON public.tournament_settings FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to tournament settings" 
ON public.tournament_settings FOR ALL 
USING (public.is_admin());

-- 3. PROFILES
CREATE POLICY "Public profiles are viewable by everyone" 
ON public.profiles FOR SELECT 
USING (true);

CREATE POLICY "Users can update their own profile" 
ON public.profiles FOR UPDATE 
USING (auth.uid() = id)
WITH CHECK (
    auth.uid() = id AND 
    role = (SELECT role FROM public.profiles WHERE id = auth.uid()) -- prevents privilege escalation
);

CREATE POLICY "Admins have full access to profiles" 
ON public.profiles FOR ALL 
USING (public.is_admin());

-- 4. TEAMS
CREATE POLICY "Teams viewable by everyone" 
ON public.teams FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to teams" 
ON public.teams FOR ALL 
USING (public.is_admin());

CREATE POLICY "Captains can edit their own team details" 
ON public.teams FOR UPDATE 
USING (captain_user_id = auth.uid())
WITH CHECK (captain_user_id = auth.uid());

-- 5. TEAM WALLETS
CREATE POLICY "Team wallets viewable by everyone" 
ON public.team_wallets FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to team wallets" 
ON public.team_wallets FOR ALL 
USING (public.is_admin());

-- 6. TOKEN TRANSACTIONS
CREATE POLICY "Token transactions viewable by everyone" 
ON public.token_transactions FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to token transactions" 
ON public.token_transactions FOR ALL 
USING (public.is_admin());

-- 7. PLAYERS
CREATE POLICY "Players viewable by everyone" 
ON public.players FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to players" 
ON public.players FOR ALL 
USING (public.is_admin());

-- 8. TEAM MEMBERS
CREATE POLICY "Team members viewable by everyone" 
ON public.team_members FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to team members" 
ON public.team_members FOR ALL 
USING (public.is_admin());

-- 9. AUCTIONS
CREATE POLICY "Auctions viewable by everyone" 
ON public.auctions FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to auctions" 
ON public.auctions FOR ALL 
USING (public.is_admin());

-- 10. AUCTION PLAYERS
CREATE POLICY "Auction players viewable by everyone" 
ON public.auction_players FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to auction players" 
ON public.auction_players FOR ALL 
USING (public.is_admin());

-- 11. BIDS
CREATE POLICY "Bids viewable by everyone" 
ON public.bids FOR SELECT 
USING (true);

CREATE POLICY "Captains and Admins can insert bids via authorized channels" 
ON public.bids FOR INSERT 
WITH CHECK (
    public.is_admin() OR 
    (auth.uid() = captain_user_id AND public.is_captain_of(team_id))
);

-- 12. TOURNAMENT GROUPS & GROUP TEAMS
CREATE POLICY "Tournament groups viewable by everyone" 
ON public.tournament_groups FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to tournament groups" 
ON public.tournament_groups FOR ALL 
USING (public.is_admin());

CREATE POLICY "Group teams viewable by everyone" 
ON public.group_teams FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to group teams" 
ON public.group_teams FOR ALL 
USING (public.is_admin());

-- 13. MATCHES
CREATE POLICY "Matches viewable by everyone" 
ON public.matches FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to matches" 
ON public.matches FOR ALL 
USING (public.is_admin());

-- 14. MATCH EVENTS
CREATE POLICY "Match events viewable by everyone" 
ON public.match_events FOR SELECT 
USING (true);

CREATE POLICY "Admins have full access to match events" 
ON public.match_events FOR ALL 
USING (public.is_admin());

-- Enable Realtime publication for key live updates
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'auctions'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.auctions;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'bids'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.bids;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'team_wallets'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.team_wallets;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'auction_players'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.auction_players;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'team_members'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.team_members;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'matches'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.matches;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'match_events'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.match_events;
    END IF;
END $$;
