# Deploying to Cloudflare

Three runbooks in one page (plus the small rollouts, newest first: **Part L** captains are players
only `0021`, **Part K** captain is a player `0020` + backfill, **Part J** player phone `0011`,
**Part I** auction phases `0010`, **Part H** auction automation `0009`):

- **Part G: Google-only rollout** (migration `0008`: organisers sign in with Google only, no
  passwords, a break-glass recovery link). Production today has `0001`-`0007`. **Next to run.**
- **Part A: rollout of the multi-tenant platform** (migrations `0005`, `0006`, `0007`: multi-tenancy,
  auth platform with Google sign-in and the `/platform` console, bring-your-own storage). **Done**
  (December 2026); kept as the record. Its password steps no longer apply after Part G.
- **Part B: first-time setup of a fresh environment** (empty database, no data copied).

Related: schema and backfills [MIGRATION.md](./MIGRATION.md) · limits [FREE_TIER.md](./FREE_TIER.md) ·
Google [GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md) · buckets [BYO_STORAGE.md](./BYO_STORAGE.md) ·
console [../PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md) · design
[../design/AUTH_PLATFORM.md](../design/AUTH_PLATFORM.md), [../design/MULTI_TENANT.md](../design/MULTI_TENANT.md) ·
CSV rules [BULK_IMPORT.md](./BULK_IMPORT.md).

| Resource | Name | Notes |
|---|---|---|
| Worker (app + API) | `tourney` | `wrangler.jsonc` → https://tourney.samadmj4.workers.dev |
| D1 database | `tourney` | id `aff6a331-9515-423e-803f-fc2e2d332c77`, APAC |
| R2 bucket | `tourney-media` | APAC. Platform storage; tournaments may bring their own ([BYO_STORAGE.md](./BYO_STORAGE.md)) |
| Durable Object | `AuctionRoom` | SQLite-backed (`new_sqlite_classes`), one per tournament |
| Worker (public demo) | `tourney-demo` | `wrangler.demo.jsonc`, static assets only → https://tourney-demo.samadmj4.workers.dev |

Account id `41a4ec479abec7959c5e7004ef851e5e` is set in both wrangler configs.

## Configuration reference

Everything the Worker reads. **Vars** live in `wrangler.jsonc` (committed; a deploy overwrites vars that
are set only in the dashboard, unless `--keep-vars` is used). **Secrets** are set on the Worker and survive deploys. Never commit a
secret value.

| Name | Kind | Required | Current / value | Used for |
|---|---|---|---|---|
| `BETTER_AUTH_SECRET` | secret | **Yes**. Declared in `secrets.required`: a deploy is refused while it is missing (a dry run is not). | 32 random bytes, base64 (`openssl rand -base64 32`) | HMAC key of the organiser session cookie. Used by the hand-rolled engine too (the name is historical). Lost or changed: every organiser signs in again, captains unaffected. Keep it in the password manager. Off localhost, unset = sign-in answers 503. |
| `CRED_KEK_V1` (`CRED_KEK_V2`, ...) | secret | No | 32 random bytes, base64 | Encrypts the keys of buckets that owners connect. Unset: connecting a bucket answers 503 and everyone keeps using R2. The highest version seals new rows; never delete a version a row still uses ([BYO_STORAGE.md](./BYO_STORAGE.md) "Rotating"). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secrets | **Yes, for any organiser to sign in** | From [GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md) | "Continue with Google", the **only** organiser sign-in. Both set **and** the console switch on = sign-in works; otherwise the sign-in page says "Sign-in is temporarily unavailable" (captains unaffected). |
| `SIGNUP_MODE` | var | | `open` | Whether a first Google sign-in creates an account: `open`, `invite` (needs a co-admin invite link) or `closed`. The kill switch: the effective mode is the stricter of this and the console setting. |
| `BETTER_AUTH_URL` | var | | `https://tourney.samadmj4.workers.dev` | Public origin: cookie scope and the Google redirect URI (`<origin>/api/auth/callback/google`). Must match what is registered in Google. On localhost the request origin is used. |
| `DEFAULT_TOURNAMENT_SLUG` | var | | `tourney-cup-2026` | Target of old links and of `GET /api/tournament` without a slug. |
| `RATE_LIMITS` | var | | `on` | D1 rate limits. `off` is honoured only on localhost (API tests). |
| `SESSION_TTL_DAYS` | var | | `14` | Organiser session lifetime (captain invite sessions: 30 days). |
| `MEDIA_PUBLIC_BASE` | var | | `/media` | Prefix of media URLs written for platform R2 uploads. |
| `GOOGLE_OAUTH_MOCK`, `STORAGE_TEST_LOOPBACK` | tests only | **Never set** | | Honoured only when the request host is localhost. |
| `TURNSTILE_SECRET` | secret | **No longer read** | still set on production | Turnstile (the sign-up bot check) went with password sign-up. Delete it after Part G (G7). `TURNSTILE_SITE_KEY` and `PASSWORD_HASH_ITERATIONS` were removed from `wrangler.jsonc`. |

## API helpers (this Mac is not logged in to wrangler)

Production D1 changes and Worker secrets go through the **Cloudflare API**. `npx wrangler login` is
not set up here, and Workers Builds does the deploys. In a Claude session the same calls go through
the Cloudflare API tool (same method, path and body). From a shell:

```sh
export CF_ACCOUNT=41a4ec479abec7959c5e7004ef851e5e
export CF_DB=aff6a331-9515-423e-803f-fc2e2d332c77
export CF_API="https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT"
# CLOUDFLARE_API_TOKEN must already be in the environment. Needs: D1 Edit, Workers Scripts Edit,
# and (for the Turnstile widget) Account > Turnstile > Edit. Never put it in a file or a commit.

cf()     { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' "$@"; }
d1()     { jq -n --arg sql "$1" '{sql: $sql}' | cf -X POST "$CF_API/d1/database/$CF_DB/query" --data @-; }
d1file() { d1 "$(sed '/^[[:space:]]*--/d' "$1")"; }   # drops full-line comments (two contain a ';')
# put_secret NAME: the value is read from the environment variable NAME, so it is not in argv or history
put_secret() { jq -n --arg n "$1" '{name: $n, text: env[$n], type: "secret_text"}' | cf -X PUT "$CF_API/workers/scripts/tourney/secrets" --data @-; }
```

A successful `d1` response has `"success": true` and one entry in `result` per statement.

---

# Part L: captains are players, and only players (0021)

Design: [../design/CAPTAIN_AS_PLAYER.md](../design/CAPTAIN_AS_PLAYER.md). Needs the owner's go-ahead
for the migration and for the push. **0021 first, the Worker right after** (the new Worker needs the
new schema; the old one cannot sign captains in once 0021 ran). Pick a quiet time: no live auction,
not during matches.

| change | effect |
|---|---|
| `players.user_id` → `auth_users(id)` (was `profiles`), `bids.captain_user_id` → `auth_users(id)` | re-pointed in place, same values |
| `teams.captain_user_id` | dropped: the flag `players.is_captain` is the only record of a captain |
| `player_accounts` (0019) | dropped: its links became `players.user_id` |
| `profiles` | organisers only (captain and referee rows gone; `phone`, `tournament_id` gone) |
| five triggers | a captain is on a squad, one per squad, leaving the squad ends it, a deleted player takes their account |

