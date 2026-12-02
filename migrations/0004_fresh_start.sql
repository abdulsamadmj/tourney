-- ====================================================================
-- Fresh start: production begins with ONE empty tournament.
--
-- Creates the tournament row, its settings (all column defaults: 6 teams,
-- 1000 tokens per team, min bid 50, increment 10, ...) and its auction session
-- (pending), but no teams, players or matches. Edit everything in Admin ->
-- Settings; add teams and players in Admin -> Teams / Players (or Import CSV).
--
-- Only runs its inserts when the database has no tournament yet, so it is a
-- no-op on a database that already has data. For local development with the
-- demo tournament, apply seed/demo.sql afterwards (npm run db:seed:local); it
-- replaces this row.
-- ====================================================================

INSERT INTO tournaments (name, slug, description, venue_name, venue_address, status, is_public)
SELECT 'Tourney Cup 2026', 'tourney-cup-2026', NULL, 'Venue TBA', NULL, 'registration', 1
 WHERE NOT EXISTS (SELECT 1 FROM tournaments);

INSERT INTO tournament_settings (tournament_id)
SELECT t.id FROM tournaments t
 WHERE t.slug = 'tourney-cup-2026'
   AND NOT EXISTS (SELECT 1 FROM tournament_settings s WHERE s.tournament_id = t.id);

INSERT INTO auctions (tournament_id, status)
SELECT t.id, 'pending' FROM tournaments t
 WHERE t.slug = 'tourney-cup-2026'
   AND NOT EXISTS (SELECT 1 FROM auctions a WHERE a.tournament_id = t.id);
