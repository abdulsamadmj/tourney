# Platform administration

How the platform owner runs Tourney: the **`/platform` console** (day to day) and
**`scripts/cf-platform.ts`** (break-glass SQL when the console is unreachable, and the
**lockout recovery link**). Design: [AUTH_PLATFORM.md](./design/AUTH_PLATFORM.md). Rollout:
[DEPLOY.md](./cloudflare/DEPLOY.md).

**Sign-in, in one line:** organisers sign in and sign up with **Google only**; captains use their
private invite links; there are no passwords anywhere. The only other way in for an organiser is a
one-time recovery link that someone with database access mints (below).

A **platform admin** is an organiser account with `auth_users.platform_role = 'admin'`. It acts as
owner of every tournament and can open the console. Today that is `admin@tourney.app` (the earliest
admin, promoted by migration `0005`/`0006`). Only organiser accounts can be platform admins, never
captains. Each admin can disable any account and delete any tournament: add few.

## The console

Sign in with Google as the admin account (`admin@tourney.app`, linked to the owner's Google
account) and open `https://tourney.samadmj4.workers.dev/platform`
(also linked as "Platform console" on `/account`). For anyone else, signed in or not, the whole
`/platform` area and every `/api/platform/*` route looks like it does not exist (404; 401 when
signed out for the API). It also answers 404 while you are "viewing as" someone.

| Screen | Path | What it is for |
|---|---|---|
| Overview | `/platform` | Users, organisers, captains, tournaments, live auctions ("1 of 4"), platform media vs the 8 GB cap, sign-ups today, sign-up mode, Google on/off. **Pause sign-ups** switch. Suspicious sign-ups (by IP) and idle accounts. Last 10 audit rows. |
| Users | `/platform/users` | Search and manage accounts. |
| User | `/platform/users/:id` | One account: memberships, captain team, open sessions, activity, actions. |
| Tournaments | `/platform/tournaments` | Search and manage tournaments, with storage backend and health. |
| Settings | `/platform/settings` | Sign-up mode, Google switch, three limits. |
| Audit log | `/platform/audit` | Everything the console and the platform changed. |

### Users

Search by email or name (2-80 characters); filter by **kind** (organiser, captain) and **status**
(active, disabled). 50 per page, newest first, **Load more**. Each row shows name, email, kind,
**sign-in method** (**Google** for organisers, **Invite link** for captains; **No sign-in method**, in
red, for an organiser who had only a password before migration 0008 and never connected Google:
they need a recovery link), tournaments owned or co-administered, created, last sign-in, status.

| Action | What it does | Guards (HTTP error) |
|---|---|---|
| **Sign out everywhere** | Deletes the account's rows in both session tables (`auth_sessions` and `sessions`). | |
| **Disable** / **Enable** | Disable blocks sign-in (Google answers `?error=banned`, recovery links 403), ends every session now and, for captains, their invite links stop working. Their tournaments stay. Optional reason. Enable clears it. | Not yourself; not another platform admin (remove the role first) |
| **Make / Remove platform admin** | Writes `platform_role` (and the `is_platform_admin` rollback mirror). Removing also ends the "view as" sessions they opened. | Organisers only; account must be enabled; cannot remove your own role; the last admin cannot be removed |
| **View as (read-only)** | See the app as that organiser for 30 minutes. A banner shows on every page ("Viewing as ... (read-only)", **Stop**). Every write is refused (403 `impersonation_read_only`). Audited. | Active organisers that are not platform admins; not yourself. You must have signed in with the new session style (a session that predates the deploy: 400 `sign_in_again`, sign out and in once). |

There is **no password reset** (there are no passwords). An organiser who lost their Google account
gets a recovery link instead ("Lockout recovery" below).
| **Delete** | Removes the account and everything that cascades (profile, sessions, sign-in methods, memberships). Type the email to confirm (captains: type the name). | Not yourself; not a platform admin; 409 `owns_tournaments` while they own tournaments (the dialog lists them: transfer or delete them first) |

### Tournaments

Search by name or slug; filter by status (any tournament status, or **disabled**). Row: name and
slug, owner, status, public or hidden, teams and players, auction status, media size, **storage**
(Tourney R2, or the provider name with health `ok` / `degraded` / `unreachable` and the public or
private mode), created, state.

| Action | What it does | Guards |
|---|---|---|
| **Open public page / admin** | Platform admins can open any tournament, including disabled ones. | |
| **Hide / Show** | Toggles `is_public` without disabling. | |
| **Disable** / **Enable** | A disabled tournament is a 404 for the public, and members and captains get the plain page "This tournament has been disabled by the platform. Contact support." Writes by members answer 403 `tournament_disabled`. Realtime sockets are notified. Optional reason. | 409 `auction_live` while its auction is `active`, unless you confirm **Disable anyway** (`force`) |
| **Transfer owner** | Pick an organiser by email. They become owner (added as a member if needed); the old owner becomes co-admin. | Target must be an active organiser |
| **Delete** | Same function as the owner's delete: removes the tournament, its captain accounts and its files in platform R2 (files in an owner's own bucket are left alone). Type the tournament name to confirm. | 409 `auction_live` |

