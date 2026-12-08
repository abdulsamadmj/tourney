-- ============================================================================
-- Captains are players, and only players (docs/design/CAPTAIN_AS_PLAYER.md).
--
-- The owner's rule: "no separate table for captains ~ players table will do with isCaptain flag
-- column". After this migration:
--
--   players            the person (name, phone, photo, position; squad in team_members).
--   players.is_captain 1 for the one captain of the player's squad team: the ONLY record of who
--                      captains a team. Triggers below keep it honest: a captain is on a squad, a
--                      team has one captain, and leaving the squad ends the captaincy.
--   players.user_id    the player's sign-in account, now REFERENCES auth_users(id) (was profiles,
--                      0020). Every player login, captain or not, is this column.
--   auth_users         a credential only (+ invites, sessions: same ids as before, so every
--                      captain and player sign-in link and every open session keeps working).
--   profiles           organisers only (role 'admin'). No captain, player or referee profiles.
--   teams              no captain column: teams.captain_user_id is dropped. The API derives a
--                      team's captain from the flag.
--   bids.captain_user_id  the account that placed the bid, now REFERENCES auth_users(id) (same
--                      values: bid history and who bid are unchanged; the bidder's name is the
--                      name of the player behind that account).
--   player_accounts    (0019) dropped: its links moved into players.user_id.
--   referees           (0017) profile-less accounts identified by tournament_referees.
--
-- No table that other tables reference is rebuilt: `DROP TABLE players` (or teams), even with
-- defer_foreign_keys, runs the ON DELETE CASCADE actions of every child (squads, sales, bids,
-- lineups...). Columns are re-pointed in place instead (ADD COLUMN, copy, DROP COLUMN, RENAME
-- COLUMN). Only `profiles` is rebuilt, after nothing references it any more.
--
-- Production order (docs/cloudflare/DEPLOY.md Part L): Time Travel bookmark, preflight
-- (migrations/backfill/0021_players_only_captains_preflight.sql), THIS FILE, then deploy the Worker
-- that reads the new model, then migrations/backfill/0021_players_only_captains_checks.sql. The
-- Worker before this change cannot sign captains in once this has run (it needs their profiles).
-- ============================================================================

PRAGMA defer_foreign_keys = true;

-- ---------------------------------------------------------------------------- 1. a player for every captain account
-- (Production: the 0020 backfill linked every captain account already, so 1a-1d change nothing
-- there. They cover databases where it never ran, and accounts made by the previous Worker since.)

-- 1a. A team captain account with no player: the same-name player on that team's squad (case and
--     outer spaces ignored; oldest first). OR IGNORE: one account per player (unique index).
UPDATE OR IGNORE players
   SET user_id = (SELECT t.captain_user_id FROM teams t JOIN team_members m ON m.team_id = t.id
                    JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
                   WHERE m.player_id = players.id AND lower(trim(p.display_name)) = lower(trim(players.full_name))
                     AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = t.captain_user_id)
                     AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = t.captain_user_id)
                     AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = t.captain_user_id)
                   ORDER BY t.created_at, t.id LIMIT 1)
 WHERE user_id IS NULL
   AND EXISTS (SELECT 1 FROM teams t JOIN team_members m ON m.team_id = t.id
                 JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
                WHERE m.player_id = players.id AND lower(trim(p.display_name)) = lower(trim(players.full_name))
                  AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = t.captain_user_id)
                  AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = t.captain_user_id)
                  AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = t.captain_user_id));

-- 1b. A team captain account still with no player: a new player (id = the account id, name and
--     phone from the account, pre-registered, all-rounder)...
INSERT INTO players (id, tournament_id, full_name, position, registration_status, phone, user_id, is_captain, created_at, updated_at)
SELECT p.id, t.tournament_id, trim(p.display_name), 'ALL_ROUNDER', 'pre_registered',
       CASE WHEN p.phone GLOB '+[1-9]*' AND length(p.phone) BETWEEN 9 AND 16 AND substr(p.phone, 2) NOT GLOB '*[^0-9]*' THEN p.phone END,
       p.id, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
 WHERE NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id OR x.id = p.id)
   AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
   AND t.id = (SELECT t2.id FROM teams t2 WHERE t2.captain_user_id = p.id ORDER BY t2.created_at, t2.id LIMIT 1);

-- 1c. A captain account that captains no team (a former captain) with no player: the oldest
--     same-name player of its tournament not linked yet...
UPDATE OR IGNORE players
   SET user_id = (SELECT p.id FROM profiles p
                   WHERE p.role = 'captain' AND p.tournament_id = players.tournament_id
                     AND lower(trim(p.display_name)) = lower(trim(players.full_name))
                     AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.captain_user_id = p.id)
                     AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
                     AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id)
                     AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
                   ORDER BY p.created_at, p.id LIMIT 1)
 WHERE user_id IS NULL
   AND id = (SELECT x.id FROM players x WHERE x.tournament_id = players.tournament_id AND x.user_id IS NULL
                AND lower(trim(x.full_name)) = lower(trim(players.full_name)) ORDER BY x.created_at, x.id LIMIT 1)
   AND EXISTS (SELECT 1 FROM profiles p
                WHERE p.role = 'captain' AND p.tournament_id = players.tournament_id
                  AND lower(trim(p.display_name)) = lower(trim(players.full_name))
                  AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.captain_user_id = p.id)
                  AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
                  AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id)
                  AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id));

