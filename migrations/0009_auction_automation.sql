-- ============================================================================
-- Auction automation and the unsold-player randomiser. Additive columns only: older code keeps
-- working against this schema.
-- ============================================================================

-- Bid clock: timer_seconds opens a lot; every new bid resets the clock to bid_reset_seconds.
ALTER TABLE auctions ADD COLUMN bid_reset_seconds INTEGER NOT NULL DEFAULT 15 CHECK (bid_reset_seconds BETWEEN 5 AND 120);

-- The AuctionRoom sells (or marks unsold, with no bids) when the clock runs out.
ALTER TABLE auctions ADD COLUMN auto_sell INTEGER NOT NULL DEFAULT 0 CHECK (auto_sell IN (0, 1));

-- The AuctionRoom draws the next player at random a few seconds after each sale / unsold.
ALTER TABLE auctions ADD COLUMN auto_draw INTEGER NOT NULL DEFAULT 0 CHECK (auto_draw IN (0, 1));

-- 'random': the randomiser placed this unsold player in winning_team_id (free, no bids).
-- NULL: an ordinary auction row.
ALTER TABLE auction_players ADD COLUMN allocation TEXT CHECK (allocation IN ('random'));
