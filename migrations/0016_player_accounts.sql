-- ============================================================================
-- Player accounts (docs/design/MATCHDAY.md, player module; src/lib/matchday/contract.ts).
--
-- A player signs in with a private link the admin copies from the Players page
-- (https://<host>/invite#<token>, the same invites/sessions tables as captain links). The link
-- belongs to an auth_users row made for the player on first use: placeholder email
-- (<uuid>@invite.invalid), no password, and NO profiles row. profiles.role keeps its CHECK
-- ('admin', 'captain'); a player is neither, so player accounts grant nothing that checks a profile
-- role. worker/auth/session.ts recognises a profile-less account through this table (Actor role
-- 'player'); the only thing a player can write is their own players.photo_url
-- (POST /api/player/photo, worker/routes/players.ts).
--
-- Additive only: one new table, one trigger. Independent of 0012 (captains as players,
-- players.is_captain), 0014 (match_live) and 0015 (lineups). Older code never reads it.
-- ============================================================================

CREATE TABLE IF NOT EXISTS player_accounts (
    player_id TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL UNIQUE REFERENCES auth_users(id) ON DELETE CASCADE,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX IF NOT EXISTS idx_player_accounts_tournament ON player_accounts(tournament_id);

-- The account exists only for the player: when the link row goes (the player or the tournament is
-- deleted), the auth user goes too, and with it the player's invites and sessions (ON DELETE
-- CASCADE). Guarded so it can never remove an organiser or a captain account.
CREATE TRIGGER IF NOT EXISTS trg_player_accounts_drop_user AFTER DELETE ON player_accounts
BEGIN
    DELETE FROM auth_users
     WHERE id = OLD.user_id
       AND email LIKE '%@invite.invalid'
       AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = OLD.user_id);
END;