### Settings

Edit, then **Save** (a confirmation lists each change; one audit row records from and to).

| Setting | Meaning | Default | Range |
|---|---|---|---|
| Sign-up mode | Whether a first "Continue with Google" creates an organiser account: `open` (anyone), `invite` (needs a co-admin invite link), `closed` (existing organisers still sign in). The effective mode is the **stricter** of this and the `SIGNUP_MODE` var, so the var is a kill switch the console cannot undo. | `open` | open / invite / closed |
| Offer "Continue with Google" | **The only organiser sign-in.** Needs both Google secrets (otherwise disabled: "Add Google keys first"). The panel warns, and saving "off" asks again: **off blocks all organiser sign-in**, yours included once your session ends. The sign-in page then says "Sign-in is temporarily unavailable" (no password fallback) and `google/start` answers 404. Open sessions and captain links keep working. Production: on. See [GOOGLE_OAUTH.md](./cloudflare/GOOGLE_OAUTH.md). | off (no row); production `on` | on / off |
| Tournaments per account | Owned tournaments. | 3 | 1-20 |
| Live auctions at once | Auctions `active` and updated within 6 hours, platform-wide. Protects the 100,000 requests a day ([FREE_TIER.md](./cloudflare/FREE_TIER.md)). | 4 | 1-8 |
| Sign-ups per day | Platform-wide circuit breaker; 0 pauses sign-ups. | 200 | 0-1000 |

Fixed (code, not settings): 3 sign-ups per IP per hour and 10 per day, 20 Google starts per IP per
hour, 5 tournament creations per user per day, 32 teams, 400 players, 5 co-admins, 100 MB and 600
files of platform media per tournament, 8 GB platform-wide.

### Suspicious sign-ups

Overview lists IPs with several sign-ups in the last 7 days (taken from the `user.signup` audit
rows). **Disable these accounts** disables every account that signed up from that IP in that window,
ends their sessions, skips platform admins and tells you who was skipped. One audit row
(`abuse.disable_ip`) lists the ids. It also lists accounts with no tournament after 30 days and
tournaments with no teams after 30 days (up to 100 each).

### Audit log

Newest first, 100 per page. Filter by action (an exact action or a group: `user`, `tournament`,
`setting`, `impersonation`, `abuse`), target (`user:<id>`, `tournament:<id>`, a type, or free text),
actor (user id or typed email), and open row details (JSON, never a password or token).
Rows are kept **365 days** (the daily cron deletes older ones). Every console write puts its audit
row in the same D1 batch as the change, so a change without a row cannot happen.

| Action | When |
|---|---|
| `user.signup` | A new organiser (details: method `google`) |
| `user.google_linked` | Google connected (sign-up, or "Use a different Google account" on `/account`: details `replaced: true`) |
| `user.recovery_link` | A recovery link was minted (actor `cli`; never the token) |
| `user.recovery_login` | Someone signed in with a recovery link (actor: that organiser; with the IP) |
| `user.disable`, `user.enable`, `user.sign_out`, `user.delete` | Console actions |
| `user.google_unlinked`, `user.password_reset` | No longer written (Google-only); older rows still show |
| `user.platform_admin.grant`, `.revoke` | Role changes |
| `tournament.disable`, `.enable`, `.visibility`, `.transfer`, `.delete` | Console actions |
| `setting.update` | Settings saved |
| `abuse.disable_ip` | Bulk disable by IP |
| `impersonation.start`, `.stop` | "View as" (the actor is the admin even while viewing) |

Bring-your-own-storage changes by tournament owners are audited separately in `storage_audit`
([BYO_STORAGE.md](./cloudflare/BYO_STORAGE.md)).

## Break-glass: `scripts/cf-platform.ts`

When the console is unreachable (a bad deploy, a lost admin session, urgent abuse). The script
**prints SQL and runs nothing**. It writes `platform_audit` rows too (`actor_email = 'cli'`), so the
log stays complete.

| Command | Prints SQL that |
|---|---|
| `node scripts/cf-platform.ts list` | Lists organiser accounts: kind, platform role, status, methods, tournaments |
| `... tournaments` | Lists tournaments with owner, size and state |
| `... disable <email>` | Disables the account and deletes its rows in `auth_sessions` and `sessions` |
| `... enable <email>` | Re-enables it |
| `... make-platform-admin <email>` | Grants the role (not to captains) |
| `... revoke-platform-admin <email>` | Revokes it; the SQL refuses to remove the last admin; also ends their "view as" sessions |
| `... signup-mode <open\|invite\|closed>` | Writes the `signup_mode` setting |
| `... audit [rows]` | Newest audit rows (default 50, max 1000) |
| `... recovery-link <email> [origin]` | Stores a one-time recovery token for that **organiser** (see "Lockout recovery"). SQL on stdout, the link on stderr |

