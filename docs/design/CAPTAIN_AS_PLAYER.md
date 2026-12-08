# A captain is a player (migration 0020)

The owner's rule: *"captain is also a player: their record should be matching and unique: could be
differentiated using the flag isCaptain instead of a fully separate table."*

Before 0020 a captain was a login account (`auth_users` + `profiles`, `role = 'captain'`) and,
usually, also a separate `players` row with the same name and no link between the two. The name
was typed twice, the phone entered on the Players page never reached the captain (an interim fix
matched names, `captainPhoneSql`), and nothing said which player was the captain.

## Model

| | what it is |
|---|---|
| `players` row | **the person**: name, phone, photo, position, squad. One per person. |
| `players.is_captain` (0/1) | 1 while this player captains a team. |
| `players.user_id` (NULL) | the player's captain **sign-in account** (`auth_users.id` = `profiles.id`). Unique. Kept when they stop being captain. |
| `auth_users` + `profiles` | **the credential** behind a captain-player: invite links (`invites.user_id`) and sessions (`sessions.user_id`) need a user id, so they stay exactly as they are. |
| `teams.captain_user_id` | unchanged and still the source of truth: every existing query, the auction room's bid check, the captain pages and `phoneScope` read it. |
| `player_accounts` (0019) | a **player login**: a profile-less account for a player who is not a captain (Players page link). A player has a captain account or a player login, never both (see "Player logins and referees"). |
| `tournament_referees` (0017) | referee accounts: kind `'captain'` with no tournament and no team. **Not** captains and not players: never linked, never given a player row. |

Invariant: a team's captain is the player whose `user_id` = `teams.captain_user_id`; that player
has `is_captain = 1`; nobody else does. One captain per team (one column), one player per account
(unique index), one team per captain (refused by the Worker). `is_captain` is never written by a
client: the Worker re-derives it from `teams.captain_user_id` after every change
(`worker/db/captainLink.ts`, `FLAGS_SQL`), so the two cannot drift.

A linked captain's **name and phone come from the player** everywhere a captain is listed
(`GET /api/admin/captains`, `GET /api/captains`, the session payload, invite links). Accounts not
linked to a player (from before 0020, or captaining no team) fall back to `profiles.display_name`
and `profiles.phone`, then the old same-name player number (`captainPhoneSql`, now only for
unlinked accounts). Renaming a linked player also renames the account (`profiles.display_name`), so
bid history, the platform console and old sessions show the same name.

**Phone: one number.** `PATCH /api/admin/captains/:id {phone}` writes the linked player's phone; the
Players page edits the same column. `profiles.phone` of a linked captain is no longer read (left as
it was, for rollback). Privacy is unchanged: `players.phone` stays in `PRIVATE_COLUMNS` and
`phoneScope` (admins see every number; a captain sees their own squad's, which now includes their
own; the public and other captains see none). `is_captain` and `user_id` are public, like
`teams.captain_user_id` already was.

## Flows

| flow | what happens |
|---|---|
| **Make captain** `POST /api/players/:id/captain {team_id?}` (Players page crown button, Teams page edit dialog) | The player must be on that team's squad, or on no team (then `team_id` names the team; they join the squad as `assignment_type 'captain'`, price 0, within `max_squad_size`, leaving the auction catalogue if they were in the pool; refused while in the ring). Withdrawn players, players on another team, and players who captain another team are refused (409). The account is `players.user_id` if they have one; else their **player login** (0019) if they have one, converted into the captain account (`converted_player_login: true`, see below); else a new one (no password, the player's name, no link yet). `teams.captain_user_id` points at it; flags re-derived. One D1 batch. |
| **Change captain** (the same call on another squad player) | The previous captain's account is **not deleted and not revoked**: it keeps its links and sessions, but captains nothing, so it can no longer bid for the team or see squad phones (every check reads `teams.captain_user_id`). Its player keeps `user_id`, so making them captain again reuses the same account and the same links. Revoke the old link on the Captains page if it should stop signing in. Other captains' links and sessions are never touched. |
| **Create captain by name** `POST /api/admin/captains` (Captains page) | Keeps its contract (an invite link, 409 when the team has a captain). The player of this tournament with that name (case and outer spaces ignored) on this team, else on no team, becomes the captain (as above); with none, a player is added to the team (pre-registered, all-rounder). A same-name player on another team: 409 instead of a duplicate. `phone` becomes the player's number. |
| **Teams page PATCH** `captain_user_id` | Still accepted (accounts with no player, or none). Flags re-derived; an account that captains another team is refused (409). |
| **CSV teams import** with `captain_name` | Accounts and links as before; each is linked to the same-name player if the players are already in (a player login that player had is merged into the new captain account, see below). No player is created, so the players CSV imported next does not duplicate the captains: `POST /api/admin/import/players` and `POST /api/players` link any unlinked team captain account to the new player of the same name (`RECONCILE_SQL`). |
| **Delete a team** | The captain's player stays, unflagged; the account stays. |
| **Delete a player** who captains | Allowed; the team keeps its captain account, shown by the account's name (the Players page warns). |
| **Move a captain off their team** (Players page) | Refused (409): hand the captaincy on first. |
| **Platform: delete a captain account** | The player stays, `user_id` set to NULL by the foreign key, flag cleared (`STALE_FLAGS_SQL`). |
| **Duplicate tournament** | Captain accounts are re-created per copy as before; the copied captain player's `user_id` points at the copy's account, `is_captain` kept. |
| **Demo store** (`src/lib/supabase/dataService.ts`) | Same model: `makeCaptain`, `getCaptains` from the players, flags re-derived on team changes; the seeded demo captain signs in for the first player of their team. Supabase (legacy) answers "needs the Cloudflare backend". |

