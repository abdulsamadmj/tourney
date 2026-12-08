-- ============================================================================
-- Tournament format and live draws (docs/design/TOURNAMENT_FORMAT.md; types in
-- src/lib/tournament/format/contract.ts). Additive only: new table, new nullable columns.
-- Safe on a live database with data; does not depend on 0020 (captains as players). Older code keeps working (it never
-- reads these columns, and a tournament without a tournament_flow row is at stage 'setup').
--
-- Notes:
-- - matches.stage keeps its 0001 CHECK (group, quarter_final, semi_final, third_place, final):
--   changing a CHECK needs a table rebuild. League matches use stage 'group' (code 'L-n', the
--   league's single group "League"); knockout rounds before the quarter-finals (R16, R32) use stage
--   'quarter_final' and are told apart by their code ('R16-1').
-- - tournament_standings_view is unchanged. Standings are now computed by the engine
--   (src/lib/tournament/format/standings.ts, with the format's tiebreakers) and served in the live
--   snapshot / GET /api/tournaments/:id/flow; the view still answers GET /api/tournaments/:id/standings.
-- ============================================================================

-- Where the tournament is after the auction, and the live draw's state (one row per tournament).
CREATE TABLE IF NOT EXISTS tournament_flow (
    tournament_id TEXT PRIMARY KEY NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    stage TEXT NOT NULL DEFAULT 'setup'
        CHECK (stage IN ('setup', 'group_draw', 'group_stage', 'knockout_draw', 'knockout', 'league', 'completed')),
    -- JSON: GroupDrawState | KnockoutDrawState (written whole by the AuctionRoom, one command at a time).
    draw_state TEXT,
    -- JSON: the recorded drawing of lots (team ids, best first) for the 'lots' tiebreaker.
    lots TEXT,
    -- When the "Road to the Final" celebration was (re)started (ISO time): every screen plays it from
    -- this moment (late joiners jump in). Set when the final is finalised and by the admin's replay;
    -- NULL = show the champions board at rest (skipped, or never played).
    celebrate_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Match codes, rounds, placeholder sources, penalties and the loser's next match (third place).
ALTER TABLE matches ADD COLUMN code TEXT;
ALTER TABLE matches ADD COLUMN round INTEGER;
ALTER TABLE matches ADD COLUMN home_source TEXT;
ALTER TABLE matches ADD COLUMN away_source TEXT;
ALTER TABLE matches ADD COLUMN home_pens INTEGER CHECK (home_pens IS NULL OR home_pens >= 0);
ALTER TABLE matches ADD COLUMN away_pens INTEGER CHECK (away_pens IS NULL OR away_pens >= 0);
ALTER TABLE matches ADD COLUMN loser_next_match_id TEXT REFERENCES matches(id) ON DELETE SET NULL;
ALTER TABLE matches ADD COLUMN loser_next_match_slot TEXT CHECK (loser_next_match_slot IN ('home', 'away'));

-- Draw position within the group (A1..A4) and the pot the team was drawn from.
ALTER TABLE group_teams ADD COLUMN position INTEGER;
ALTER TABLE group_teams ADD COLUMN pot INTEGER;

CREATE INDEX IF NOT EXISTS idx_tournament_groups_tournament ON tournament_groups(tournament_id, order_index);
CREATE INDEX IF NOT EXISTS idx_matches_group ON matches(group_id);
