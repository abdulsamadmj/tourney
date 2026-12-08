-- ============================================================================
-- PREFLIGHT for 0021_players_only_captains.sql (read-only; run on the database BEFORE 0021, schema
-- 0020; no phone numbers, no emails, no links). docs/cloudflare/DEPLOY.md Part L.
--
--   wrangler d1 execute tourney --remote --file migrations/backfill/0021_players_only_captains_preflight.sql
--
-- 1 and 2 are totals: keep them. migrations/backfill/0021_players_only_captains_checks.sql prints the
-- same columns after 0021; every column must match (except players / squad_rows / accounts when 3
-- lists rows 0021 creates). 3 lists what 0021 will do beyond re-pointing columns: expected EMPTY on
-- production (2026-12-09: the 0020 backfill linked all 18 team captains and both former captains).
-- 4 lists what 0021 drops on purpose.
-- ============================================================================

-- 1. Per tournament. teams_with_captain: teams.captain_user_id set; linked_accounts: players with a
--    sign-in account (players.user_id) plus 0019 player logins of players without one.
SELECT tr.slug AS tournament,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id) AS players,
       (SELECT COUNT(*) FROM team_members m WHERE m.tournament_id = tr.id) AS squad_rows,
       (SELECT COUNT(*) FROM teams t WHERE t.tournament_id = tr.id AND t.captain_user_id IS NOT NULL) AS teams_with_captain,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id AND pl.user_id IS NOT NULL)
         + (SELECT COUNT(*) FROM player_accounts pa JOIN players pl ON pl.id = pa.player_id WHERE pa.tournament_id = tr.id AND pl.user_id IS NULL) AS linked_accounts,
       (SELECT COUNT(*) FROM bids b WHERE b.tournament_id = tr.id) AS bids,
       (SELECT COUNT(*) FROM bids b WHERE b.tournament_id = tr.id AND b.captain_user_id IS NOT NULL) AS bids_by_an_account,
       (SELECT COALESCE(SUM(b.amount), 0) FROM bids b WHERE b.tournament_id = tr.id) AS bid_tokens,
       (SELECT COUNT(*) FROM tournament_referees r WHERE r.tournament_id = tr.id) AS referees
  FROM tournaments tr ORDER BY tr.slug;

-- 2. Whole database: sign-in accounts, links and sessions (0021 keeps every one of them; only an
--    emptied 0019 login merged into its player's captain account would go, see 3d).
SELECT (SELECT COUNT(*) FROM auth_users) AS auth_users,
       (SELECT COUNT(*) FROM invites) AS invites,
       (SELECT COUNT(*) FROM invites WHERE revoked_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS open_invites,
       (SELECT COUNT(*) FROM sessions) AS sessions,
       (SELECT COUNT(*) FROM profiles WHERE role = 'admin') AS organiser_profiles,
       (SELECT COUNT(*) FROM profiles WHERE role = 'captain') AS captain_profiles,
       (SELECT COUNT(*) FROM player_accounts) AS player_logins,
       (SELECT COUNT(*) FROM tournament_referees) AS referee_rows,
       (SELECT COUNT(*) FROM bids) AS bids;

-- 3a. A team captain account with no player: 0021 links the same-name player on that squad, else
--     creates one there.
SELECT '3a_team_captain_unlinked' AS will, tr.slug AS tournament, t.name AS team, p.display_name AS captain,
       (SELECT COUNT(*) FROM players pl JOIN team_members m ON m.player_id = pl.id
         WHERE m.team_id = t.id AND pl.user_id IS NULL AND lower(trim(pl.full_name)) = lower(trim(p.display_name))) AS same_name_on_squad
  FROM teams t JOIN tournaments tr ON tr.id = t.tournament_id JOIN profiles p ON p.id = t.captain_user_id
 WHERE NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = t.captain_user_id);

-- 3b. A team's captain player on no squad: 0021 puts them on that team's squad (assignment
--     'captain', price 0), as Make captain does. On another team, or withdrawn: the team LOSES its
--     captain (fix before 0021 with Make captain, or after).
SELECT CASE WHEN m.team_id IS NULL AND pl.registration_status <> 'withdrawn' THEN '3b_joins_squad' ELSE '3b_team_loses_captain' END AS will,
       tr.slug AS tournament, t.name AS team, pl.full_name AS player,
       COALESCE((SELECT t2.name FROM teams t2 WHERE t2.id = m.team_id), '(no team)') AS plays_for, pl.registration_status
  FROM teams t JOIN tournaments tr ON tr.id = t.tournament_id
  JOIN players pl ON pl.user_id = t.captain_user_id
  LEFT JOIN team_members m ON m.player_id = pl.id
 WHERE m.team_id IS NULL OR m.team_id <> t.id;

-- 3c. A former captain account (captains no team) with no player: 0021 links the oldest unlinked
--     same-name player of its tournament, else creates a player on no team. (Referee accounts and
--     0019 player logins are not captain accounts and are not listed.)
SELECT '3c_former_captain_unlinked' AS will, tr.slug AS tournament, p.display_name AS account,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = p.tournament_id AND pl.user_id IS NULL
         AND lower(trim(pl.full_name)) = lower(trim(p.display_name))) AS same_name_players
  FROM profiles p LEFT JOIN tournaments tr ON tr.id = p.tournament_id
 WHERE p.role = 'captain'
   AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.captain_user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.user_id = p.id);

-- 3d. A 0019 player login: 0021 makes it the player's account (players.user_id). When the player
--     already has an account (a captain account), the login's links and sessions move to it and the
--     emptied login account is deleted.
SELECT CASE WHEN pl.user_id IS NULL THEN '3d_login_becomes_account' ELSE '3d_login_merged' END AS will,
       tr.slug AS tournament, pl.full_name AS player,
       (SELECT COUNT(*) FROM invites i WHERE i.user_id = pa.user_id) AS links,
       (SELECT COUNT(*) FROM sessions s WHERE s.user_id = pa.user_id) AS sessions
  FROM player_accounts pa JOIN players pl ON pl.id = pa.player_id JOIN tournaments tr ON tr.id = pa.tournament_id;

-- 3e. A bid whose account is neither an organiser's nor linked to a player (after 0021 its bidder
--     shows without a name; the account id stays on the bid).
SELECT '3e_bid_without_person' AS will, tr.slug AS tournament, COUNT(*) AS bids
  FROM bids b JOIN tournaments tr ON tr.id = b.tournament_id
 WHERE b.captain_user_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = b.captain_user_id)
   AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = b.captain_user_id AND p.role = 'admin')
   AND NOT EXISTS (SELECT 1 FROM profiles p JOIN teams t ON t.captain_user_id = p.id WHERE p.id = b.captain_user_id)
 GROUP BY tr.slug;

-- 4. Dropped on purpose by 0021 (captain and referee profiles go; nothing else of them is lost).
--    captain_emails: contact emails typed for captains (no profile keeps them; nothing sent email).
--    captain_phones_not_on_player: an account number whose player has another or none (the
--    player's number stays the captain's number, as since 0020).
SELECT (SELECT COUNT(*) FROM profiles WHERE role = 'captain' AND email IS NOT NULL AND email <> '' AND email NOT LIKE '%@invite.invalid') AS captain_emails,
       (SELECT COUNT(*) FROM profiles p JOIN players pl ON pl.user_id = p.id
         WHERE p.role = 'captain' AND p.phone IS NOT NULL AND p.phone <> '' AND p.phone IS NOT pl.phone) AS captain_phones_not_on_player,
       (SELECT COUNT(*) FROM profiles p JOIN tournament_referees r ON r.user_id = p.id) AS referee_profiles;
