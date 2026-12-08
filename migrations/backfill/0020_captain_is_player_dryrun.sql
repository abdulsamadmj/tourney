-- ============================================================================
-- DRY RUN for 0020_captain_is_player_backfill.sql. Read-only: SELECTs only, no phone numbers
-- (only whether one exists). Needs migration 0020 applied (it reads players.user_id).
--
--   wrangler d1 execute tourney --remote --file migrations/backfill/0020_captain_is_player_dryrun.sql
--
-- One row per captain account (profiles.role = 'captain'), what the backfill would do with it:
--   already_linked  a player already points at this account (nothing to do)
--   link            the account captains a team, this same-name player gets linked (and flagged)
--   create          the account captains a team but no player has its name: a player row is
--                   created (pre-registered, on the team's squad as 'captain')
--   skip_orphan     the account captains no team: left alone, nothing deleted (ask the owner)
-- Warnings to read before applying:
--   on_captain_team = 0 for a 'link' row: the matched player is not on the captain's squad
--                   (linked anyway, the squad is not changed)
--   same_name_captains > 1: two team captain accounts share the name (the backfill links them in
--                   creation order, check by hand)
--   squad_full = 1 for a 'create' row: the new captain player takes the squad past max_squad_size
-- ============================================================================

-- 1. Per captain account.
WITH cap AS (
  SELECT p.id AS user_id, p.display_name,
         (SELECT t.id FROM teams t WHERE t.captain_user_id = p.id ORDER BY t.created_at, t.id LIMIT 1) AS team_id,
         COALESCE(p.tournament_id, (SELECT t.tournament_id FROM teams t WHERE t.captain_user_id = p.id ORDER BY t.created_at, t.id LIMIT 1)) AS tournament_id,
         (p.phone IS NOT NULL AND p.phone GLOB '+[1-9]*' AND length(p.phone) BETWEEN 9 AND 16 AND substr(p.phone, 2) NOT GLOB '*[^0-9]*') AS account_has_phone
    FROM profiles p
   WHERE p.role = 'captain'
),
keyed AS (
  -- The player the backfill would choose: same name, not linked, on the captain's team first, then
  -- on no team, then another team, the oldest. (A MIN over a key: SQLite refuses outer columns in a
  -- subquery's ORDER BY.)
  SELECT cap.*,
         (SELECT pl.id FROM players pl WHERE pl.user_id = cap.user_id) AS linked_player_id,
         (SELECT MIN(CASE WHEN m.team_id = cap.team_id THEN '0' WHEN m.team_id IS NULL THEN '1' ELSE '2' END || pl.created_at || '|' || pl.id)
            FROM players pl LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
           WHERE pl.tournament_id = cap.tournament_id AND pl.user_id IS NULL
             AND lower(trim(pl.full_name)) = lower(trim(cap.display_name))) AS match_key,
         (SELECT COUNT(*) FROM teams t JOIN profiles p2 ON p2.id = t.captain_user_id
           WHERE t.tournament_id = cap.tournament_id AND lower(trim(p2.display_name)) = lower(trim(cap.display_name))) AS same_name_captains,
         (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = cap.tournament_id
             AND lower(trim(pl.full_name)) = lower(trim(cap.display_name))) AS same_name_players
    FROM cap
),
plan AS (
  SELECT keyed.*, substr(match_key, instr(match_key, '|') + 1) AS match_player_id FROM keyed
)
SELECT tr.name AS tournament,
       CASE WHEN plan.linked_player_id IS NOT NULL THEN 'already_linked'
            WHEN plan.team_id IS NULL THEN 'skip_orphan'
            WHEN plan.match_player_id IS NOT NULL THEN 'link'
            ELSE 'create' END AS action,
       plan.display_name AS captain,
       ct.name AS captains_team,
       pl.full_name AS player,
       COALESCE(pt.name, '(no team)') AS players_team,
       pl.registration_status AS player_status,
       m.assignment_type AS player_assignment,
       CASE WHEN pl.id IS NULL THEN NULL WHEN m.team_id IS NOT NULL AND m.team_id = plan.team_id THEN 1 ELSE 0 END AS on_captain_team,
       CASE WHEN plan.linked_player_id IS NULL AND plan.team_id IS NOT NULL AND plan.account_has_phone AND (pl.id IS NULL OR pl.phone IS NULL) THEN 1 ELSE 0 END AS copies_phone,
       plan.account_has_phone,
       CASE WHEN pl.id IS NULL THEN NULL ELSE pl.phone IS NOT NULL END AS player_has_phone,
       plan.same_name_captains,
       plan.same_name_players,
       CASE WHEN plan.linked_player_id IS NULL AND plan.team_id IS NOT NULL AND plan.match_player_id IS NULL
             AND (SELECT COUNT(*) FROM team_members x WHERE x.team_id = plan.team_id) + 1 > COALESCE(st.max_squad_size, 999) THEN 1 ELSE 0 END AS squad_full
  FROM plan
  LEFT JOIN tournaments tr ON tr.id = plan.tournament_id
  LEFT JOIN tournament_settings st ON st.tournament_id = plan.tournament_id
  LEFT JOIN teams ct ON ct.id = plan.team_id
  LEFT JOIN players pl ON pl.id = COALESCE(plan.linked_player_id, plan.match_player_id)
  LEFT JOIN team_members m ON m.player_id = pl.id AND m.tournament_id = pl.tournament_id
  LEFT JOIN teams pt ON pt.id = m.team_id
 ORDER BY tr.name, action, ct.name, plan.display_name;

-- 2. Per tournament: how many of each action, and the squad / sale / wallet / bid totals the
--    backfill must leave as they are, except squad_rows (+1 per 'create'). Run again after
--    applying and compare.
SELECT tr.name AS tournament, tr.id AS tournament_id,
       (SELECT COUNT(*) FROM profiles p WHERE p.role = 'captain' AND p.tournament_id = tr.id) AS captain_accounts,
       (SELECT COUNT(*) FROM teams t WHERE t.tournament_id = tr.id AND t.captain_user_id IS NOT NULL) AS teams_with_captain,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id) AS players,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id AND pl.user_id IS NOT NULL) AS players_linked,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id AND pl.is_captain = 1) AS players_flagged,
       (SELECT COUNT(*) FROM team_members m WHERE m.tournament_id = tr.id) AS squad_rows,
       (SELECT COUNT(*) FROM auction_players a WHERE a.tournament_id = tr.id AND a.status = 'sold') AS sold,
       (SELECT COALESCE(SUM(w.spent_tokens), 0) FROM team_wallets w WHERE w.tournament_id = tr.id) AS spent_tokens,
       (SELECT COUNT(*) FROM bids b WHERE b.tournament_id = tr.id) AS bids
  FROM tournaments tr
 ORDER BY tr.created_at;
