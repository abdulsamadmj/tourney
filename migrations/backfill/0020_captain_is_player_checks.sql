-- ============================================================================
-- CHECKS after 0020_captain_is_player_backfill.sql (read-only, no phone numbers). Queries 1, 2 and 5
-- should return no rows, and so should 7. 3 and 4 are warnings the dry run already showed (a captain
-- whose player is not on their own squad). 6 lists the captain accounts left unlinked on purpose
-- (referee accounts and player logins are not captain accounts and are not listed).
--
--   wrangler d1 execute tourney --remote --file migrations/backfill/0020_captain_is_player_checks.sql
-- ============================================================================

-- 1. A team whose captain account has no player.
SELECT 'team_captain_without_player' AS problem, tr.name AS tournament, t.name AS team, p.display_name AS captain
  FROM teams t JOIN tournaments tr ON tr.id = t.tournament_id JOIN profiles p ON p.id = t.captain_user_id
 WHERE NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = t.captain_user_id);

-- 2. A flag that disagrees with teams.captain_user_id.
SELECT 'flag_mismatch' AS problem, tr.name AS tournament, pl.full_name AS player, pl.is_captain
  FROM players pl JOIN tournaments tr ON tr.id = pl.tournament_id
 WHERE pl.is_captain <> (pl.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM teams t WHERE t.captain_user_id = pl.user_id AND t.tournament_id = pl.tournament_id));

-- 3. A squad holding more than one flagged player (a warning: one of them captains another team,
--    see 4). A team itself can only ever have one captain: teams.captain_user_id is one account and
--    an account has one player.
SELECT 'two_flagged_on_a_squad' AS problem, tr.name AS tournament, t.name AS team, COUNT(*) AS flagged
  FROM team_members m JOIN players pl ON pl.id = m.player_id JOIN teams t ON t.id = m.team_id JOIN tournaments tr ON tr.id = t.tournament_id
 WHERE pl.is_captain = 1
 GROUP BY t.id HAVING COUNT(*) > 1;

-- 4. A captain player who is not on the squad of the team they captain (a warning, not an error:
--    the backfill never moves players).
SELECT 'captain_not_on_own_squad' AS problem, tr.name AS tournament, t.name AS team, pl.full_name AS player,
       COALESCE((SELECT t2.name FROM team_members m2 JOIN teams t2 ON t2.id = m2.team_id WHERE m2.player_id = pl.id), '(no team)') AS plays_for
  FROM players pl JOIN teams t ON t.captain_user_id = pl.user_id AND t.tournament_id = pl.tournament_id JOIN tournaments tr ON tr.id = t.tournament_id
 WHERE NOT EXISTS (SELECT 1 FROM team_members m WHERE m.player_id = pl.id AND m.team_id = t.id);

-- 5. A player linked to an account of another tournament (should never happen).
SELECT 'cross_tournament_link' AS problem, pl.id AS player_id, pl.full_name AS player
  FROM players pl JOIN profiles p ON p.id = pl.user_id
 WHERE p.tournament_id IS NOT NULL AND p.tournament_id <> pl.tournament_id;

-- 6. Captain accounts left unlinked (orphans: they captain no team). For the owner to decide.
SELECT 'unlinked_account' AS note, tr.name AS tournament, p.display_name AS captain,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = p.tournament_id AND lower(trim(pl.full_name)) = lower(trim(p.display_name))) AS same_name_players,
       (SELECT COUNT(*) FROM invites i WHERE i.user_id = p.id AND i.revoked_at IS NULL AND i.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS open_links
  FROM profiles p LEFT JOIN tournaments tr ON tr.id = p.tournament_id
 WHERE p.role = 'captain' AND NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id)
 ORDER BY tr.name, p.display_name;

-- 7. One person, one account: a player with a captain account and a player login of their own
--    (0019 player_accounts), or a referee account linked to a player. Should be empty.
SELECT 'two_accounts' AS problem, tr.name AS tournament, pl.full_name AS player
  FROM players pl JOIN tournaments tr ON tr.id = pl.tournament_id
 WHERE pl.user_id IS NOT NULL
   AND (EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.player_id = pl.id)
        OR EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = pl.user_id));