## Player logins (0019) and referees (0017)

The player module (`docs/design/MATCHDAY.md`) gives a player a private sign-in link from the Players
page: a profile-less auth user linked in `player_accounts` (Actor role `'player'`, may only change
their photo). A captain is a player, so the rule is **one person, one account**:

| case | what happens |
|---|---|
| **Link for a captain-player** (`players.user_id` set: a captain, or a former captain) `POST /api/admin/players/:id/login-link` | The link is made for their **captain account** (`kind: 'captain'`; same invites as the Captains page, the newest 5 stay active like *share*). No `player_accounts` row is ever made for them, even in a race with Make captain (the insert is guarded). The Players page button and dialog say "Captain link"; `DELETE .../login-link` revokes that account's links and ends its sessions (as Revoke on the Captains page); `GET /api/admin/player-links` lists them with `kind: 'captain'`. |
| **A player with a player login is made captain** (Make captain, or Create captain by name picking that player) | The login account **becomes** the captain account: a `profiles` row (role `'captain'`, the tournament, the player's name) is added to the same auth user, `players.user_id` and `teams.captain_user_id` point at it, and its `player_accounts` row is deleted *after* the profile exists (so the 0019 trigger, which only deletes profile-less `@invite.invalid` users, keeps it). Every link and session they already had keeps working and now signs in as the captain (who also has their player page). Nothing is revoked silently; revoke on the Captains / Players page if a link should stop. |
| **A captain account is linked by name to a player who has a player login** (CSV teams import + `RECONCILE_SQL`, or the backfill) | The login is **merged** into the captain account (`mergeLoginSql`): its invites, then its sessions, move to the captain account (same ids, still valid; they now sign in as the captain), then its `player_accounts` row goes, and the 0019 trigger deletes the now empty profile-less login user. |
| **A signed-in captain** whose account is linked to a player | They are that player too: `SessionPayload.player` and `Actor.player` are filled, so `/t/:slug/me` (stats, fixtures, "Change photo" for their own player only, `POST /api/player/photo`) works, the captain rail shows **My card**, and `/me` links back to the captain pages. It grants nothing else (no player-only route exists beyond the photo). |
| **A captain account that captains nothing any more** (captaincy handed on) | Its links still sign in; it lands on `/t/:slug/me` (its player page) instead of the empty captain squad. |
| **Lineups, match events, stats** | The captain-player is on their squad like anyone, so the lineup editor, the captain pages, the referee console and the stats list them; no special case. |
| **Referees** (`tournament_referees`: kind `'captain'`, `profiles.tournament_id` NULL, no team) | Never captain a team (`captain_user_id` must be a captain *of the tournament*), so the Worker never links them. The SQL also excludes them explicitly (`NOT_REFEREE_OR_LOGIN` in `captainLink.ts`): the backfill never links them nor makes a player for them, even with a same-name player or if one were forced onto a team, and the dry run and check 6 do not list them as orphan captains. Player logins (profile-less) are excluded the same way. |

The 0019 trigger never removes a captain account: every flow keeps a profile on it (conversion adds
the profile before deleting the `player_accounts` row; captain accounts never get a
`player_accounts` row otherwise).

Unchanged: invite links (`/api/auth/invite`), sessions, bidding (`worker/auction/rules.ts` checks
`teams.captain_user_id`), the auction room, the randomiser and open pack, Wrapped, replay, squads,
wallets, bids, `phoneScope`. None of them reads the new columns.

## Migration and backfill

`migrations/0020_captain_is_player.sql`, additive:

```sql
ALTER TABLE players ADD COLUMN is_captain INTEGER NOT NULL DEFAULT 0 CHECK (is_captain IN (0, 1));
ALTER TABLE players ADD COLUMN user_id TEXT REFERENCES profiles(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX idx_players_user ON players(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_players_captain ON players(tournament_id) WHERE is_captain = 1;
```

The live Worker never reads these columns, so 0020 can go first.

`migrations/backfill/` (not numbered migrations: `wrangler d1 migrations apply` never runs them):

| file | what |
|---|---|
| `0020_captain_is_player_dryrun.sql` | read-only. One row per captain account (referee accounts and player logins left out): `already_linked`, `link` (with the matched player, their squad, whether the account's phone would be copied), `create`, `skip_orphan`; warnings (`on_captain_team = 0`, `same_name_captains > 1`, `squad_full`), and `player_login` / `player_login_links` / `player_login_sessions` (the matched player's own player login, merged); then per-tournament totals (players, squad rows, sold, spent tokens, bids, player logins, referee accounts) to compare before / after. No phone numbers, only whether one exists. |
| `0020_captain_is_player_backfill.sql` | the backfill, **generated** from `worker/db/captainLink.ts` (`captainBackfillSql()`; a unit test fails when the file and the code differ). |
| `0020_captain_is_player_checks.sql` | read-only checks after applying (7: no player with both a captain account and a player login, or linked to a referee). |

Backfill rules (every tournament):

1. **Link.** For each account that captains a team: the player of the same tournament with the
   same name (case and outer spaces ignored), not linked yet, preferring one on the captain's team,
   then one on no team, then one elsewhere; the oldest first. Set `players.user_id`; copy the
   account's phone **only if the player has none**. Run twice (a second pass resolves two same-name
   captain accounts; normally a no-op). `UPDATE OR IGNORE`, so the unique index can never fail it.
   Referee accounts and player logins are never captain accounts here.
