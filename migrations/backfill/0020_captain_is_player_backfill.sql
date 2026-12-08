-- ============================================================================
-- Backfill for 0020_captain_is_player.sql: link every team captain account to its player row.
-- GENERATED from worker/db/captainLink.ts captainBackfillSql(), do not edit by hand
-- (worker/__tests__/captainBackfill.test.ts fails when the two differ).
--
-- Run 0020_captain_is_player_dryrun.sql first (read-only) and review it. Then apply this file once:
--   wrangler d1 execute tourney --remote --file migrations/backfill/0020_captain_is_player_backfill.sql
-- Idempotent: a second run changes nothing. Never touches sales, wallets, bids or existing squad
-- rows. Captain accounts that captain no team, referee accounts and player logins are never linked.
-- The only rows it deletes: the player_accounts rows (0019) of players it links to a captain
-- account, after moving their links and sessions to that account (one person, one account; the
-- 0019 trigger then removes the emptied profile-less login user).
-- docs/design/CAPTAIN_AS_PLAYER.md has the rules, the checks and the rollback.
-- ============================================================================

-- 1. Link each team captain account to its same-name player (phone copied when the player has none).
UPDATE OR IGNORE players
   SET user_id = (SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND lower(trim(p.display_name)) = lower(trim(players.full_name))
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
        AND (CASE WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) = t.id THEN '0' WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) IS NULL THEN '1' ELSE '2' END || players.created_at || '|' || players.id) = (SELECT MIN((CASE WHEN m.team_id = t.id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id))
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name)))
      ORDER BY t.created_at, t.id LIMIT 1),
       phone = COALESCE(players.phone, (SELECT CASE WHEN (a.phone GLOB '+[1-9]*' AND length(a.phone) BETWEEN 9 AND 16 AND substr(a.phone, 2) NOT GLOB '*[^0-9]*') THEN a.phone END FROM profiles a WHERE a.id = (SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND lower(trim(p.display_name)) = lower(trim(players.full_name))
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
        AND (CASE WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) = t.id THEN '0' WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) IS NULL THEN '1' ELSE '2' END || players.created_at || '|' || players.id) = (SELECT MIN((CASE WHEN m.team_id = t.id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id))
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name)))
      ORDER BY t.created_at, t.id LIMIT 1)))
 WHERE players.user_id IS NULL AND 1 = 1
   AND (SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND lower(trim(p.display_name)) = lower(trim(players.full_name))
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
        AND (CASE WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) = t.id THEN '0' WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) IS NULL THEN '1' ELSE '2' END || players.created_at || '|' || players.id) = (SELECT MIN((CASE WHEN m.team_id = t.id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id))
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name)))
      ORDER BY t.created_at, t.id LIMIT 1) IS NOT NULL;

-- 1b. Again: links what a tie between two same-name captain accounts left over (normally changes nothing).
UPDATE OR IGNORE players
   SET user_id = (SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND lower(trim(p.display_name)) = lower(trim(players.full_name))
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
        AND (CASE WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) = t.id THEN '0' WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) IS NULL THEN '1' ELSE '2' END || players.created_at || '|' || players.id) = (SELECT MIN((CASE WHEN m.team_id = t.id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id))
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name)))
      ORDER BY t.created_at, t.id LIMIT 1),
       phone = COALESCE(players.phone, (SELECT CASE WHEN (a.phone GLOB '+[1-9]*' AND length(a.phone) BETWEEN 9 AND 16 AND substr(a.phone, 2) NOT GLOB '*[^0-9]*') THEN a.phone END FROM profiles a WHERE a.id = (SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND lower(trim(p.display_name)) = lower(trim(players.full_name))
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
        AND (CASE WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) = t.id THEN '0' WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) IS NULL THEN '1' ELSE '2' END || players.created_at || '|' || players.id) = (SELECT MIN((CASE WHEN m.team_id = t.id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id))
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name)))
      ORDER BY t.created_at, t.id LIMIT 1)))
 WHERE players.user_id IS NULL AND 1 = 1
   AND (SELECT p.id FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
      WHERE t.tournament_id = players.tournament_id
        AND lower(trim(p.display_name)) = lower(trim(players.full_name))
        AND NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
        AND (CASE WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) = t.id THEN '0' WHEN (SELECT m2.team_id FROM team_members m2 WHERE m2.player_id = players.id AND m2.tournament_id = players.tournament_id) IS NULL THEN '1' ELSE '2' END || players.created_at || '|' || players.id) = (SELECT MIN((CASE WHEN m.team_id = t.id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id))
              FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
              WHERE pl.tournament_id = t.tournament_id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name)))
      ORDER BY t.created_at, t.id LIMIT 1) IS NOT NULL;

-- 1c. One person, one account: a linked player's own player login (0019) is merged into the captain
--     account: its links, then its sessions, move over; then its player_accounts row goes.
UPDATE invites SET user_id = (SELECT pl.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE a.user_id = invites.user_id)
 WHERE user_id IN (SELECT a.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id
      WHERE pl.user_id IS NOT NULL AND pl.user_id <> a.user_id AND 1 = 1);
UPDATE sessions SET user_id = (SELECT pl.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id WHERE a.user_id = sessions.user_id)
 WHERE user_id IN (SELECT a.user_id FROM player_accounts a JOIN players pl ON pl.id = a.player_id
      WHERE pl.user_id IS NOT NULL AND pl.user_id <> a.user_id AND 1 = 1);
DELETE FROM player_accounts
 WHERE player_id IN (SELECT pl.id FROM players pl WHERE pl.user_id IS NOT NULL AND 1 = 1);

-- 2. A team captain account with no player: a player row (id = the account id), pre-registered.
INSERT INTO players (id, tournament_id, full_name, position, registration_status, phone, user_id, is_captain, created_at, updated_at)
SELECT p.id, t.tournament_id, trim(p.display_name), 'ALL_ROUNDER', 'pre_registered',
       CASE WHEN (p.phone GLOB '+[1-9]*' AND length(p.phone) BETWEEN 9 AND 16 AND substr(p.phone, 2) NOT GLOB '*[^0-9]*') THEN p.phone END, p.id, 1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM teams t JOIN profiles p ON p.id = t.captain_user_id AND p.role = 'captain'
 WHERE NOT EXISTS (SELECT 1 FROM players x WHERE x.user_id = p.id OR x.id = p.id)
   AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id) AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
   AND t.id = (SELECT t2.id FROM teams t2 WHERE t2.captain_user_id = p.id ORDER BY t2.created_at, t2.id LIMIT 1)
   AND 1 = 1;

-- 3. ...on its captain's squad (assignment_type 'captain', price 0).
INSERT INTO team_members (tournament_id, team_id, player_id, assignment_type, acquisition_price, assigned_at)
SELECT pl.tournament_id, t.id, pl.id, 'captain', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM players pl JOIN teams t ON t.captain_user_id = pl.user_id AND t.tournament_id = pl.tournament_id
 WHERE pl.id = pl.user_id AND pl.created_at = pl.updated_at
   AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.tournament_id = pl.tournament_id AND m.player_id = pl.id)
   AND t.id = (SELECT t2.id FROM teams t2 WHERE t2.captain_user_id = pl.user_id ORDER BY t2.created_at, t2.id LIMIT 1)
   AND 1 = 1;

-- 4. is_captain from teams.captain_user_id.
UPDATE players SET is_captain = CASE WHEN is_captain = 1 THEN 0 ELSE 1 END
 WHERE 1 = 1 AND is_captain <> (players.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM teams t WHERE t.captain_user_id = players.user_id AND t.tournament_id = players.tournament_id));