-- 1d. ...else a new player on no team (id = the account id). A captain is a player: every captain
--     account of a tournament ends up behind a player row.
INSERT INTO players (id, tournament_id, full_name, position, registration_status, phone, user_id, is_captain, created_at, updated_at)
SELECT p.id, p.tournament_id, trim(p.display_name), 'ALL_ROUNDER', 'pre_registered',
       CASE WHEN p.phone GLOB '+[1-9]*' AND length(p.phone) BETWEEN 9 AND 16 AND substr(p.phone, 2) NOT GLOB '*[^0-9]*' THEN p.phone END,
       p.id, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM profiles p
 WHERE p.role = 'captain' AND p.tournament_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM tournaments tr WHERE tr.id = p.tournament_id)
   AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id OR x.id = p.id)
   AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id);

-- 1e. A team's captain on no team joins that team's squad (assignment 'captain', price 0, no
--     wallet change), as "Make captain" does. Players created in 1b land here.
INSERT INTO team_members (tournament_id, team_id, player_id, assignment_type, acquisition_price, assigned_at)
SELECT pl.tournament_id, t.id, pl.id, 'captain', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM players pl JOIN teams t ON t.captain_user_id = pl.user_id AND t.tournament_id = pl.tournament_id
 WHERE pl.registration_status <> 'withdrawn'
   AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.tournament_id = pl.tournament_id AND m.player_id = pl.id)
   AND NOT EXISTS (SELECT 1 FROM auction_players a WHERE a.player_id = pl.id AND a.status = 'in_ring')
   AND t.id = (SELECT t2.id FROM teams t2 WHERE t2.captain_user_id = pl.user_id ORDER BY t2.created_at, t2.id LIMIT 1);

-- A pool player who just joined their squad as its captain leaves the auction catalogue (never a
-- sold row) and is pre-registered, as "Make captain" does.
DELETE FROM auction_players
 WHERE status IN ('upcoming', 'unsold', 'passed')
   AND player_id IN (SELECT pl.id FROM players pl JOIN team_members m ON m.player_id = pl.id AND m.assignment_type = 'captain'
                       JOIN teams t ON t.id = m.team_id AND t.captain_user_id = pl.user_id
                      WHERE pl.registration_status = 'auction_pool');
UPDATE players SET registration_status = 'pre_registered'
 WHERE registration_status = 'auction_pool'
   AND id IN (SELECT m.player_id FROM team_members m JOIN teams t ON t.id = m.team_id AND m.assignment_type = 'captain'
               WHERE t.captain_user_id = players.user_id);

-- ---------------------------------------------------------------------------- 2. the flag, from teams.captain_user_id, for the last time
-- is_captain = 1 exactly when the player's account captains the team the player plays for. A
-- captain account whose player plays for ANOTHER team loses that captaincy here (the preflight and
-- the checks list such teams; production had none).
UPDATE players
   SET is_captain = CASE WHEN user_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM teams t JOIN team_members m ON m.team_id = t.id AND m.player_id = players.id
          WHERE t.captain_user_id = players.user_id) THEN 1 ELSE 0 END;

-- ---------------------------------------------------------------------------- 3. players.user_id -> auth_users(id), in place
ALTER TABLE players ADD COLUMN user_id_0021 TEXT REFERENCES auth_users(id) ON DELETE SET NULL;
UPDATE players SET user_id_0021 = user_id WHERE user_id IS NOT NULL;
DROP INDEX IF EXISTS idx_players_user;
ALTER TABLE players DROP COLUMN user_id;
ALTER TABLE players RENAME COLUMN user_id_0021 TO user_id;
-- One player per account.
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_user ON players(user_id) WHERE user_id IS NOT NULL;

-- ---------------------------------------------------------------------------- 4. bids.captain_user_id -> auth_users(id), in place (same values)
ALTER TABLE bids ADD COLUMN captain_user_id_0021 TEXT REFERENCES auth_users(id) ON DELETE SET NULL;
UPDATE bids SET captain_user_id_0021 = captain_user_id WHERE captain_user_id IS NOT NULL;
ALTER TABLE bids DROP COLUMN captain_user_id;
ALTER TABLE bids RENAME COLUMN captain_user_id_0021 TO captain_user_id;

-- ---------------------------------------------------------------------------- 5. teams.captain_user_id goes
DROP INDEX IF EXISTS idx_teams_captain;
ALTER TABLE teams DROP COLUMN captain_user_id;

