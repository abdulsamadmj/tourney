-- ============================================================================
-- Captain lineups (docs/design/MATCHDAY.md; types in src/lib/matchday/contract.ts Lineup).
-- Additive only: one new table. Safe on a live database with data; does not depend on 0014.
--
-- One row per team per match, written whole by PUT /api/matches/:id/lineups/:teamId (that team's
-- captain or a tournament admin; worker/routes/lineups.ts). Players are placed freely on a vertical
-- pitch: no positions, no formation rules.
--   starters  JSON [{player_id, x, y}], x/y in 0..1 (x left->right, y own goal (1) -> opponent goal (0))
--   bench     JSON [player_id, ...]
--   shape     optional free label ("2-3-1")
-- Rows go with their match (fixtures regenerated, tournament deleted) or team.
-- ============================================================================

CREATE TABLE IF NOT EXISTS match_lineups (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    starters TEXT NOT NULL DEFAULT '[]',
    bench TEXT NOT NULL DEFAULT '[]',
    captain_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
    shape TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    PRIMARY KEY (match_id, team_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_match_lineups_team ON match_lineups(team_id);
