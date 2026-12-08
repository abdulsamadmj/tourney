# A captain is a player, and only a player (migration 0021)

The owner's rule, twice: *"captain is also a player: their record should be matching and unique:
could be differentiated using the flag isCaptain instead of a fully separate table"*, and *"no
separate table for captains ~ players table will do with isCaptain flag column"*. *"All captains
are players … make sure this is the case now and for what lies ahead (datastructure)."*

Migration 0020 added `players.is_captain` and `players.user_id`, but a captain was still also a
`profiles` row (`role = 'captain'`, name, phone, tournament) and `teams.captain_user_id` /
`bids.captain_user_id` pointed at it; sign-in decided "captain" from the profile. Migration 0021
removes all of that. There is one record of a captain: the player.

## The model

| | what it is |
|---|---|
| `players` | **the person**: name, phone, photo, position; their squad is `team_members`. One row per person. |
| `players.is_captain` (0/1) | **the only record of captaincy**: 1 for the one captain of the player's squad team. |
| `players.user_id` → `auth_users(id)` | the person's **sign-in account**, captain or not. Unique (one account per player). `ON DELETE SET NULL`. |
| `auth_users` (+ `invites`, `sessions`) | **a credential only**: the invite links (`/invite#<token>`) and the sessions they open. No name of its own that matters, no role. |
| `profiles` | **organisers only** (`role` CHECK = `'admin'`, columns `phone` and `tournament_id` gone). A captain, a player or a referee has no profile. |
| `teams` | **no captain column** (`teams.captain_user_id` dropped). API answers add the *derived* `captain_player_id` (the flagged squad player) and `captain_user_id` (that player's account) (`worker/db/captains.ts` `TEAMS_SELECT`). |
| `bids.captain_user_id` → `auth_users(id)` | the account that placed the bid (same values as before 0021). The bidder shown is the player behind it (`players.user_id`). |
| `player_accounts` (0019) | **dropped**: every player login is `players.user_id`. |
| `tournament_referees` (0017) | a referee is a profile-less account identified by this table (Actor role `'referee'`). Not a player, not a captain. |

### Rules, enforced twice

The Worker checks them first and answers 409 with a reason; triggers in 0021 refuse any write that
would break them anyway (`RAISE(ABORT, ...)`), so no future code path can create a second record:

- **A captain is on a squad**: `is_captain = 1` needs a `team_members` row (`trg_players_captain_insert`,
  `trg_players_captain_update`; insert the player, then the squad row, then set the flag).
- **One captain per squad** (`trg_players_captain_update`): hand the captaincy on by unflagging the
  old captain first, then flagging the new one (`setCaptainStatements`).
- **Leaving the squad ends the captaincy**: deleting or moving a `team_members` row (unassign, undo
  sale, the team deleted) clears the flag (`trg_team_members_captain_left`, `..._moved`).
- **An account exists for its person**: deleting a player deletes their sign-in account, its links
  and sessions (`trg_players_drop_account`; never an organiser's, a platform admin's or a referee's).
- **A profile is an organiser's**: `profiles.role` CHECK `= 'admin'`.

"The captain of team X" is `players JOIN team_members WHERE is_captain = 1 AND team_id = X`;
"the team account U captains" is the squad team of the player with `user_id = U` and the flag.
Both are in `worker/db/captains.ts`.

## Sign-in: what an account is

`worker/auth/session.ts` (`loadSession`) and `worker/routes/auth.ts` (`sessionPayload`, invite
sign-in) work it out on every request from the person behind the account (`ACCOUNT_PERSON_COLUMNS`):

| account | Actor role | session payload | an invite link lands on |
|---|---|---|---|
| has an organiser profile | `admin` | the profile, memberships | `/dashboard` |
| `players.user_id`, player flagged on a squad | `captain` (`captainTournamentId`, `captainTeamId`, `player`) | a profile **built** for the SPA (`role 'captain'`, the player's name, photo, phone, tournament, `player_id`; never stored), `captainTeam`, `captainTournament`, `player` | `/t/<slug>/captain/squad` (the auction console while it is live) |
| `players.user_id`, not flagged (a former captain too) | `player` (`player`) | `profile: null`, `player` | `/t/<slug>/me` |
| in `tournament_referees` | `referee` | a built profile (`role 'captain'`, no tournament, the referee label: the SPA's referee check, unchanged since 0017), `refereeTournaments` | `/t/<slug>/referee` |
| none of these | (not signed in) | | invalid link |

Because the role comes from the flag at request time, making someone captain (or handing the
captaincy on) changes what their existing links and sessions can do immediately, with nothing
revoked and nothing converted. A person, captain or not, never holds an organiser (Google) session
(`handRolled.ts` refuses, `loadOrganiserSession` drops one).

Everything that asks "is this the captain of team X" reads the flag: the auction room's bid and
open-pack checks (`room.ts` loads the team's captain account with `teamCaptainUserSql`, then
`rules.ts` compares), `phoneScope` (a captain sees their own squad's phones: `actor.captainTeamId`),
the captain's own team edit, lineups, the tournament bundle's `viewer.team_id`.

## Flows

| flow | what happens |
|---|---|
| **Make captain** `POST /api/players/:id/captain {team_id?}` (Players page crown, Teams page picker) | The player must be on that team's squad, or on no team (then they join it: `assignment_type 'captain'`, price 0, within `max_squad_size`, out of the auction catalogue; refused in the ring). Withdrawn or playing for another team: 409. Their account is reused, or one is made (no link yet). The previous captain is unflagged, this player flagged; one D1 batch. Answer: `captain_user_id`, `player_id`, `created_account`, `previous_captain_player_id` / `_user_id`. |
| **Change captain** (the same call on another player) | The previous captain is a player again: same account, same links and sessions, now Actor role `player` (their page, no bidding, no phones). Nothing is revoked; revoke on the Players page if it should stop. |
| **Teams page captain picker** `PATCH /api/teams/:id {captain_player_id}` (`POST /api/teams` too) | Players only: the squad, or a player on no team (who joins it). `null` leaves the team without a captain. `captain_user_id` from older clients is still accepted (the account's player). |
| **Create captain by name** `POST /api/admin/captains {team_id, display_name, phone?}` (Captains page) | The same-name player (case, outer spaces ignored) on that team, else on no team, becomes the captain; with none, a player is created on the team (pre-registered, all-rounder). A same-name player on another team: 409. `phone` is the player's number. Returns the sign-in link (shown once). `email` is validated but not stored (no profile). |
| **Captains page** `GET /api/admin/captains` | The flagged players, with team, phone, link status. `id` = the account (the player id while they have none); `:id` routes (`invite`, `invite/share`, `PATCH` phone, revoke) take either and make the account on first link. |
| **Player links** (Players page) `POST/DELETE /api/admin/players/:id/login-link`, `GET /api/admin/player-links` | One account per person: `players.user_id`, made on the first link. `kind: 'captain'` while the player is flagged. A captain's Players-page link and Captains-page link are links of the same account. |
| **CSV teams import** with `captain_name` | Per team: the same-name player on no team joins the new squad as its captain, else a player is created there; a same-name player already on another team is refused (422 with the line). Accounts reused or made; links in the answer (with `player_id`). |
| **CSV players import** after it | A row named like an existing captain player is **merged** into that player (position, rating, number, phone, photo, notes; empty cells keep what is there; the team and registration stay; a different team in the file is a warning). Answer: `merged`. No duplicates. |
| **Phone** | One number: the player's (`players.phone`). `PATCH /api/admin/captains/:id {phone}` and the Players page write the same column. Private: admins see every number; a captain sees their own squad's (their own included); nobody else. |
| **Delete a team** | The squad goes, so its captain is a player again (trigger); account and links stay. |
| **Delete a player** | Refused while in the ring, and when their account placed bids (it would lose who placed them: set them withdrawn instead). Otherwise their account goes with them (trigger). |
| **Move a captain off their team** (Players page) | Refused (409): hand the captaincy on first. |
| **Platform: delete an account** | The player stays (`user_id` NULL) and stays captain if flagged; make them a new link from the Captains or Players page. |
| **Delete a tournament** | Its players' accounts and its referees' accounts (unless they referee elsewhere) are deleted. |
| **Duplicate tournament** | Copied players start unflagged with no account; a player who stays on their copied squad stays captain and gets a NEW account (no link yet). The original's links open the original only. |
| **Referees** | `POST /api/tournaments/:id/referees` makes an auth user (no profile) and a `tournament_referees` row. |
| **Auction, Wrapped, replay, WhatsApp captain button** | Read the derived team captain / the bid's account → player name. |
| **Demo store** (`src/lib/supabase/dataService.ts`) | Same model in the browser: the flag is the only record; teams carry the derived fields (`demoSyncCaptains`). |
| **Scripts** | `cf-invite.ts` makes a captain the same way (player, squad, account, flag); `cf-create-user.ts` makes organisers only. |

## Migration 0021

`migrations/0021_players_only_captains.sql`. Data first (valid under the 0020 schema), then the
schema, then the triggers; all in one file (`PRAGMA defer_foreign_keys = true`):

1. **A player for every captain account** (production: already true after the 0020 backfill, so a
   no-op there): a team captain account with no player is linked to the same-name player on its
   squad, else a player is created on that squad; a former captain account with no player is linked
   to the oldest unlinked same-name player of its tournament, else given a player on no team; a
   team's captain on no squad joins it (as Make captain; out of the catalogue).
2. **The flag**, from `teams.captain_user_id` for the last time: 1 exactly when the player's account
   captains the team they play for.
3. **`players.user_id` → `auth_users`**, in place: add `user_id_0021`, copy, drop the unique index,
   `DROP COLUMN user_id`, `RENAME COLUMN user_id_0021 TO user_id`, recreate the index.
4. **`bids.captain_user_id` → `auth_users`**, the same way (same values).
5. **`teams.captain_user_id` dropped** (with its index).
6. **Player logins** (0019): the trigger goes; a login of a player who already has an account is
   merged into it (its invites and sessions move over, the emptied login account is deleted); every
   other login becomes `players.user_id`; `player_accounts` is dropped.
7. **`profiles` rebuilt** with organiser rows only (role CHECK `= 'admin'`, no `phone`,
   `tournament_id`). Nothing references `profiles` any more by then.
8. **Triggers** (the rules above).

Why no table rebuild of `players`, `teams` or `bids` (the 0017 `match_events` pattern): `DROP TABLE`
on a table other tables reference runs their `ON DELETE CASCADE` actions even with
`defer_foreign_keys` (D1 and SQLite both: only the constraint *checks* are deferred). Rebuilding
`players` that way deletes every squad row, sale and bid. Verified on the local D1: the rebuild
pattern left 0 child rows; the in-place re-point kept them. So the referencing columns are
re-pointed in place (`ALTER TABLE ... DROP / RENAME COLUMN`, SQLite 3.35+, D1 supports them), and
only `profiles`, which nothing references after steps 3-5, is rebuilt.

Kept exactly: every `auth_users` row (same ids), so **every captain and player sign-in link and
every open session keeps working**; every bid (who bid included); squads, sales, purses, ledger,
referees. Dropped: captain and referee profiles (names and phones live on the player; typed captain
emails are not kept: the preflight counts them), `player_accounts` rows (moved), `teams.captain_user_id`.

### Preflight and checks

`migrations/backfill/` (read-only; `wrangler d1 migrations apply` never runs them):

| file | when | what |
|---|---|---|
| `0021_players_only_captains_preflight.sql` | before 0021 | 1-2 totals (per tournament: players, squad rows, teams with a captain, linked accounts, bids, bids by an account, bid tokens, referees; overall: accounts, invites, open invites, sessions, organiser and captain profiles, player logins, bids). 3a-3e: what 0021 will do beyond re-pointing (unlinked captain accounts, captains off their squad, former captains without a player, player logins, bids whose account is nobody's). 4: what it drops (captain emails, account phones that differ from the player's, referee profiles). |
| `0021_players_only_captains_checks.sql` | after 0021 | 1-2 the same totals (must match), 3 the schema (FKs to `auth_users`, no `teams.captain_user_id`, no `player_accounts`, no captain profile columns, the five triggers), 4-8 problem lists that must be empty (a captain off a squad, two captains on a squad, an orphan sign-in account, a person with an organiser profile, a referee who is a player, a non-organiser profile, a captain with no account, a bid nobody placed), 6 teams with no captain (information), 9 `PRAGMA foreign_key_check`. |

Expected on production (2026-12-09: 3 tournaments, ~147 players, 18 captain players linked, 2
former captains linked, 0 player logins, 0 referees, bids by captains, 0 matches): preflight 3a-3e
empty, 4 shows only what the owner already knows; checks identical totals (`teams_with_captain` per
tournament unchanged), every list empty, 6 empty.

### Rehearsed

- `worker/__tests__/playersOnlyCaptains.test.ts` (node:sqlite): 0001-0020, the production-shaped
  fixture (`worker/__tests__/captainFixture.ts`: two 8-team cups with linked captains, bids by
  captains, open links and sessions, Rahul sold to another team, Aiwin on no team, a referee, player
  logins; the edge cup's odd cases), the 0020 backfill, the hand links production has, preflight,
  0021, checks; links, sessions, bids, squads, purses byte-identical; the triggers; a database the
  0020 backfill never ran on.
- The API tests' database goes the same way on the local D1 (wrangler: 0001-0020 by hand, the
  fixture, the backfill, preflight, `migrations apply`, checks), and
  `worker/__tests__/http/playersOnlyCaptains.api.ts` signs in with the captains' OLD links against
  the new Worker: captain of their team, own squad's phones, bidding (own team only), bid history
  named after the players, a former captain as a player, the 0019 player login.
- e2e: the suite's database is 0001-0004 + the old seed + 0005-0020 + 0019/0020 rows + 0021
  (`e2e/run.ts`); `migration.e2e.ts` applies 0021 to production as it is today and compares links,
  sessions, accounts, bids and captains before/after with the preflight and checks;
  `captains.e2e.ts` and `regression.e2e.ts` sign in with the pre-0021 links in the browser, bid,
  read the squad's phones and open the player link.

## Rollout (production)

`docs/cloudflare/DEPLOY.md` **Part L** has the commands. Order:

1. **Time Travel bookmark** (`GET .../d1/database/<id>/time_travel/bookmark`): note it.
2. **Preflight**, read-only; keep its output; 3a-3e should be empty (show the owner anything else).
3. **Apply 0021** (comment lines stripped, then `INSERT INTO d1_migrations (name) VALUES ('0021_players_only_captains.sql')`), at a quiet time (no live auction).
4. **Push the Worker** that reads the new model (Workers Builds deploys `main`): **right after 3**.
5. **Checks**, compare with the preflight; then the smoke checks (a captain link, a player page, the
   Captains and Teams pages, a public tournament page).

**0021 goes first**, the new Worker right after: the new Worker needs the new schema (it writes
`players.user_id` with profile-less accounts, reads no `teams.captain_user_id`, never touches
`player_accounts`). **Between 3 and 4 the old Worker** still runs: organisers, public pages and
referee-less match pages work, but anything that reads a captain profile or `teams.captain_user_id`
does not: captains appear signed out (their cookie stays; they are signed in again as soon as the
new Worker is live), a captain link opened in that window says it is invalid (open it again after
the deploy), team lists and the auction console's captain columns may answer 500, and the old
Worker cannot create captains. Keep the window to the Workers Build (minutes) and do not run an
auction in it.

## Rollback

- **Code only is NOT enough** once 0021 has run: the previous Worker needs captain profiles,
  `teams.captain_user_id` and `player_accounts`. Rolling back means **D1 Time Travel restore to the
  bookmark of step 1, then redeploying the previous commit** (`git revert` the merge on `main`).
  Data written after the bookmark is lost (keep the window short; note what changed).
- Before 4 (0021 applied, deploy not pushed): restore the bookmark, done.
- A forward fix is usually smaller: the triggers and the checks say what is wrong; a captain can
  be re-made with Make captain, a link with "Share link".

## History

- 0020 (2026-12-09 in production): `players.is_captain`, `players.user_id → profiles`, the backfill
  (`migrations/backfill/0020_*`; its generator is frozen in `worker/__tests__/captainLink0020.ts`)
  linked every captain account to its player.
- 0021: this document.