-- ---------------------------------------------------------------------------- 6. player logins (0019) -> players.user_id
DROP TRIGGER IF EXISTS trg_player_accounts_drop_user;
-- 6a. A player who already has an account (a captain account): the login's links and sessions
--     move to it (same rows, still valid; they now sign in as that one account)...
UPDATE invites SET user_id = (SELECT pl.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE a.user_id = invites.user_id)
 WHERE user_id IN (SELECT a.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE pl.user_id IS NOT NULL AND pl.user_id <> a.user_id);
UPDATE sessions SET user_id = (SELECT pl.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE a.user_id = sessions.user_id)
 WHERE user_id IN (SELECT a.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE pl.user_id IS NOT NULL AND pl.user_id <> a.user_id);
-- ...and the emptied login account goes (it has no profile and nothing else left).
DELETE FROM auth_users
 WHERE id IN (SELECT a.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE pl.user_id IS NOT NULL AND pl.user_id <> a.user_id)
   AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth_users.id)
   AND platform_role <> 'admin';
-- 6b. Every other login becomes the player's account.
UPDATE OR IGNORE players SET user_id = (SELECT a.user_id FROM player_accounts a WHERE a.player_id = players.id)
 WHERE user_id IS NULL AND EXISTS (SELECT 1 FROM player_accounts a WHERE a.player_id = players.id);
DROP TABLE IF EXISTS player_accounts;

-- ---------------------------------------------------------------------------- 7. profiles: organisers only
-- Nothing references profiles any more (3, 4, 5). Captain and referee rows (kind 'captain') are not
-- copied; their auth_users rows, invites and sessions stay. Organiser rows are copied unchanged.
CREATE TABLE profiles_0021 (
    id TEXT PRIMARY KEY NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    email TEXT,
    avatar_url TEXT,
    -- An organiser account. Captains, players and referees have no profile.
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role = 'admin'),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
INSERT INTO profiles_0021 (id, display_name, email, avatar_url, role, created_at, updated_at)
SELECT id, display_name, email, avatar_url, role, created_at, updated_at FROM profiles WHERE role = 'admin';
DROP INDEX IF EXISTS idx_profiles_tournament;
DROP TABLE profiles;
ALTER TABLE profiles_0021 RENAME TO profiles;

-- ---------------------------------------------------------------------------- 8. the flag's rules, in the database
-- A captain is on a squad, and a squad has one captain. The Worker checks both first (and answers
-- 409 with a reason); these only stop a write that would break them.
CREATE TRIGGER IF NOT EXISTS trg_players_captain_insert BEFORE INSERT ON players
WHEN NEW.is_captain = 1
BEGIN
    SELECT RAISE(ABORT, 'captain_not_on_squad: set is_captain after the player joins the squad');
END;

CREATE TRIGGER IF NOT EXISTS trg_players_captain_update BEFORE UPDATE OF is_captain ON players
WHEN NEW.is_captain = 1 AND OLD.is_captain = 0
BEGIN
    SELECT RAISE(ABORT, 'captain_not_on_squad: a captain must be on a squad')
     WHERE NOT EXISTS (SELECT 1 FROM team_members m WHERE m.player_id = NEW.id);
    SELECT RAISE(ABORT, 'team_has_captain: unset the current captain first')
     WHERE EXISTS (SELECT 1 FROM team_members m JOIN team_members o ON o.team_id = m.team_id AND o.player_id <> m.player_id
                     JOIN players p ON p.id = o.player_id AND p.is_captain = 1
                    WHERE m.player_id = NEW.id);
END;

-- Leaving the squad (unassigned, sale undone, team deleted) ends the captaincy.
CREATE TRIGGER IF NOT EXISTS trg_team_members_captain_left AFTER DELETE ON team_members
BEGIN
    UPDATE players SET is_captain = 0 WHERE id = OLD.player_id AND is_captain = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_team_members_captain_moved AFTER UPDATE OF team_id, player_id ON team_members
WHEN NEW.team_id IS NOT OLD.team_id OR NEW.player_id IS NOT OLD.player_id
BEGIN
    UPDATE players SET is_captain = 0 WHERE id IN (OLD.player_id, NEW.player_id) AND is_captain = 1;
END;

-- A sign-in account exists only for its person: when the player goes (deleted, or with their
-- tournament), so does the account, and with it its links and sessions. Never an organiser
-- (profile), a platform admin or a referee account.
CREATE TRIGGER IF NOT EXISTS trg_players_drop_account AFTER DELETE ON players
WHEN OLD.user_id IS NOT NULL
BEGIN
    DELETE FROM auth_users
     WHERE id = OLD.user_id
       AND platform_role <> 'admin'
       AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = OLD.user_id)
       AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = OLD.user_id)
       AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = OLD.user_id);
END;