1c. **Merge player logins.** A player just linked who had a player login (0019): its links and
   sessions move to the captain account, its `player_accounts` row goes (and, by the 0019 trigger,
   the emptied login user).
2. **Create.** A team captain account with no such player gets a player row (id = the account id,
   so it is recognisable; name and phone from the account; pre-registered, all-rounder).
3. **Squad.** That created player joins the captain's squad (`assignment_type 'captain'`, price 0,
   no wallet change), only while nobody has edited it since (`created_at = updated_at`), so a re-run
   never puts back a captain an organiser moved.
4. **Flags** from `teams.captain_user_id`.

It never touches sales, wallets, token history, bids or existing squad rows. The only rows it
deletes are the `player_accounts` rows of step 1c and their emptied login users (their links and
sessions moved first). It is idempotent: a second run changes nothing (tested).

**Referees** are excluded from every step and from the orphan lists: a referee account is
`profiles.role = 'captain'` with `tournament_id` NULL, captains no team, and is in
`tournament_referees`; before this change the dry run would have shown it as a `skip_orphan` with no
tournament. Both the dry run's account list and check 6 now skip any account in
`tournament_referees` or `player_accounts`.

**Orphans** (captain accounts that captain no team) are left exactly as they are: not linked, not
deleted, links untouched. The dry run lists them with the same-name player, if any; check 6 lists
them afterwards with their open link count. In SpaceBar Cup: *Aiwin Manuel Benny* (no team, no
player) and *Rahul Raj K* (no team; his player was sold to Switch FC). For the owner to decide:
delete the account (platform console), or keep it. If Rahul should captain, use **Make captain**
on his player: that makes a new account (his orphan account stays unlinked).

Expected on production (from the public endpoints, 2026-12-06): SpaceBar Cup, 8 `link` (each team's
captain is a pre-registered player on their own team), 0 `create`, 2 `skip_orphan`, and no row for
any referee account. Player logins made since 0019 (2026-12-09) show as `player_login = 1` on the
`link` row of a captain whose player has one. The other tournaments are unknown until the dry run.

## Order of rollout

1. Apply `0020_captain_is_player.sql` (additive; the live Worker ignores it). **Required before the
   deploy**: the new Worker's session lookup and captain queries read `players.user_id`.
2. Deploy the Worker. Until the backfill runs, every captain is "not linked" and behaves exactly as
   before (account name, account phone, then the same-name fallback).
3. Run the dry run, show the owner, then apply the backfill and run the checks
   (`docs/cloudflare/DEPLOY.md` Part K).

## Rollback

- **Code:** the previous Worker ignores both columns; redeploying it is safe at any point. Captain
  numbers saved after the deploy live on the player; the previous Worker finds them by name for a
  captain without an account number (its `captainPhoneSql`), so they keep working.
- **Backfill data:** `UPDATE players SET user_id = NULL, is_captain = 0;` unlinks everything (the
  Worker then falls back to the account name and phone). Players the backfill created have
  `id = user_id` before that update: list them with `SELECT id, full_name FROM players WHERE id = user_id`
  and delete them only if the owner wants (deleting removes their squad row too). Copied phones
  stay on the players (the account still has its own). Merged player logins (step 1c) are not
  restored by this: their links stay on the captain account and keep signing in as the captain;
  only a Time Travel restore brings the separate login back.
- **Conversions** (a player login made captain after the deploy) stay captain accounts with their
  links; the previous Worker treats them as ordinary captain accounts.
- **Schema:** the columns stay (harmless). `DROP COLUMN` is not possible for `user_id` (foreign key);
  a full undo is a D1 Time Travel restore to the bookmark taken before 0020.

## Not done (follow-ups)

- A players CSV that repeats a captain created by name (Captains page) adds a second player with the
  same name (the import already warns about duplicate names). Importing players first, or importing
  teams with `captain_name`, avoids it.
- Undoing a sale of a captain who was bought at auction takes them off their squad while they stay
  captain (check 4 lists such cases).