Every `auth_users` row stays (same ids), so every captain and player link and every open session
keeps working. Bids and who bid are unchanged.

**L1. Bookmark and baseline** (keep the bookmark; it is the rollback):

```bash
cf "$CF_API/d1/database/$CF_DB/time_travel/bookmark" | jq -r .result.bookmark   # write it down
d1 "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1"                     # 0020_captain_is_player.sql
```

**L2. Preflight (read-only), save the output, show the owner anything unusual:**

```bash
d1file migrations/backfill/0021_players_only_captains_preflight.sql | jq '[.result[] | .results]' > preflight-0021.json
```

`[0]` per-tournament totals and `[1]` overall totals: the checks print the same columns. `[2]`-`[6]`
(3a-3e) list what 0021 does beyond re-pointing: expected **empty** on production (every captain
account linked by the 0020 backfill; 0 player logins; every bid by a linked captain). A
`3b_team_loses_captain` row means a team whose captain plays for another team or is withdrawn: fix it
first with Make captain, or accept that the team has no captain afterwards. `[7]` (4) counts what is
dropped on purpose: captain emails typed on the Captains page (nothing used them), account phones
that differ from the player's (the player's number already is the captain's number since 0020),
referee profiles.

**L3. Apply 0021, record it:**

```bash
d1file migrations/0021_players_only_captains.sql
d1 "INSERT INTO d1_migrations (name) VALUES ('0021_players_only_captains.sql')"
```

If the apply errors, nothing is recorded: restore the L1 bookmark before trying again (a partly
applied run cannot be repeated: its first column changes would already be there).

**L4. Push the Worker** (the merge to `main`; Workers Builds deploys in a few minutes). Between L3 and
the deploy, the old Worker shows captains as signed out (cookies stay; they are signed in again once
the new Worker is live), says captain links are invalid (open again after the deploy), cannot make
captains, and its team / auction captain columns may answer 500. Organisers, public pages and
matches are unaffected.

**L5. Checks (read-only), compare with L2:**

```bash
d1file migrations/backfill/0021_players_only_captains_checks.sql | jq '[.result[] | .results]' > checks-0021.json
```

`[0]` and `[1]` equal the preflight's `[0]` and `[1]` (`teams_with_captain`, `linked_accounts`,
`bids`, `bids_by_an_account`, `bid_tokens`, `referees`; `auth_users`, `invites`, `open_invites`,
`sessions`, `organiser_profiles`, `bids`), except `players` / `squad_rows` by what 3a-3c listed and
`captain_profiles` / `player_logins` (now 0). `[2]` lists two rows (`bids.captain_user_id` and
`players.user_id` → `auth_users`); `[3]` says `teams_captain_column 0`, `player_accounts_table 0`,
`profile_captain_columns 0` and the five triggers. `[4]`-`[9]` and `[11]`-`[13]` must be **empty**
(a captain off a squad, two captains on a squad, orphan accounts, a person with an organiser
profile, a referee who is a player, a non-organiser profile, a captain with no account, a bid
nobody placed, `foreign_key_check`); `[10]` lists teams with no captain (information; expected
empty).

**L6. Smoke** (live site): a captain's link (one they already have) signs in and lands on their
squad, which shows their players and WhatsApp buttons; Admin → Captains lists one captain per team
with their links active; Admin → Teams → edit a team: the captain picker lists players; Admin →
Players: the crown on each captain, "Captain link" on them, "Player link" on the others; a player's
link opens `/t/<slug>/me`; the public tournament page and `/t/<slug>/live`.

**Rollback:** code alone is not enough after L3 (the previous Worker needs the captain profiles,
`teams.captain_user_id` and `player_accounts`). Restore D1 Time Travel to the **L1 bookmark**, then
redeploy the previous Worker (revert the merge on `main` and push): every write since L1 is lost, so
keep L3-L6 short and note anything organisers changed meanwhile. Before L4 is pushed, restoring the
bookmark is enough.

---

# Part K: a captain is a player (0020 + backfill)

Design: [../design/CAPTAIN_AS_PLAYER.md](../design/CAPTAIN_AS_PLAYER.md). Two steps with a review in
between: the additive migration (before the deploy), then the backfill (after the deploy, after the
owner has seen the dry run).

| column | meaning |
|---|---|
| `players.is_captain` (0/1, default 0) | 1 while the player captains a team (derived from `teams.captain_user_id` by the Worker) |
| `players.user_id` (NULL, unique, FK `profiles(id) ON DELETE SET NULL`) | the player's captain sign-in account |

**K1. Bookmark and baseline** (Time Travel; keep the bookmark next to the earlier ones):

```bash
cf "$CF_API/d1/database/$CF_DB/time_travel/bookmark" | jq -r .result.bookmark   # write it down
d1 "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1"                     # 0019_player_accounts.sql
```