Run the printed SQL where you can reach D1. On this Mac wrangler is **not logged in**, so send it
through the Cloudflare API ([DEPLOY.md](./cloudflare/DEPLOY.md), "API helpers"):

```sh
d1 "$(node scripts/cf-platform.ts disable spam@example.com)"
```

With a logged-in wrangler: `npx wrangler d1 execute tourney --remote --command "$(node scripts/cf-platform.ts disable spam@example.com)"`.
Check the printed SQL before you run it.

Other levers that need no console: the `SIGNUP_MODE` var (`closed`, then deploy) and the Google
secrets (deleting `GOOGLE_CLIENT_SECRET` stops Google sign-in at once, which means **every**
organiser sign-in; open sessions keep working).

## Lockout recovery (break-glass)

Google is the only organiser sign-in, so an organiser who loses their Google account (or never
connected one before passwords were removed) cannot get in. The safety net is a **one-time recovery
link**, minted from the command line by someone with database access. It is the **only non-Google
way** an organiser can sign in, and it cannot be requested from the app.

1. **Mint it.** `node scripts/cf-platform.ts recovery-link <email>` prints SQL on stdout and the link
   on stderr, so the usual pipe runs the SQL and leaves the link on your terminal:
   ```sh
   d1 "$(node scripts/cf-platform.ts recovery-link admin@tourney.app)"
   ```
   The last statement of the response must show `recovery_links_created: 1` (0: no organiser
   account has that address; captains never get one). The token is 32 random bytes; D1 stores only
   its SHA-256 (`auth_verifications`, identifier `recovery:<hex>`). It expires **15 minutes** after
   the SQL runs, works **once**, and replaces any earlier unused link of that account. Minting writes
   an audit row `user.recovery_link` (actor `cli`). Another origin (local dev, a custom domain):
   `recovery-link <email> http://localhost:8787`.
2. **Send the link privately** (it signs whoever opens it in as that organiser):
   `https://tourney.samadmj4.workers.dev/recover#<token>`. The token stays in the URL fragment, so it
   never reaches a server log or a Referer.
3. **Open it.** `/recover` redeems it (`POST /api/auth/recover`), signs that organiser in (a normal
   organiser session, 14 days), writes the audit row `user.recovery_login` with the IP, and lands on
   **`/account`**.
4. **Connect Google there**: **Connect Google** (or **Use a different Google account**) links the
   Google account they now use; it replaces any Google account the organiser had. From then on they
   sign in with it as usual.

Refusals: an unknown, used or malformed token (401 `recovery_invalid`), expired (401
`recovery_expired`, and it is spent), a disabled account (403), a captain (never minted). The route
is **rate limited and fails closed**: 5 attempts per IP and 30 platform-wide per hour, counted before
the token is looked at and **always on** (`RATE_LIMITS=off` does not apply); if the limiter cannot
run, nothing is redeemed. Every attempt costs one SHA-256.

When the whole **Google OAuth app** is suspended or deleted (every organiser is locked out, not one):
make a new client and update the two Worker secrets, [GOOGLE_OAUTH.md](./cloudflare/GOOGLE_OAUTH.md)
"The OAuth app is suspended or deleted". Use a recovery link for yourself meanwhile if you need the
console.

### Accounts: `scripts/cf-create-user.ts`

Creates accounts directly in D1 (first admin, an organiser, a captain; give an organiser a role in a
tournament). Nobody gets a password. Organisers are created with their address **marked verified**
(the operator vouches for it), so their first "Continue with Google" with that address (verified by
Google) links itself to the account: use the address of their Google account. The first admin on a
database with no platform admin becomes platform admin and owner of any tournament without an owner.
Examples and options: the header of the script and [DEPLOY.md](./cloudflare/DEPLOY.md). `--remote`
shells out to `npx wrangler d1 execute`, so it needs a logged-in wrangler, and it has no print-only
mode. Without a login, create the account another way (sign up with Google in the app, then promote
it with `cf-platform.ts make-platform-admin <email>` through the API).

## Routine checks

| When | Check |
|---|---|
| Daily, during a launch week | Overview: sign-ups today, suspicious IPs, live auctions against the cap, media size. |
| Before a big auction day | `max_live_auctions` and the request budget ([FREE_TIER.md](./cloudflare/FREE_TIER.md)). Pause sign-ups if you expect load. |
| After a Google or secret change | Sign in with Google in a fresh browser; check Workers Logs for errors. |
| Monthly | Users filtered by kind organiser: anyone showing **No sign-in method** needs a recovery link (or can be deleted). |
| Monthly | Audit log for unexpected actors; any admin who no longer needs the role. |
| Daily cron (03:17 UTC) | Workers Logs shows a `cleanup` line (expired sessions, rate events, invites, verifications, audit rows) and a `platform_totals` line (users, organisers, tournaments, media bytes). |
