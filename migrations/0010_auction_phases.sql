-- ============================================================================
-- Auction phases: the live auction, the interactive randomiser round for unsold players, the
-- squad reveal show, done (docs/design/ROUNDS_AND_REVEAL.md). Additive columns only: older code
-- keeps working against this schema (it never reads them, and the defaults mean "live auction").
-- ============================================================================

-- Where the auction session is. Auto sell / auto draw only act in 'auction'.
ALTER TABLE auctions ADD COLUMN phase TEXT NOT NULL DEFAULT 'auction' CHECK (phase IN ('auction', 'randomiser', 'squad_reveal', 'done'));

-- JSON for the current phase: RandomiserRoundState ('randomiser') or SquadRevealState
-- ('squad_reveal'); NULL in 'auction' and 'done'. Written whole by the AuctionRoom, one command at a time.
ALTER TABLE auctions ADD COLUMN phase_state TEXT;
