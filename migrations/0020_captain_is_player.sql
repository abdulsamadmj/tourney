-- ============================================================================
-- A captain is a player (docs/design/CAPTAIN_AS_PLAYER.md). Additive only: older code never reads
-- these columns, and the defaults mean "not a captain, no sign-in account".
--
--   players.user_id     the player's captain sign-in account (auth_users / profiles id), or NULL.
--                       The account stays the credential (invite links, sessions), the person
--                       (name, phone, photo, position, squad) is the player row. One player per
--                       account. Kept when the player stops being captain, so making them captain
--                       again reuses the same account and links.
--   players.is_captain  1 while that account captains a team of the tournament
--                       (teams.captain_user_id = players.user_id), else 0. teams.captain_user_id
--                       stays the source of truth every existing query reads, the Worker re-derives
--                       this flag whenever a team's captain changes (worker/db/captainLink.ts).
--
-- Existing rows are linked by migrations/backfill/0020_captain_is_player_backfill.sql, applied
-- separately after a dry run (migrations/backfill/0020_captain_is_player_dryrun.sql).
-- ============================================================================

ALTER TABLE players ADD COLUMN is_captain INTEGER NOT NULL DEFAULT 0 CHECK (is_captain IN (0, 1));

-- Deleting the account (platform console, tournament delete) unlinks the player, the player stays.
ALTER TABLE players ADD COLUMN user_id TEXT REFERENCES profiles(id) ON DELETE SET NULL;

-- One player per account.
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_user ON players(user_id) WHERE user_id IS NOT NULL;

-- A tournament's captains (the flag re-derivation and the Players page filter).
CREATE INDEX IF NOT EXISTS idx_players_captain ON players(tournament_id) WHERE is_captain = 1;