**K2. Apply 0020** (safe with the live Worker: it never reads the columns; required before K3: the
new Worker's session lookup reads `players.user_id`):

```bash
d1file migrations/0020_captain_is_player.sql
d1 "INSERT INTO d1_migrations (name) VALUES ('0020_captain_is_player.sql')"
d1 "SELECT COUNT(*) AS n, SUM(is_captain) AS flagged, COUNT(user_id) AS linked FROM players"   # flagged 0, linked 0
d1 "SELECT name FROM sqlite_master WHERE name IN ('idx_players_user', 'idx_players_captain')"   # both
```

**K3. Deploy the Worker** (push the branch; Workers Builds deploys). Until the backfill, every
captain is "not linked" and shows exactly as before (account name, account phone, same-name
fallback). Smoke: Admin → Captains lists every captain; Teams shows names; a captain link signs in.

**K4. Dry run (read-only), then show the owner:**

```bash
d1file migrations/backfill/0020_captain_is_player_dryrun.sql | jq '.result[0].results'   # one row per captain account
d1file migrations/backfill/0020_captain_is_player_dryrun.sql | jq '.result[1].results'   # per-tournament totals: save them
```

Expect for SpaceBar Cup (`db21484e-74c0-46f8-b38a-c2377f580d12`): 8 × `link` with
`on_captain_team = 1`, 0 × `create`, 2 × `skip_orphan` (Aiwin Manuel Benny, Rahul Raj K). Referee
accounts (0017, kind 'captain' with no tournament) and player logins (0019) are not captain accounts:
they have no row (a row with an empty `tournament` would mean something else: stop and look). A
`link` row with `player_login = 1` is a captain whose player already has a Players-page login: the
backfill merges it into the captain account (its `player_login_links` open links and
`player_login_sessions` sessions keep working and sign in as the captain from then on). Read every
`create` row (a player will be added to that squad; `squad_full = 1` means past max_squad_size), any
`link` with `on_captain_team = 0` (the captain's player plays elsewhere or is in the pool; linked
anyway, squad not changed) and any `same_name_captains > 1`. Orphans are never touched: ask the owner
what to do with them (keep, or delete the account in the platform console).

**K5. Apply the backfill** (idempotent; never deletes; no sales, wallets, bids or existing squad
rows change):

```bash
d1file migrations/backfill/0020_captain_is_player_backfill.sql
```

**K6. Checks:**

```bash
d1file migrations/backfill/0020_captain_is_player_checks.sql | jq '[.result[] | .results]'
```

Results 1 (team captain without player), 2 (flag mismatch), 5 (cross-tournament link) and 7 (a
player with two accounts) must be empty. 3 and 4 are the warnings K4 already showed. 6 lists the
orphans left unlinked, with their open link count (no referees). Then re-run the dry run's second
query and compare with K4: `players_linked` and `players_flagged` went up by the links + creates;
`squad_rows` and `players` went up by the creates only; `player_logins` went down by the `link` rows
with `player_login = 1`; `referee_accounts`, `sold`, `spent_tokens` and `bids` are unchanged. The dry run's first query now says
`already_linked` for every team captain.

Smoke: Admin → Players → filter **Captains** shows one per team with the crown badge, and their
key button says "Captain link"; Admin → Captains shows the player's name and number; a captain link
opened before the backfill still signs in and lands on My Squad, whose rail has **My card** (their
player page); a referee link still opens the referee console; the auction console's captain links
still copy.

**Rollback:** code: redeploy the previous Worker (it ignores the columns). Data:
`d1 "UPDATE players SET user_id = NULL, is_captain = 0"` unlinks everything (players the backfill
created have `id = user_id`; list them first with
`d1 "SELECT id, tournament_id, full_name FROM players WHERE id = user_id"` and delete them only if the
owner asks). Merged player logins stay merged (their links sign in as the captain). Full undo:
Time Travel restore to the K1 bookmark (loses every write since).

---

# Part J: player phone numbers (0011)

`0011_player_phone.sql` is additive (one nullable column, no default, no backfill), so it is safe
to apply **before** pushing, and the Worker live now keeps working against it (it never reads the
column). Apply it before the deploy: the new Worker reads and writes `players.phone` on every
player create / update / import (`no such column: phone` until 0011 has run).

| column | meaning |
|---|---|
| `players.phone` (NULL) | the player's phone (WhatsApp) number, stored as `+<country code><number>`, 8-15 digits (`+919876543210`). Normalised by the Worker (`src/lib/phone.ts`; 10 digits without a code get `+91`, `DEFAULT_COUNTRY_CODE`); a CHECK refuses anything else |

**Private.** Only the tournament's owner, co-admins and platform admins (every player), and the
captain of the player's team (their own squad, with a WhatsApp button) get `phone` back
(`worker/context.ts` `phoneScope`). `decodeRow` drops it from every other answer
(`worker/schema.ts` `PRIVATE_COLUMNS`): the public pages, the big screen, the live auction
snapshot and its realtime pushes, other captains, Wrapped. Duplicating a tournament copies the
numbers into the owner's copy.

```bash
d1 "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1"          # 0010_auction_phases.sql
d1file migrations/0011_player_phone.sql
d1 "INSERT INTO d1_migrations (name) VALUES ('0011_player_phone.sql')"
d1 "SELECT COUNT(*) AS n, COUNT(phone) AS with_phone FROM players"    # n = all players, with_phone 0
d1 "SELECT sql FROM sqlite_master WHERE name = 'players'"             # ends with: phone TEXT CHECK (...)
```

Smoke check after the deploy: Admin → Players → edit a pre-registered player, Phone `98765 43210`,
save; the list shows `+91 98765 43210`. Signed out, `GET /api/tournaments/<id>/players` has no
`phone` key; that team's captain sees the WhatsApp button on **My Squad**.

Rollback: the previous Worker ignores the column; nothing to undo. To wipe the numbers:
`d1 "UPDATE players SET phone = NULL"`. Removing the column altogether (only with the previous
Worker live, which never reads it): `d1 "ALTER TABLE players DROP COLUMN phone"` and
`d1 "DELETE FROM d1_migrations WHERE name = '0011_player_phone.sql'"`.

---

# Part I: randomiser round and squad reveal (0010)

`0010_auction_phases.sql` is additive (two columns; the default means "live auction", so every
existing auction carries on unchanged). Apply it **before** pushing: the new Worker reads
`auctions.phase` on every auction command (bids included), so a bid on the new code fails until
0010 has run. Design: [../design/ROUNDS_AND_REVEAL.md](../design/ROUNDS_AND_REVEAL.md).

| column | meaning |
|---|---|
| `auctions.phase` (`'auction'`) | `auction` → `randomiser` (the turn-by-turn "open pack" round for unsold players) → `squad_reveal` → `done`. Nominate / bid / sell / unsold / randomise / requeue answer 409 `wrong_phase` outside `auction`; auto sell / auto draw only act in `auction` |
| `auctions.phase_state` (NULL) | JSON of the current phase: `RandomiserRoundState` (turn order, turn, lap, picks, done) or `SquadRevealState` (order, index, step_at) |

New commands on `POST /api/tournaments/:id/auction/:op`: `round_start`, `open_pack` (the current
team's captain or an admin), `round_skip`, `round_end`, `remove_player`, `reveal_start`,
`reveal_goto`, `reveal_end` (admin).

```bash
d1 "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1"          # 0009_auction_automation.sql
d1file migrations/0010_auction_phases.sql
d1 "INSERT INTO d1_migrations (name) VALUES ('0010_auction_phases.sql')"
d1 "SELECT phase, phase_state FROM auctions LIMIT 1"                   # auction, null
```

Rollback: the previous Worker ignores both columns. If an auction was left in another phase,
`d1 "UPDATE auctions SET phase = 'auction', phase_state = NULL WHERE tournament_id = '<id>'"`.

---

# Part H: auction automation and the randomiser (0009)

`0009_auction_automation.sql` is additive (four columns with defaults), so the order does not
matter for safety, but apply it **before** pushing: the new auction commands (automation,
randomise) need the columns.

| column | meaning |
|---|---|
| `auctions.bid_reset_seconds` (15) | the clock after each bid; `timer_seconds` still opens a lot (new tournaments: 20) |
| `auctions.auto_sell` (0) | the AuctionRoom sells to the leader when the clock runs out (unsold with no bids) |
| `auctions.auto_draw` (0) | the AuctionRoom draws the next player 8 s after each sale / unsold |
| `auction_players.allocation` (NULL) | `'random'` for players the randomiser placed (free, no bids) |

```bash
d1 "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1"          # 0008_google_only.sql
d1file migrations/0009_auction_automation.sql
d1 "INSERT INTO d1_migrations (name) VALUES ('0009_auction_automation.sql')"
d1 "SELECT bid_reset_seconds, auto_sell, auto_draw FROM auctions LIMIT 1"   # 15, 0, 0
```

Automation runs on a Durable Object alarm (one per tournament), through the same command queue
as everyone else, so it works with no screen open. Timing rules: `src/lib/auction/clock.ts`.

---

# Part G: Google-only rollout (0008)

Organisers sign in with **Google only** (password sign-in measured 8-12 ms CPU on production against
the 10 ms Free limit; Google 3-5 ms). Migration `0008_google_only.sql` adds one column
(`auth_accounts.email`, the Google address shown on `/account`), deletes every `credential` row
(passwords) and sets `auth_users.password_hash` to the placeholder `!no-password` (and
`must_change_password` to 0) on every account. Google account rows and **all sessions are left
alone**: everyone signed in stays signed in, captains keep their links.

**Migrate first, deploy second.** The new Worker reads and writes `auth_accounts.email`, so a
Google sign-in on the new code fails until 0008 has run. The Worker live now is unaffected by 0008
except that password sign-in stops working (there are no hashes left), which is the point; Google
sign-in keeps working on it. Keep the gap short.

## G0. Before you start

| Check | How |
|---|---|
| Branch green | `npm run cf:check`, `npm run test:api`, `npm run e2e` (the migration spec applies 0008 to a copy of production as it is today). |
| Google on and working | `curl -s https://tourney.samadmj4.workers.dev/api/auth/me \| jq .config.google` → `true`. Sign in with Google once in a private window. |
| Your account has Google | `d1 "SELECT u.email, a.account_id FROM auth_accounts a JOIN auth_users u ON u.id = a.user_id WHERE a.provider_id = 'google'"` lists `admin@tourney.app`. |
| Who would be locked out | `d1 "SELECT u.email FROM auth_users u JOIN profiles p ON p.id = u.id WHERE p.role = 'admin' AND NOT EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'google')"`: organisers with only a password. Expected: none. Anyone listed needs a recovery link after the rollout ([PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), "Lockout recovery"). |
| Quiet window | `d1 "SELECT COUNT(*) AS live FROM auctions WHERE status = 'active'"` → `0`. |
| Owner's go-ahead | Workers Builds deploys on push to the deploy branch. |

## G1. D1 Time Travel bookmark

```sh
cf "$CF_API/d1/database/$CF_DB/time_travel/bookmark"      # result.bookmark
date -u +%FT%TZ                                           # write both down
```

## G2. Apply 0008 (comments stripped)

```sh
d1file migrations/0008_google_only.sql | jq '[.success, (.result | map(.success) | all)]'   # [true,true]
```

`d1file` drops the full-line comments (D1's `/query` takes the statements). Three statements: one
`ALTER TABLE`, one `DELETE`, one `UPDATE`. The `ALTER` is not repeatable; the two data statements
are (run them again by hand if the call failed after the `ALTER`). **Any error: stop**, check what
exists (`d1 "SELECT name FROM pragma_table_info('auth_accounts')"`) and, if in doubt, restore the
bookmark.

## G3. Record it

```sh
d1 "INSERT INTO d1_migrations (name) VALUES ('0008_google_only.sql')"
```

## G4. Verify

D1 limits compound `SELECT`s, so one simple query per check:

```sh
d1 "SELECT name FROM d1_migrations WHERE name = '0008_google_only.sql'"                       # 1 row
d1 "SELECT COUNT(*) AS n FROM pragma_table_info('auth_accounts') WHERE name = 'email'"        # n = 1
d1 "SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'credential'"                 # n = 0
d1 "SELECT COUNT(*) AS n FROM auth_users WHERE password_hash <> '!no-password'"               # n = 0
d1 "SELECT COUNT(*) AS n FROM auth_users WHERE must_change_password <> 0"                     # n = 0
d1 "SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'google'"                     # same as before (1)
d1 "SELECT u.email FROM auth_accounts a JOIN auth_users u ON u.id = a.user_id WHERE a.provider_id = 'google'"   # admin@tourney.app
d1 "SELECT COUNT(*) AS n FROM auth_sessions"                                                  # unchanged by 0008
d1 "SELECT COUNT(*) AS n FROM sessions"                                                       # unchanged (captains)
d1 "SELECT email, platform_role FROM auth_users WHERE platform_role = 'admin'"                # admin@tourney.app, admin
```

(If `pragma_table_info` is refused, use `PRAGMA table_info(auth_accounts)` and look for `email`.)
Any other value: stop and restore the bookmark (G8) before deploying.

## G5. Push

Merge `feat/google-only` into the deploy branch and push (owner's go-ahead). Workers Builds deploys
`tourney` and `tourney-demo`; it does not run migrations (G3 recorded 0008).

## G6. Smoke checks

| # | Check | Expect |
|---|---|---|
| 1 | A browser that was signed in before | Still signed in. `/account` shows **Google** with "Its address shows here after your next Google sign-in" until you sign in with Google again. |
| 2 | `curl -s https://tourney.samadmj4.workers.dev/api/auth/me \| jq .config` | `"google": true`, `"signup": "open"`, no `turnstile_site_key`. |
| 3 | `curl -si -X POST https://tourney.samadmj4.workers.dev/api/auth/login -H 'content-type: application/json' -H 'origin: https://tourney.samadmj4.workers.dev' --data '{}'` (also `/api/auth/signup`, `/api/auth/password`) | `410`, `"code":"password_sign_in_removed"`. |
| 4 | `/login` and `/signup` in a private window | Only "Continue with Google" and "Tourney uses Google to sign in"; no email or password field. |
| 5 | Sign out; **Continue with Google** with the owner's Google account | Back in `admin@tourney.app` (the dashboard). `/account` now shows that Google address and picture; no password section, no "Disconnect", **Use a different Google account** offered. |
| 6 | `/platform/users` | Sign-in column: Google for organisers, Invite link for the two Sim captains; no organiser shows "No sign-in method" (else: recovery link). The user drawer has no **Reset password**. |
| 7 | `/platform/settings` | Sign-up mode and the Google switch with its warning; no Turnstile anywhere. |
| 8 | A Sim captain's invite link | Lands on the captain console as before. |
| 9 | A new Google account in a private window | Lands on `/new` (sign-up open). Delete it in the console afterwards if it was only a test. |
| 10 | Workers Logs | Google callback `cpuTime` 3-5 ms; no 1102, no `google_callback_error`. |

Optional drill of the recovery link on a throwaway organiser (create it by signing up with a second
Google account, then `d1 "$(node scripts/cf-platform.ts recovery-link <its email>)"`): the link signs
it in once and lands on `/account`.

## G7. Later: delete the Turnstile secret

Nothing reads it any more:

```sh
cf -X DELETE "$CF_API/workers/scripts/tourney/secrets/TURNSTILE_SECRET" | jq .success
```

The Turnstile widget itself can be deleted in the dashboard (Turnstile) or with
`cf -X DELETE "$CF_API/challenges/widgets/<sitekey>"` (needs Turnstile Edit).

## G8. Rollback

| Problem | Action | Consequence |
|---|---|---|
| Bad deploy, data fine | Deployments → **Rollback** to the previous version. | The old Worker runs on the new schema (it ignores `auth_accounts.email`). Google sign-in works on it; **password sign-in does not** (0008 removed the hashes). |
| 0008 wrong (G4) | `cf -X POST "$CF_API/d1/database/$CF_DB/time_travel/restore?bookmark=<G1 bookmark>"`, then `d1 "DELETE FROM d1_migrations WHERE name = '0008_google_only.sql'"`, and stay on (or roll back to) the old Worker. | Passwords come back; every write after the bookmark is lost. |
| Locked out after the rollout | A recovery link ([PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), "Lockout recovery"). | |
| Google app suspended | New client, two secrets ([GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md), "The OAuth app is suspended or deleted"). | |

---

# Part A: rollout of 0005 + 0006 + 0007 to production (done; the record)

**Migrate first, deploy second.** All three migrations are additive and the Worker that is live now
ignores new tables and columns, so the schema can change before the code does. The migrations are
**not repeatable** (`ALTER TABLE ... ADD COLUMN`): run each once.

Phase 1 (multi-tenancy) was never applied to production, so this is one combined rollout:
`0005` makes `admin@tourney.app` owner of the seeded tournament and platform admin (their
password and sessions keep working), `0006` adds auth and console tables, `0007` adds storage
tables and registers existing uploads. Backfills: [MIGRATION.md](./MIGRATION.md).

## R0. Before you start

| Check | How |
|---|---|
| Merged branch is green | `npm run cf:check`, `npm run test:api`, `npm run e2e` (see README "Tests"). |
| Rehearsed on a production-like local database | `npm run e2e` builds one the way production got there (0001-0004 by hand, a seed, then 0005+). |
| Owner's go-ahead to merge to the deploy branch | Needed: Workers Builds deploys on push to the fork branch `feat/experience-upgrade`. |
| Quiet window | No live auction: `d1 "SELECT COUNT(*) AS live FROM auctions WHERE status = 'active'"` → `0`. |
| Secret values generated and **stored** | `BETTER_AUTH_SECRET`, `CRED_KEK_V1` (and Google values when ready) in the password manager before they are set. |
| Turnstile | Check whether a widget and `TURNSTILE_SECRET` already exist. If not, R5 creates them. Without them, sign-up stays closed. |

## R1. D1 Time Travel bookmark

```sh
cf "$CF_API/d1/database/$CF_DB/time_travel/bookmark"      # result.bookmark
date -u +%FT%TZ                                           # write both down
```

Free plan keeps 7 days. A restore discards **every** write after the bookmark, so do R1-R4 in one
sitting while nobody is writing.

## R2. Baseline

```sh
d1 "SELECT name FROM d1_migrations ORDER BY id"
d1 "SELECT (SELECT COUNT(*) FROM tournaments) AS tournaments, (SELECT COUNT(*) FROM auth_users) AS users, (SELECT COUNT(*) FROM profiles WHERE role='admin') AS admins, (SELECT COUNT(*) FROM profiles WHERE role='captain') AS captains, (SELECT COUNT(*) FROM teams) AS teams, (SELECT COUNT(*) FROM players) AS players, (SELECT COUNT(*) FROM bids) AS bids, (SELECT COUNT(*) FROM sessions) AS sessions"
```

Expect the four migrations `0001`-`0004` and no more. Save the counts.

## R3. Apply 0005, 0006, 0007 and record them

In order (0006's backfill reads the platform-admin flag that 0005 sets). After each file, check
every statement succeeded, then record it so a later `wrangler d1 migrations apply` skips it.

```sh
d1file migrations/0005_multi_tenant.sql | jq '[.success, (.result | map(.success) | all)]'   # [true,true]
d1 "INSERT INTO d1_migrations (name) VALUES ('0005_multi_tenant.sql')"

d1file migrations/0006_auth_platform.sql | jq '[.success, (.result | map(.success) | all)]'
d1 "INSERT INTO d1_migrations (name) VALUES ('0006_auth_platform.sql')"

d1file migrations/0007_byo_storage.sql | jq '[.success, (.result | map(.success) | all)]'
d1 "INSERT INTO d1_migrations (name) VALUES ('0007_byo_storage.sql')"
```

- If the API rejects a multi-statement body, use the import flow used for 0001-0004
  (`POST .../d1/database/$CF_DB/import`: init, upload, ingest, poll).
- **Any error: stop.** Do not re-run the file. Look at what exists
  (`SELECT name FROM sqlite_master WHERE type='table'`) and, if in doubt, restore the R1 bookmark (R9).
  Whether a failed multi-statement `/query` rolls back as a unit is **not confirmed**.
- A scratch SQLite rehearsal ran these exact files, comment lines stripped, on a database built from
  0001-0004 plus an admin, a captain and a player photo.

## R4. Verify

One query, one row per check. Expected values are for production as described (one tournament, one
platform admin, no data created through sign-up yet). Where production holds more captains, players
or photos, the same checks still read `0` or the stated value, because they compare against what must
be true after the backfill.

```sql
SELECT 'migrations_recorded' AS check_name, COUNT(*) AS value FROM d1_migrations WHERE name IN ('0005_multi_tenant.sql', '0006_auth_platform.sql', '0007_byo_storage.sql')
UNION ALL SELECT 'new_tables', COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('tournament_members', 'member_invites', 'rate_events', 'email_tokens', 'auth_sessions', 'auth_accounts', 'auth_verifications', 'platform_audit', 'platform_settings', 'storage_backends', 'media_objects', 'storage_audit')
UNION ALL SELECT 'auth_users_new_columns', COUNT(*) FROM pragma_table_info('auth_users') WHERE name IN ('email_verified_at', 'is_platform_admin', 'name', 'email_verified', 'image', 'platform_role', 'disabled_reason', 'disabled_until')
UNION ALL SELECT 'tournaments_new_columns', COUNT(*) FROM pragma_table_info('tournaments') WHERE name IN ('media_bytes', 'media_count', 'disabled_at', 'disabled_reason')
UNION ALL SELECT 'profiles_tournament_id', COUNT(*) FROM pragma_table_info('profiles') WHERE name = 'tournament_id'
UNION ALL SELECT 'tournaments_without_one_owner', COUNT(*) FROM tournaments t WHERE (SELECT COUNT(*) FROM tournament_members m WHERE m.tournament_id = t.id AND m.role = 'owner') <> 1
UNION ALL SELECT 'admins_without_access', COUNT(*) FROM profiles p CROSS JOIN tournaments t WHERE p.role = 'admin' AND NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.user_id = p.id AND m.tournament_id = t.id)
UNION ALL SELECT 'captains_without_tournament', COUNT(*) FROM profiles WHERE role = 'captain' AND tournament_id IS NULL
UNION ALL SELECT 'captain_team_mismatch', COUNT(*) FROM teams tm JOIN profiles p ON p.id = tm.captain_user_id WHERE p.tournament_id <> tm.tournament_id
UNION ALL SELECT 'platform_admins', COUNT(*) FROM auth_users WHERE platform_role = 'admin' AND is_platform_admin = 1
UNION ALL SELECT 'platform_role_mismatch', COUNT(*) FROM auth_users WHERE (platform_role = 'admin') <> (is_platform_admin = 1)
UNION ALL SELECT 'password_accounts_without_one_matching_credential', COUNT(*) FROM auth_users u WHERE u.password_hash LIKE 'pbkdf2_sha256$%' AND (SELECT COUNT(*) FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential' AND a.password = u.password_hash) <> 1
UNION ALL SELECT 'captains_with_credential', COUNT(*) FROM auth_accounts a JOIN profiles p ON p.id = a.user_id WHERE p.role = 'captain'
UNION ALL SELECT 'names_not_copied', COUNT(*) FROM auth_users u JOIN profiles p ON p.id = u.id WHERE u.name <> p.display_name
UNION ALL SELECT 'verified_accounts', COALESCE(SUM(email_verified), 0) FROM auth_users
UNION ALL SELECT 'disabled_accounts', COALESCE(SUM(disabled), 0) FROM auth_users
UNION ALL SELECT 'media_urls_without_row', COUNT(*) FROM (SELECT substr(photo_url, 8) AS k FROM players WHERE photo_url LIKE '/media/_%' UNION SELECT substr(logo_url, 8) FROM teams WHERE logo_url LIKE '/media/_%' UNION SELECT substr(logo_url, 8) FROM tournaments WHERE logo_url LIKE '/media/_%' UNION SELECT substr(banner_url, 8) FROM tournaments WHERE banner_url LIKE '/media/_%') r WHERE r.k NOT IN (SELECT key FROM media_objects)
UNION ALL SELECT 'media_rows_not_platform_r2', COUNT(*) FROM media_objects WHERE backend_id <> 'platform-r2'
UNION ALL SELECT 'storage_backends', COUNT(*) FROM storage_backends
UNION ALL SELECT 'platform_settings_rows', COUNT(*) FROM platform_settings;
```

| `check_name` | Expected | Means |
|---|---|---|
| `migrations_recorded` | 3 | R3 inserts are in `d1_migrations` |
| `new_tables` | 12 | 4 from 0005, 5 from 0006, 3 from 0007 |
| `auth_users_new_columns` | 8 | 0005 and 0006 columns present |
| `tournaments_new_columns` | 4 | quota counters and disable columns |
| `profiles_tournament_id` | 1 | |
| `tournaments_without_one_owner` | 0 | every tournament has exactly one owner |
| `admins_without_access` | 0 | no admin lost access |
| `captains_without_tournament` | 0 | every captain is bound to a tournament |
| `captain_team_mismatch` | 0 | binding matches the team |
| `platform_admins` | 1 | `admin@tourney.app` |
| `platform_role_mismatch` | 0 | role and rollback mirror agree |
| `password_accounts_without_one_matching_credential` | 0 | each password account has one `credential` row with the same hash |
| `captains_with_credential` | 0 | no captain got a password path |
| `names_not_copied` | 0 | `auth_users.name` equals the profile name |
| `verified_accounts` | 0 | nothing is marked verified (no address ever was) |
| `disabled_accounts` | same as the R2 baseline (0) | nobody disabled by accident |
| `media_urls_without_row` | 0 | every `/media/...` URL has a `media_objects` row |
| `media_rows_not_platform_r2` | 0 | all existing files are registered as platform R2 |
| `storage_backends` | 0 | nobody has connected a bucket yet |
| `platform_settings_rows` | 0 | defaults apply (sign-up `open`, Google `off`) |

Also: the baseline counts saved in step R2 (tournaments, users, admins, captains, teams, players, bids) are **unchanged**,
and the platform admin row is `admin@tourney.app`:

```sh
d1 "SELECT t.slug, u.email FROM tournaments t JOIN tournament_members m ON m.tournament_id = t.id AND m.role = 'owner' JOIN auth_users u ON u.id = m.user_id"
d1 "SELECT email, platform_role, is_platform_admin FROM auth_users WHERE platform_role = 'admin'"
```

(`pragma_table_info` as a table-valued function is **not confirmed** on D1; if it is rejected,
check the columns with `PRAGMA table_info(auth_users)` and so on.) **Any other value: stop and restore (R9)
before going on.**

## R5. Secrets, Turnstile and vars

All can be set **before** the deploy. A secret the live Worker does not read is harmless, and
`BETTER_AUTH_SECRET` **must** exist before the merge or Workers Builds is refused.

```sh
export BETTER_AUTH_SECRET="$(openssl rand -base64 32)"   # store it in the password manager now
put_secret BETTER_AUTH_SECRET | jq .success

export CRED_KEK_V1="$(openssl rand -base64 32)"          # store it too; losing it orphans connected buckets
put_secret CRED_KEK_V1 | jq .success

unset BETTER_AUTH_SECRET CRED_KEK_V1
```

Google, once you have the values ([GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md)); Google stays off until R8
even with these set:

```sh
export GOOGLE_CLIENT_ID='<client id>' GOOGLE_CLIENT_SECRET='<client secret>'   # type them, do not save them
put_secret GOOGLE_CLIENT_ID | jq .success
put_secret GOOGLE_CLIENT_SECRET | jq .success
unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET
```

Turnstile, if no widget exists yet (token needs Turnstile Edit):

```sh
cf -X POST "$CF_API/challenges/widgets" \
  --data '{"name":"Tourney","domains":["tourney.samadmj4.workers.dev"],"mode":"managed"}' | jq '.result | {sitekey, secret}'
```

- `sitekey` → commit it as `TURNSTILE_SITE_KEY` in `wrangler.jsonc` on the deploy branch (it is public).
- `secret` → `export TURNSTILE_SECRET=...; put_secret TURNSTILE_SECRET | jq .success; unset TURNSTILE_SECRET`.
- Free: 20 widgets, 10 hostnames each. Whether the API **accepts a `workers.dev` hostname is not
  confirmed**; if it rejects it, create the widget in the dashboard (Turnstile) and note the error.
  Local dev and tests use Cloudflare's test keys, not this widget.
- Until the site key and secret both exist, sign-up stays closed. Everything else works.

Check vars in `wrangler.jsonc` before merging: `SIGNUP_MODE` (`open`, or `invite` for a softer
start), `BETTER_AUTH_URL` (the public origin), `TURNSTILE_SITE_KEY`. Secrets survive later deploys.
Setting a secret creates a new Worker version without a code upload; **whether it takes effect
immediately is not confirmed**, so R7 checks the live behaviour.

## R6. Deploy with Google off

1. Merge the integration branch (`feat/auth-platform`) into the deploy branch
   `feat/experience-upgrade` and push (owner's go-ahead). Workers Builds deploys `tourney` and
   `tourney-demo`. It does not run migrations, which is why R3 recorded them.
2. Watch the build. A failure naming `BETTER_AUTH_SECRET` means R5 was skipped.
3. Google is **off** on its own: the console setting `google_signin` defaults to `off`, so no button
   shows even though the Google secrets exist.

## R7. Smoke checklist

| # | Check | Expect |
|---|---|---|
| 1 | A browser already signed in as admin before the deploy | Still signed in (its old `tf_session` still works). |
| 2 | `curl -s https://tourney.samadmj4.workers.dev/api/auth/me` | 200, `"user":null`, `config` with `signup` (`open` if Turnstile is set up, else `closed`), `turnstile_site_key`, `"google":false`. |
| 3 | `curl -si -X POST .../api/auth/sign-in/email` and `GET .../api/auth/admin/list-users` and `GET .../api/platform/overview` | 404, 404, 401 (signed out). |
| 4 | Sign out, sign in as `admin@tourney.app` with the existing password | Dashboard with one card, role Owner. Cookie `__Secure-tf.session_token`. `/platform` opens. |
| 5 | `/platform` Overview and `/platform/settings` | Totals show; sign-up mode `open`; Google switch disabled "Add Google keys first" if the secrets are not set. |
| 6 | `/auction`, `/fixtures`, `/standings`, `/teams` signed out | Redirect to `/t/tourney-cup-2026/...`, same content as before. |
| 7 | An existing captain invite link, and an already open captain session | Lands on `/t/tourney-cup-2026/captain/squad` (on `/captain/auction` while the auction is live); can bid from Auction. |
| 8 | Sign up with a new email (needs Turnstile) | Wizard → a new tournament; it cannot open `/t/tourney-cup-2026/admin`. Then in the console: view it as that user, disable, delete (clean up). |
| 9 | Admin → Storage (`/t/tourney-cup-2026/admin/storage`) | Page loads; "Connect your own bucket" is available only when `CRED_KEK_V1` is set. |
| 10 | Upload a team logo | Works, shown through `/media/...`. |
| 11 | `https://tourney-demo.samadmj4.workers.dev` | Demo unchanged, no Google button. |
| 12 | Workers Logs (dashboard → `tourney` → Logs) | No error 1102 (CPU limit) and no `unhandled_error`; read `cpuTime` of a sign-in and a sign-up and compare with [FREE_TIER.md](./FREE_TIER.md) (the local numbers have **not** been confirmed on a real Free isolate); a tournament read shows no CPU change. |
| 13 | Next day after 03:17 UTC | A `cleanup` log line including `auth_sessions`, `auth_verifications`, `platform_audit` counts, and a `platform_totals` line. |

Any red check: use the matching row of R9.

## R8. Turn Google on

1. Google Cloud client created and the two secrets set ([GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md), R5).
2. Sign in as the platform admin → `/platform/settings` → **Offer "Continue with Google"** on → Save.
   `/api/auth/me` now shows `"google":true`; the login page shows the button.
3. `admin@tourney.app` is not a Google account: sign in with the password, `/account` → connect
   **your** Google account (sign out and in once first if the session predates the deploy:
   `sign_in_again`). Sign out, **Continue with Google**: same account.
4. Google app in Testing mode: only listed test users. Then **Publish app**, and test with a second
   Google account.
5. Misbehaving: switch it off in the console (seconds, no deploy).

## R9. Rollback

| Problem | Action | Consequence |
|---|---|---|
| Google misbehaves | Console switch off, or delete the `GOOGLE_CLIENT_SECRET` secret. | Seconds. Linked users need a password (reset in the console). |
| Sign-up abuse | Console **Pause sign-ups**; or `node scripts/cf-platform.ts signup-mode closed` (SQL); or `SIGNUP_MODE=closed` and a deploy. | |
| Bad deploy, data fine | Dashboard → `tourney` → Deployments → **Rollback**, or revert the merge and push. | The old Worker ignores the new tables. Password users still sign in (hashes are mirrored to `auth_users.password_hash`). Organisers who signed in under the new code sign in again. **Google-only accounts cannot sign in** until the redeploy. **Photos that live in an owner's own bucket and are referenced as `/media/<key>` stop loading** (the old Worker only reads platform R2); direct public URLs keep working. |
| Redeploy after such a rollback | Re-run the repeatable backfills: the credential `INSERT` (statement 2 of 0006's backfill) and the four `INSERT OR IGNORE INTO media_objects` statements at the end of 0007. | Accounts and uploads created by the old Worker get their rows. |
| Migration or backfill wrong (R4) | `cf -X POST "$CF_API/d1/database/$CF_DB/time_travel/restore?bookmark=<R1 bookmark>"`, then `d1 "DELETE FROM d1_migrations WHERE name IN ('0005_multi_tenant.sql','0006_auth_platform.sql','0007_byo_storage.sql')"`. | Loses every write after the bookmark. Keep the response: it should carry a bookmark that lets you undo the restore (**not verified**). |
| Console unreachable, urgent abuse | `scripts/cf-platform.ts` prints the SQL; send it with `d1 "$(node scripts/cf-platform.ts disable <email>)"` ([PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md)). | |

**Do not restore D1 once real organisers have signed up or a bucket has been connected**, unless
losing their data is accepted. Prefer a code rollback. The Supabase app (Vercel) is untouched, but
it does not have the Cloudflare data.

---

# Part B: first-time setup of a fresh environment

For a **new** D1 database and Worker (an empty tournament, no data copied from Supabase).
Production is already past this; use it for a new account, a staging copy, or a rebuild. Commands
here use wrangler (`npx wrangler login` first); on this Mac use the API helpers above instead.

## B0. Prerequisites and local check

```sh
node --version          # 22.18+ (scripts are TypeScript run directly by Node; 24 tested)
npm ci
cp .dev.vars.example .dev.vars   # stops wrangler reading the Vite .env.local into the Worker
npm run cf:check        # types, typecheck, tests, both builds, both `wrangler deploy --dry-run`
```

## B1. Log in

```sh
npx wrangler login
npx wrangler whoami     # must show account 41a4ec479abec7959c5e7004ef851e5e
```

(CI: an API token with Workers Scripts Edit, D1 Edit and R2 Edit, exported as `CLOUDFLARE_API_TOKEN`.)

## B2. D1 and R2

Created once with:

```sh
npx wrangler d1 create tourney --location apac
npx wrangler r2 bucket create tourney-media --location apac
```

The database id goes in `wrangler.jsonc`. Check with `npx wrangler d1 info tourney` and
`npx wrangler r2 bucket info tourney-media`.

## B3. Apply the schema

```sh
npm run db:migrate      # = wrangler d1 migrations apply tourney --remote
```

Applies `0001`-`0008` in order: tables (`0001`), sessions and sign-in throttle (`0002`), captain
invite links (`0003`), the empty tournament "Tourney Cup 2026" with default settings and a pending
auction (`0004`), multi-tenancy (`0005`), auth platform (`0006`), bring-your-own storage (`0007`),
Google-only (`0008`).
Verify:

```sh
npx wrangler d1 execute tourney --remote --command "SELECT t.name, t.slug, t.status, s.token_budget_per_team, a.status AS auction FROM tournaments t JOIN tournament_settings s ON s.tournament_id = t.id JOIN auctions a ON a.tournament_id = t.id"
```

One row: `Tourney Cup 2026 | tourney-cup-2026 | registration | 1000 | pending`.
**Never** apply `seed/demo.sql` remotely: it replaces the tournament with demo data.

## B4. Secrets, then deploy

Set `BETTER_AUTH_SECRET` first (the deploy is refused without it; see the configuration reference),
and the Google client: organisers can sign in **only** with Google ([GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md)).

```sh
openssl rand -base64 32 | npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Optional: `CRED_KEK_V1` (bring-your-own storage).

```sh
npm run cf:deploy       # = VITE_BACKEND=cloudflare vite build && wrangler deploy
```

Always use `cf:deploy` (a plain `npm run build` produces the offline demo SPA). The first deploy
creates the `AuctionRoom` class (migration tag `v1`) and the daily cleanup cron (03:17 UTC).

Smoke test:

```sh
curl -s https://tourney.samadmj4.workers.dev/api/auth/me        # {"user":null,...,"config":{...}}
curl -s https://tourney.samadmj4.workers.dev/api/tournament     # {"tournament":{"name":"Tourney Cup 2026",...},"settings":{...}}
curl -sI https://tourney.samadmj4.workers.dev/samples/teams.csv # 200
```

## B5. First admin

```sh
npm run cf:user -- --email you@gmail.com --name "Your Name" --role admin --remote
npx wrangler d1 execute tourney --remote --command "INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('google_signin', '\"on\"')"
```

Use the address of **your Google account**: the account is created with that address marked
verified, so your first **Continue with Google** links itself to it. On a database with no platform
admin and an ownerless tournament, this account becomes **platform admin** and **owner** of the
seeded tournament. The second command switches Google sign-in on (the console setting defaults to
off, and you cannot reach the console before signing in). Locked out later: a recovery link
([../PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), "Lockout recovery"). Details: the script header.

## B6. Set up the tournament (in the app)

1. https://tourney.samadmj4.workers.dev/login → **Continue with Google** → `/dashboard` → the
   tournament → Admin (`/t/<slug>/admin`). New organisers sign up themselves with Google (a first
   sign-in creates the account) and create their own tournaments at `/new`.
2. **Settings**: name, venue, date, budget, squad sizes, bid increment.
3. **Teams → Import CSV** (sample: "Download sample CSV"). Rows with `captain_name` create the captain
   and an invite link: press **Download invite links CSV** right after the import (links are shown once).
4. **Players → Import CSV**, then **Upload photos** (files named after the player or their number).
5. **Captains**: create captains one by one (name, optional email and WhatsApp number, team) with
   Copy / Share / QR code; Regenerate or Revoke a link; Export invite links CSV.
6. Send each captain their link `https://tourney.samadmj4.workers.dev/invite#<token>`, e.g. from
   **Teams** (Captain link, Copy, or WhatsApp with the link typed in). It signs them in for 30 days
   on each device and lands on their squad, `/t/<slug>/captain/squad` (the bidding console,
   `/captain/auction`, while the auction is live).
7. Optional: **Storage** to keep photos in your own bucket ([BYO_STORAGE.md](./BYO_STORAGE.md));
   **Members** to invite co-admins.

From a terminal instead of the app:

```sh
npm run cf:invite -- --team <short-code-or-id> --name "Captain Name" [--email cap@example.com] --remote
npm run cf:invite -- --team <short-code-or-id> --regenerate --remote   # new link, old one stops working
npm run cf:invite -- --team <short-code-or-id> --revoke --remote
```

## B7. Deploy the public demo

```sh
npm run demo:deploy     # = npm run build:demo && wrangler deploy -c wrangler.demo.jsonc
```

`build:demo` builds with `VITE_BACKEND=demo VITE_PUBLIC_DEMO=true` into `dist-demo/`. The demo has no
backend and no bindings: every visitor gets their own simulated tournament in their browser. Role
switching works there (`/login` role buttons, `?as=admin|captain|spectator`), `/auction` starts the
autopilot by itself (until switched off in the dock, or `?autopilot=0`) and shows a small "Demo"
badge. Share https://tourney-demo.samadmj4.workers.dev/auction.

## B8. Check the live app

1. Sign in as admin, open `/t/<slug>/admin/auction`; `/t/<slug>/auction` on a big screen; a captain
   opens their invite link on a phone.
2. Nominate, bid from two captains, sell: stage and consoles update without reloads.
3. Revoke a test captain's link on Captains: their phone is signed out and the link shows
   "This invite link was turned off".
4. `npx wrangler tail tourney` shows structured logs (`auction_command`, `cleanup`,
   `platform_totals`, errors); the dashboard has them under Workers → tourney → Logs.

## B9. Custom domain (optional)

Workers → tourney → Settings → Domains & Routes → Add → Custom domain (zone on Cloudflare), or in
`wrangler.jsonc`: `"routes": [{ "pattern": "auction.example.com", "custom_domain": true }]`, then
deploy. On a new domain also:

- set `BETTER_AUTH_URL` to it;
- add the origin and `/api/auth/callback/google` redirect URI in Google ([GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md));
- create (or regenerate) captain invite links on the final domain (links carry the host they were
  created on); sessions do not carry over between hosts.

On a custom domain the edge cache also serves repeat `/media/*` requests.

---

## Rollback of a single change (outside the Part A rollout)

- **Bad Worker deploy**: `npx wrangler rollback` (or Deployments → pick a version → Rollback); the
  same for the demo with `-c wrangler.demo.jsonc`.
- **Bad data change**: D1 Time Travel (7 days on Free): `npx wrangler d1 time-travel info tourney`,
  then `npx wrangler d1 time-travel restore tourney --timestamp <ISO time>`.
- **Backup before the auction**: `npx wrangler d1 export tourney --remote --output tourney-backup.sql`.

## Limits

See [FREE_TIER.md](./FREE_TIER.md). Short version: one auction with 9 captains and ~100 spectators
uses ~13% of the daily Workers Free requests (100,000 for **all** tenants together) and ~6% of the
D1 read allowance; the platform admits at most 4 live auctions at once. Organisers sign in with
Google (3-5 ms CPU); nothing hashes passwords any more.

## Local development

```sh
npm run db:migrate:local                                    # empty "Tourney Cup 2026" (0001-0008)
npm run db:seed:local                                       # optional: demo tournament instead
npm run cf:user -- --email admin@local.test --name Admin    # an organiser (no password)
npx wrangler d1 execute tourney --local --command "$(node scripts/cf-platform.ts recovery-link admin@local.test http://localhost:8787)"
                                                            # prints http://localhost:8787/recover#... (15 min, once): signs you in
npm run cf:build && npm run cf:dev                          # http://localhost:8787
npm run cf:invite -- --team <slug> --name "Cap"             # prints http://localhost:8787/invite#...
VITE_BACKEND=cloudflare npm run dev                         # hot reload; proxies /api and /media to :8787
npm run build:demo && npx wrangler dev -c wrangler.demo.jsonc   # the public demo locally
npm run db:reset:local                                      # back to migrations + demo seed
```

On localhost the Worker needs no secrets: it uses a fixed dev session secret and a fixed dev key for
bucket credentials. Organisers sign in with Google only, which locally needs real Google keys on a
registered dev origin (`.dev.vars.example`); without them, sign in with a recovery link as above
(the recovery link is the only non-Google way in, here as in production). `--persist-to <dir>` works on `wrangler dev`, `d1 migrations apply`, `cf:user`
and `cf:invite` for an isolated local state. Tests: README "Tests".

## Not part of the rollout: copying Supabase data

`npm run cf:migrate` (`scripts/migrate-supabase-to-cloudflare.ts`) still exports a Supabase project
into D1/R2 (see MIGRATION.md "Data migration"). It predates 0005-0008: it writes no tournament
owners or `media_objects` rows. If ever used, run it before inviting captains, with `--wipe`, then
create the first admin with `cf:user` (it claims ownerless tournaments). Migrated accounts get no
password: organisers sign in with Google at the same address (marked verified, so it links
itself), captains need new invite links.

## Optional: deploy from GitHub Actions

```yaml
name: deploy
on: { push: { branches: [main] }, workflow_dispatch: {} }
jobs:
  deploy:
    runs-on: ubuntu-latest
    env: { CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}' }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npm run typecheck && npm test
      - run: npx wrangler d1 migrations apply tourney --remote
      - run: npm run cf:deploy
      - run: npm run demo:deploy
```

## Open decisions for the owner

1. **Domain**: `workers.dev` to start, or a custom domain. A custom domain also unlocks the name and
   logo on Google's consent screen and email ([GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md)).
2. **Sign-up on day one**: `open` (default), or `invite` until it has been watched.
3. **Privacy and terms contact address** (public; Google asks for these pages).
4. **Who else is a platform admin** (default: only you).
5. **Visibility**: wallets and live bids are public (the stage shows them). Restricting them would
   also mean dropping the snapshot push.
6. **Plan**: Free is enough for one auction day (FREE_TIER.md). Workers Paid ($5/month) adds head
   room.
