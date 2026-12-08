-- ============================================================================
-- CHECKS after 0021_players_only_captains.sql (read-only; no phone numbers, no emails, no links).
-- docs/cloudflare/DEPLOY.md Part L.
--
--   wrangler d1 execute tourney --remote --file migrations/backfill/0021_players_only_captains_checks.sql
--
-- 1 and 2 print the same columns as the preflight's 1 and 2: compare them (teams_with_captain,
-- linked_accounts, bids, bids_by_an_account, bid_tokens, referees per tournament; auth_users,
-- invites, open_invites, sessions, organiser_profiles, bids overall must be equal; players /
-- squad_rows grow only by what preflight 3a-3c listed). 3 must show the new schema. Every query
-- from 4 on must return NO rows. 6 lists teams with no captain (information).
-- ============================================================================

-- 1. Per tournament (as preflight 1). teams_with_captain: teams with a flagged squad player.
SELECT tr.slug AS tournament,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id) AS players,
       (SELECT COUNT(*) FROM team_members m WHERE m.tournament_id = tr.id) AS squad_rows,
       (SELECT COUNT(*) FROM teams t WHERE t.tournament_id = tr.id AND EXISTS (
          SELECT 1 FROM team_members m JOIN players pl ON pl.id = m.player_id WHERE m.team_id = t.id AND pl.is_captain = 1)) AS teams_with_captain,
       (SELECT COUNT(*) FROM players pl WHERE pl.tournament_id = tr.id AND pl.user_id IS NOT NULL) AS linked_accounts,
       (SELECT COUNT(*) FROM bids b WHERE b.tournament_id = tr.id) AS bids,
       (SELECT COUNT(*) FROM bids b WHERE b.tournament_id = tr.id AND b.captain_user_id IS NOT NULL) AS bids_by_an_account,
       (SELECT COALESCE(SUM(b.amount), 0) FROM bids b WHERE b.tournament_id = tr.id) AS bid_tokens,
       (SELECT COUNT(*) FROM tournament_referees r WHERE r.tournament_id = tr.id) AS referees
  FROM tournaments tr ORDER BY tr.slug;

-- 2. Whole database (as preflight 2). captain_profiles and player_logins no longer exist: 0.
SELECT (SELECT COUNT(*) FROM auth_users) AS auth_users,
       (SELECT COUNT(*) FROM invites) AS invites,
       (SELECT COUNT(*) FROM invites WHERE revoked_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS open_invites,
       (SELECT COUNT(*) FROM sessions) AS sessions,
       (SELECT COUNT(*) FROM profiles WHERE role = 'admin') AS organiser_profiles,
       0 AS captain_profiles,
       0 AS player_logins,
       (SELECT COUNT(*) FROM tournament_referees) AS referee_rows,
       (SELECT COUNT(*) FROM bids) AS bids;

-- 3. The schema: players.user_id and bids.captain_user_id point at auth_users; no table points at
--    profiles; teams has no captain column; player_accounts is gone; the captain triggers exist.
SELECT m.name AS "table", f."from" AS "column", f."table" AS refers_to
  FROM sqlite_master m, pragma_foreign_key_list(m.name) f
 WHERE m.type = 'table' AND (f."table" IN ('profiles', 'player_accounts') OR (m.name IN ('players', 'bids') AND f."from" IN ('user_id', 'captain_user_id')))
 ORDER BY 1, 2;
SELECT (SELECT COUNT(*) FROM pragma_table_info('teams') WHERE name = 'captain_user_id') AS teams_captain_column,
       (SELECT COUNT(*) FROM sqlite_master WHERE name = 'player_accounts') AS player_accounts_table,
       (SELECT COUNT(*) FROM pragma_table_info('profiles') WHERE name IN ('phone', 'tournament_id')) AS profile_captain_columns,
       (SELECT group_concat(name, ' ') FROM (SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN (
          'trg_players_captain_insert', 'trg_players_captain_update', 'trg_team_members_captain_left',
          'trg_team_members_captain_moved', 'trg_players_drop_account') ORDER BY name)) AS triggers;

-- 4. A captain on no squad, or two captains on one squad.
SELECT 'captain_without_squad' AS problem, tr.slug AS tournament, pl.full_name AS player
  FROM players pl JOIN tournaments tr ON tr.id = pl.tournament_id
 WHERE pl.is_captain = 1 AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.player_id = pl.id);
SELECT 'two_captains' AS problem, tr.slug AS tournament, t.name AS team, COUNT(*) AS captains
  FROM team_members m JOIN players pl ON pl.id = m.player_id AND pl.is_captain = 1 JOIN teams t ON t.id = m.team_id
  JOIN tournaments tr ON tr.id = t.tournament_id
 GROUP BY t.id HAVING COUNT(*) > 1;

-- 5. Sign-in accounts: every account is an organiser's (profile), a player's (players.user_id,
--    captain or not) or a referee's (tournament_referees), and only one of those. Orphans, people
--    with an organiser profile, referees who are players, and profiles that are not organisers.
SELECT 'orphan_account' AS problem, u.id AS account,
       (SELECT COUNT(*) FROM invites i WHERE i.user_id = u.id AND i.revoked_at IS NULL) AS open_links,
       (SELECT COUNT(*) FROM bids b WHERE b.captain_user_id = u.id) AS bids
  FROM auth_users u
 WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = u.id)
   AND NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = u.id)
   AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = u.id);
SELECT 'person_with_profile' AS problem, pl.full_name AS player
  FROM players pl JOIN profiles p ON p.id = pl.user_id;
SELECT 'referee_is_a_player' AS problem, pl.full_name AS player
  FROM players pl JOIN tournament_referees r ON r.user_id = pl.user_id;
SELECT 'not_an_organiser_profile' AS problem, p.id AS account FROM profiles p WHERE p.role <> 'admin';

-- 6. Information: teams with no captain (production after 0021: none expected).
SELECT 'team_without_captain' AS note, tr.slug AS tournament, t.name AS team
  FROM teams t JOIN tournaments tr ON tr.id = t.tournament_id
 WHERE NOT EXISTS (SELECT 1 FROM team_members m JOIN players pl ON pl.id = m.player_id WHERE m.team_id = t.id AND pl.is_captain = 1)
 ORDER BY 2, 3;

-- 7. A captain with no sign-in account (cannot sign in until a link is made; the Captains page makes one).
SELECT 'captain_without_account' AS problem, tr.slug AS tournament, pl.full_name AS player
  FROM players pl JOIN tournaments tr ON tr.id = pl.tournament_id
 WHERE pl.is_captain = 1 AND pl.user_id IS NULL;

-- 8. Bid attribution: a bid placed by an account that is no player's and no organiser's (its
--    bidder would show without a name).
SELECT 'bid_without_person' AS problem, tr.slug AS tournament, COUNT(*) AS bids
  FROM bids b JOIN tournaments tr ON tr.id = b.tournament_id
 WHERE b.captain_user_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = b.captain_user_id)
   AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = b.captain_user_id)
 GROUP BY tr.slug;

-- 9. Referential integrity.
PRAGMA foreign_key_check;
