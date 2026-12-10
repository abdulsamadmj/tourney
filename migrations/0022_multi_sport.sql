-- ============================================================================
-- More than one sport (docs/design/BADMINTON.md; src/lib/sport). Additive only: new nullable or
-- defaulted columns, no table rebuilt. Older code never reads them and every existing tournament
-- stays football (the default).
--
--   tournaments.sport      'football' | 'badminton', chosen when the tournament is created.
--   teams.category         badminton: the event the entry plays in ('MS', 'WS', 'XD'...), an id of
--                          extra_settings.badminton.categories. NULL for football.
--   matches.category       the same, for the match (a badminton draw is one per category).
--   matches.score_detail   badminton: the rally score (JSON BadmintonScore, src/lib/sport/badminton.ts):
--                          points of every game, the rallies of each game, who serves. home_score /
--                          away_score stay the games won. NULL for football.
--
-- A badminton entry is a team (one player for singles, two for doubles) with its players in
-- team_members, so squads, player pages and links work unchanged.
-- ============================================================================

ALTER TABLE tournaments ADD COLUMN sport TEXT NOT NULL DEFAULT 'football' CHECK (sport IN ('football', 'badminton'));

ALTER TABLE teams ADD COLUMN category TEXT;

ALTER TABLE matches ADD COLUMN category TEXT;
ALTER TABLE matches ADD COLUMN score_detail TEXT CHECK (score_detail IS NULL OR json_valid(score_detail));

CREATE INDEX IF NOT EXISTS idx_matches_category ON matches(tournament_id, category) WHERE category IS NOT NULL;
