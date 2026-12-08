# Auth platform: as built

What phase 2 (and the storage package that landed with it) actually shipped, **updated for
Google-only sign-in** (migration `0008`, section 11). The original plan,
[AUTH_PLATFORM_PLAN.md](./AUTH_PLATFORM_PLAN.md), is kept unchanged as the decision record; where
the build differs from it, this page says so (section 9). Phase 1 (multi-tenancy) is in
[MULTI_TENANT.md](./MULTI_TENANT.md). Operations: [DEPLOY.md](../cloudflare/DEPLOY.md),
[PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), [GOOGLE_OAUTH.md](../cloudflare/GOOGLE_OAUTH.md),
[BYO_STORAGE.md](../cloudflare/BYO_STORAGE.md).

## 1. Summary

| Topic | As built |
|---|---|
| Goal | Organisers onboard themselves with **Continue with Google, the only organiser sign-in and sign-up method**; captains use invite links; the platform owner runs a `/platform` console. $0, Cloudflare Workers Free. |
| Auth engine | **Hand-rolled**, `worker/auth/handRolled.ts` (no auth library). better-auth failed the CPU gate (section 7), was kept dormant, and was **removed** with passwords. |
| Lockout safety net | A one-time **recovery link** minted from the command line with database access (`scripts/cf-platform.ts recovery-link`), redeemed at `/recover` (section 11). No password login exists, hidden or not. |
| Tables | `auth_users` stays the user table (same ids; every foreign key keeps working). New: `auth_sessions`, `auth_accounts`, `auth_verifications`, `platform_audit`, `platform_settings` (migration `0006`). Table and cookie shapes are better-auth's, so either engine runs on them. |
| Sessions | Organisers: `auth_sessions` + signed cookie `tf.session_token`. Captains and pre-phase-2 organiser sessions: `sessions` + `tf_session` (unchanged). One `Actor`. |
| Passwords | **None.** Removed by `0008`: no `credential` rows, `auth_users.password_hash` is the placeholder `!no-password` on every account (the column is `NOT NULL`). Password sign-in measured 8-12 ms CPU on production against the 10 ms Free limit. |
| Google | Authorization-code flow with PKCE, signed one-time state and a nonce; no Google token is stored. On only when both secrets exist **and** the console setting `google_signin` is `on`; off means no organiser can sign in ("Sign-in is temporarily unavailable"). |
| Email | None (no domain) and none needed: Google verifies addresses, nothing to reset. |
| Console | `/platform`: Overview, Users, Tournaments, Settings, Audit log. Every write is audited. |
| Impersonation | "View as": read-only, 30 minutes, organisers only, banner on every page, audited. |
| Storage | Bring-your-own bucket per tournament ([BYO_STORAGE.md](../cloudflare/BYO_STORAGE.md)); the console shows each tournament's backend and health. |

## 2. Architecture

```
Browser ── cookie tf_session (captains, pre-phase-2 organiser sessions) ──┐
        └─ cookie tf.session_token (organisers) ──────────────────────────┤
                                                                          ▼
worker/index.ts  handleApi → loadSession (ONE SQL query, no engine) → impersonationGuard → handler
   routes/auth.ts, google.ts, recovery.ts, platform.ts ──► worker/auth/engine.ts  AuthEngine
                                                            └─ ./handRolled, one instance per isolate
   GET /api/auth/callback/google ───────────────────────► engine.callback()
   POST /api/auth/recover ──────────────────────────────► engine.signInUser() (+ audit row, one batch)
```

The engine is built once per isolate and used **only** by requests that need it: Google start and
callback, the recovery link, impersonation, and `/api/auth/me` when the session is due for
extension (older than a day). A normal API request never touches it.

### Two session kinds, one actor

| | Organiser | Captain (and legacy organiser) |
|---|---|---|
| Created by | The Google callback, a recovery link (`engine.signInUser`), "view as"; before 0008 also password sign-in | `POST /api/auth/invite` (unchanged), or a pre-phase-2 login |
| Table | `auth_sessions` (raw 32-character token, unique) | `sessions` (SHA-256 of the token) |
| Cookie | `tf.session_token`, `__Secure-` prefix on https; value `token.base64(HMAC-SHA256(secret, token))`, URL-encoded; HttpOnly, `SameSite=Lax`, `Path=/`; `Max-Age = SESSION_TTL_DAYS` (14), extended in `/me` | `tf_session`, `SameSite=Strict`, 30 days for invite sessions |
| Read by | `loadSession` branch 1 (checked first) | `loadSession` branch 2 |

- The HMAC key is **`BETTER_AUTH_SECRET`** (the name is historical; the hand-rolled engine uses it
  too). Changing it signs every organiser out; captains are unaffected. Without it off localhost the
  engine answers 503 `auth_unavailable`; on localhost a fixed dev secret is used.
- `Lax` is deliberate: the Google callback is a cross-site navigation. Writes stay protected by
  `checkOrigin` (every non-GET request).
- A browser holds one identity: an organiser sign-in clears `tf_session` and deletes that row; an
  invite sign-in clears the organiser cookies and deletes that `auth_sessions` row.
- A captain's or player's account (since 0021 `players.user_id`, no profile; before, `profiles.role =
  'captain'`), or a referee's, can never get an organiser session (Google refuses it, recovery links
  are never minted for it).
- `loadSession` also: verifies the HMAC with WebCrypto (key imported once per isolate), refuses
  expired sessions and disabled users (`disabled = 1` unless `disabled_until` has passed), and
  inserts a missing `profiles` row for an organiser (self-heal; D1 has no transactions across
  separate statements).
- `Actor.isPlatformAdmin` is `auth_users.platform_role = 'admin'`; it resolves to owner of every
  tournament. While viewing as someone, `isPlatformAdmin` is the target's (never true).
- Sessions of existing organisers at deploy time (`tf_session`) keep working until they expire.
  Two features need a new-style session: connecting Google and "View as" answer 400
  `sign_in_again` on a legacy session. Signing out and in once fixes it.

### The engine seam (`worker/auth/engine.ts`)

`AuthEngine`: `signOut`, `refresh`, `googleStart`, `callback`, `signInUser` (the recovery link),
`impersonate`, `stopImpersonating`. No password method exists. Routes import only this interface.
Disabling, deleting, role changes and "sign out everywhere" are plain SQL and need no engine call.
Contract tests: `worker/__tests__/session.test.ts`, `http/bridge.api.ts`. The cookie and session
row formats are those of phase 2, so sessions opened before Google-only stay valid.

### Hand-rolled engine details (`worker/auth/handRolled.ts`)

| Piece | Behaviour |
|---|---|
| Password sign-in, sign-up, change, set | **Removed** (Google-only). The routes answer `410 password_sign_in_removed`. |
| Google start | `POST /api/auth/google/start {intent, next?, invite_token?}` → `{ url }` + a signed `tf.state` cookie. `google_off` (404) unless the flag is on. `continue` is rate-limited to 20 per IP per hour (`oauth_start`); a new account may be created when sign-up is `open`, or `invite` with a usable co-admin invite token. `link` needs an organiser session (captains 403, legacy 400 `sign_in_again`). `next` must be a same-site path. |
| Google callback | State is single-use, valid 10 minutes, stored in `auth_verifications` and bound to the browser by the signed cookie. One outbound fetch (the token endpoint). The ID token is **decoded, not signature-verified**: it arrives over TLS straight from Google's token endpoint in exchange for our code, secret and PKCE verifier (OpenID Connect Core 3.1.3.7, same as better-auth on this flow). Issuer, audience, expiry, `sub`, email and the **nonce** are checked. Always answers a 302. |
| Linking | A Google sign-in whose address matches an existing account links **only if** that account's `email_verified` is 1 **and** Google says the address is verified; otherwise `?error=account_not_linked`. Accounts that had only a password before 0008 are unverified, so they need a recovery link and then connect Google while signed in. `scripts/cf-create-user.ts` creates organisers verified (the operator vouches for the address), so their first Google sign-in links. A new Google account is created verified when Google says so. |
| Link while signed in | `intent: link` (any address, needs a live organiser session) **replaces** the account's Google sign-in: one Google account per organiser, the old row deleted in the same batch (audit `user.google_linked` with `replaced: true`). A Google account already linked to another organiser: `?error=google_in_use`. There is no unlink (Google is the only method; `POST /api/auth/google/unlink` is 410). |
| Google address and picture | Kept on the account row (`auth_accounts.email`, 0008) and `auth_users.image`, refreshed at each sign-in in the same batch as the session; shown on `/account` (`SessionPayload.user.google`). Rows linked before 0008 show no address until the next sign-in. |
| New Google user | `auth_users` (password_hash `!no-password`) + `profiles` (`admin`) + `auth_accounts` (google, with the address) + two audit rows (`user.signup` with method google, `user.google_linked`) in one batch; lands on `/new` (or back on `/join` when it started from a co-admin invite). Subject to the sign-up mode and the sign-up rate rules. |
| Callback errors | `/login?error=` (or `/account?error=` for link): `account_not_linked`, `signup_disabled`, `banned`, `state_mismatch`, `access_denied`, `google_failed`, `google_in_use` (link only). |
| Impersonation | `impersonate` opens a 30-minute `auth_sessions` row with `impersonated_by` and stashes the admin's own session token in a signed `tf.admin_session` cookie; `stopImpersonating` restores it (or signs out if the admin session is gone). |
| Atomicity | Every multi-row write is one D1 batch. (The dormant better-auth engine writes sequentially.) |

Every account's `password_hash` is the placeholder `!no-password` (0008 rewrote older values such as
`!better-auth`, `!invite-only` and PBKDF2 hashes; new captains and organisers get it too).

## 3. Schema (`0006_auth_platform.sql`)

Additive. Details and backfill: [MIGRATION.md](../cloudflare/MIGRATION.md).

- `auth_users` gains `name`, `email_verified`, `image`, `platform_role` (`user`|`admin`),
  `disabled_reason`, `disabled_until`. `banned` maps onto the existing `disabled` column.
- `auth_sessions`, `auth_accounts` (`credential` and `google` rows), `auth_verifications` (OAuth
  state).
- `tournaments.disabled_at`, `disabled_reason`.
- `platform_audit` (no foreign keys: rows outlive what they describe; 365-day retention) and
  `platform_settings` (JSON values).
- Mirrors kept for a code rollback: `is_platform_admin` written beside `platform_role` (to be removed
  by a later cleanup migration). The password-hash mirror is gone: 0008 set `auth_users.password_hash`
  to the placeholder `!no-password` everywhere and deleted the `credential` rows (section 11).
  `email_tokens` and `auth_users.email_verified_at` (0005) stay unused.

## 4. API

Only these paths exist under `/api/auth/`; anything else (better-auth's old `sign-in/email`,
`sign-up/email`, `get-session`, `admin/*`) answers 404.

| Route | Notes |
|---|---|
| `GET /api/auth/me` | Session payload (`user.google_linked`, `user.google` = address and picture) plus `config` (`signup`, `google`, limits, ...). Extends an organiser session when it is older than a day. 200 with nulls when signed out. |
| `POST /api/auth/logout` | Ends whichever session the browser has. |
| `POST /api/auth/invite` | Captain invite links, unchanged; also clears organiser cookies. |
| `POST /api/auth/google/start`, `GET /api/auth/callback/google` | Section 2. |
| `POST /api/auth/recover` | The break-glass recovery link (section 11). |
| `POST /api/auth/login`, `signup`, `password`, `password/set`, `google/unlink` | **410** `password_sign_in_removed`. |

**Platform API** (`worker/routes/platform.ts`): every route starts with `requirePlatformAdmin`
(401 signed out, **404** for everyone else, so the surface is invisible), except
`impersonation/stop`. Every write puts its `platform_audit` row in the same D1 batch (the two
engine-owned write, impersonation sessions, is audited next to the engine call). There is no
password reset (its route is gone: 404).
Full reference and guards: [PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md).

```
GET  /api/platform/overview            GET  /api/platform/settings       GET  /api/platform/audit
GET  /api/platform/users               PATCH /api/platform/settings      GET  /api/platform/abuse
GET  /api/platform/users/:id           GET  /api/platform/tournaments    POST /api/platform/abuse/disable-ip
POST /api/platform/users/:id/{disable,enable,sign-out,platform-admin,impersonate}
DELETE /api/platform/users/:id         POST /api/platform/impersonation/stop
POST /api/platform/tournaments/:id/{disable,enable,visibility,transfer}
DELETE /api/platform/tournaments/:id
```

## 5. Settings and switches

| Setting (`platform_settings`) | Default | Range | Effect |
|---|---|---|---|
| `signup_mode` | `open` | `open` / `invite` / `closed` | Whether a first Google sign-in creates an account. Effective mode is the **stricter** of this and the `SIGNUP_MODE` var (the var is the kill switch). |
| `google_signin` | `off` (production: `on`) | `on` / `off` | Needs both Google secrets. **Off blocks all organiser sign-in**; the console warns before saving it. |
| `tournaments_per_account` | 3 | 1-20 | Owned tournaments. |
| `max_live_auctions` | 4 | 1-8 | Auctions `active` and updated within 6 hours, platform-wide. |
| `signups_global_day` | 200 | 0-1000 | Circuit breaker; 0 pauses sign-ups. |

A missing row means the default. Settings are read once per request (in the same D1 batch as the
session payload).

## 6. Security properties worth knowing

- Organiser identity is signed (HMAC) and looked up by one parameterised query; a bad signature is
  treated as signed out.
- PKCE (S256), nonce, one-time 10-minute state bound to the browser, exact redirect URI (built from
  `BETTER_AUTH_URL` off localhost), `redirect_uri`/`next` limited to same-site paths.
- No implicit account takeover: Google never links into an unverified local email.
- No Google token is stored. Google profile data kept: `sub`, name, email, picture URL.
- Disabled accounts are refused at session load and at sign-in. Disabling and "sign out everywhere"
  delete rows in **both** session tables.
- Platform admins cannot be disabled, deleted or viewed as, cannot demote themselves, and the last
  one cannot be removed (SQL-guarded).
- Audit rows never hold passwords, tokens or secrets (tested); recovery tokens never reach D1 or the
  log (only their SHA-256 is stored, in `auth_verifications`).
- The recovery link is the only non-Google organiser sign-in: minted only with database access,
  single use, 15 minutes, rate limited with no off switch, failing closed (section 11).
- `GOOGLE_OAUTH_MOCK` and `STORAGE_TEST_LOOPBACK` (tests only) are honoured only when the request
  host is localhost.

## 7. CPU gate G0 and the better-auth decision (history)

Since 0008 the password rows below are history: production measured password sign-in at 8-11 ms
and sign-up at 12 ms (`cpuTime`, 2026-12-03) against the Google callback's 3-5 ms, which led to
Google-only. better-auth has been removed from the dependencies.

Workers Free allows **10 ms of CPU per request**. Measured on workerd with `wrangler dev --local`
(V8 CPU profile of the user Worker's isolate, 100 µs sampling, 20 runs per cell, medians, ms).
"Cold" = first auth request in a fresh isolate. Profiler overhead is included: compare columns, do
not read them directly against the 10 ms limit.

| Request | Before phase 2 | better-auth 1.7.29, lazy | better-auth, module scope | **Hand-rolled (in use)** |
|---|---|---|---|---|
| Sign-in, cold | 8.4 | 49.4 | 17.8 | **8.8** |
| Sign-up, cold | 8.0 | 52.1 | 19.6 | **9.1** |
| `/me` refresh, cold | n/a | 43.9 | 12.3 | **5.6** |
| Google callback, cold | n/a | 56.8 | 25.4 | **8.6** |
| Sign-in, warm | 6.6 | 8.2 | n/a | **6.4** |
| Sign-up, warm | 6.1 | 9.1 | n/a | **5.9** |
| Google callback, warm | n/a | 9.8 | n/a | **5.0** |
| Plain authorised read, warm | 2.4 | 2.6 | n/a | **2.3** |

Verdict: better-auth **fails** the gate: 44-57 ms on first use in an isolate (18-25 ms even with
module-scope construction) against 10 ms; warm medians were also above the 8 ms the plan asked
for. `storeStateStrategy: 'cookie'` only affects OAuth state and cannot fix sign-in. The plan's
fallback (section 1.4) was built instead and lands within about 1 ms of the old code, cold and
warm. Worker bundle at that commit: 217 KiB, 52.7 KiB gzip (better-auth would add about 213 KiB gzip).

**Not confirmed:** `cpuTime` and error 1102 on a real Free isolate in Workers Logs, Cloudflare's CPU
speed versus the measuring Mac, and real Google. Check Workers Logs after the first production
sign-ins (DEPLOY.md R7).

## 8. Tests

| Command | What |
|---|---|
| `npm test` | Unit suites in `src/__tests__` and `worker/__tests__` (sessions and cookies across 0008, the engine contract with a fake Google, the recovery route on SQLite: once, expired, reused, wrong, captain, disabled, rate limits, a broken limiter, the script's SQL; platform guards and settings, tenancy and `appConfig`, storage rules, console formatting). |
| `npm run test:api` | `worker/__tests__/http/*.api.ts` against a local `wrangler dev` with a temp D1 and a fake Google (`fakeGoogle.ts`); every organiser signs in through the fake Google: accounts and sign-up modes, the removed password endpoints (410), Google flows (PKCE, state tamper/replay, linking refusals and replacement, banned), the recovery link, platform console, authorisation matrix, bridge contract, storage. |
| `npm run e2e` | Specs in `e2e/specs` against a production-like local database (0001-0004 by hand, a seed, then 0005-0008): Google sign-up and sign-in, `/account`, the recovery link, the platform console, storage (auth-platform); two organisers and the live auctions (onboarding); the migration chain including 0008 on a copy of production as it is today (migration); the demo; regressions. |
| `packages/storage` | `cd packages/storage && npm install && npm test`: offline, SigV4 vectors, SSRF cases, secrets, connection test, driver contract. |

## 9. Differences from the plan

| Plan | As built |
|---|---|
| better-auth runs the engine | Hand-rolled engine; better-auth was dormant (section 7), then removed with passwords. The comments in `0006` and some modules still say "better-auth" for tables, cookie format and `BETTER_AUTH_*` names. |
| Email + password and Google side by side | Google only since 0008 (section 11); the lockout safety net is a command-line recovery link, not a password. |
| Account-linking and callback errors via better-auth strings mapped to five codes | Six codes: adds `google_failed` for everything else. |
| `GET /api/platform/abuse`: sign-ups grouped by IP from `rate_events` | Built from the `user.signup` audit rows (last 7 days), so IPs older than the audit window do not appear and Google sign-ups count too. |
| Overview shows sign-ups today and a 30-day figure | The API reports only `signups_today`; the UI shows other windows only where it can derive them and hides the 30-day one. The abuse block (suspicious IPs) sits on the Overview, not on Settings. |
| `link` and "View as" work for any signed-in organiser | They need a current-style session: a pre-deploy `tf_session` organiser gets 400 `sign_in_again`. |
| Delete user confirms with `confirm_email` | Same; captains (no real email) confirm with their name. |
| `StorageBackendInfo` has one variant (`platform-r2`) | Phase 2 shipped that; WP-S added the `byo` variant (provider, status, health, mode, bytes, objects). |
| Prototype files in `plans/auth-proto/` | Live in `docs/design/auth-proto/`. |
| E2E scenario of section 8.4 (WP-G) | `e2e/specs/auth-platform.e2e.ts`, rewritten for Google-only. |

## 10. Source map

| Area | Files |
|---|---|
| Engine | `worker/auth/engine.ts`, `handRolled.ts`, `session.ts`, `invite.ts` (also `NO_PASSWORD`) |
| Routes | `worker/routes/auth.ts`, `google.ts`, `recovery.ts`, `platform.ts`, `worker/index.ts` (routing, cron) |
| Platform logic | `worker/platform/audit.ts`, `settings.ts`, `queries.ts`, `storage.ts`; `worker/limits.ts`; `worker/context.ts` |
| SPA | `src/features/authentication/*` (Login (also `/signup`), Join, Recover, `GoogleButton`), `src/features/dashboard/AccountPage.tsx`, `src/features/platform/*`, `src/components/layout/ImpersonationBanner.tsx`, `PlatformLayout.tsx`, `src/features/public/PrivacyPage.tsx`, `TermsPage.tsx` |
| Types | `src/types/tenancy.ts`, `platform.ts`, `storage.ts` |
| Ops | `scripts/cf-create-user.ts`, `scripts/cf-platform.ts` (`recovery-link`) |
| Migration | `migrations/0008_google_only.sql` |

## 11. Google-only (migration 0008)

Organisers sign in and sign up **only** with "Continue with Google"; captains keep their invite
links; there is no password anywhere. Owner's decision, December 2026: password sign-in and sign-up
cost 8-12 ms CPU on production against the 10 ms Free limit (Google: 3-5 ms), needed no email set-up
to replace, and were attack surface.

| Area | Change |
|---|---|
| SPA | `/login` and `/signup` render the same page (the heading differs): "Continue with Google" and "Tourney uses Google to sign in", no form, no Turnstile. Google switched off: "Sign-in is temporarily unavailable", no fallback. `/join` offers Google only. `/account` shows the Google account (address, picture), "Use a different Google account", sign out; no password section, no disconnect. The demo shows its role buttons as before (no Google UI); the legacy Supabase backend keeps its own email form. |
| Worker | Password routes answer 410; the engine has no password paths; better-auth, `worker/auth/password.ts`, `accounts.ts`, `turnstile.ts` and `routes/account.ts` are deleted; `turnstile_site_key` left `AppConfig`, `TURNSTILE_SITE_KEY` and `PASSWORD_HASH_ITERATIONS` left `wrangler.jsonc` (the `TURNSTILE_SECRET` secret can be deleted). Sessions: same cookie and rows. Rate limits stay on Google start and Google sign-up. |
| Console | No "Reset password" (UI and API). Users show the sign-in method: Google, Invite link, or "No sign-in method" (an organiser locked out by 0008). Settings: no Turnstile; the Google switch warns that off blocks all organiser sign-in. |
| Data (`0008`) | Adds `auth_accounts.email`; deletes every `credential` row; sets `password_hash = '!no-password'` and `must_change_password = 0` on every account. Google rows and sessions untouched. Rollout: [DEPLOY.md](../cloudflare/DEPLOY.md) Part G. |

### Lockout recovery

The only non-Google organiser sign-in, for an organiser who lost their Google account (or a
password-only organiser after 0008). Operator steps: [PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md),
"Lockout recovery".

| Piece | Behaviour |
|---|---|
| Minting | `node scripts/cf-platform.ts recovery-link <email> [origin]` prints SQL (stdout) and `<origin>/recover#<token>` (stderr). Token: 32 random bytes, base64url. Stored: `auth_verifications` row, identifier `recovery:` + SHA-256 hex, value `{"user_id"}`, `expires_at` now + 15 minutes. Organisers only (the SQL joins `profiles.role = 'admin'`); an earlier unused link of the same account is deleted; audit `user.recovery_link`, actor `cli`. |
| Redeeming | `POST /api/auth/recover {token}`: (1) rate limits **first and always** (5 per IP, 30 platform-wide per hour, `RATE_LIMITS=off` ignored; an error in the limiter refuses the request); (2) the row is deleted as it is read (`DELETE ... RETURNING`), so it is single use even when refused; (3) expired → 401 `recovery_expired`, unknown/used/malformed → 401 `recovery_invalid`; (4) the account must be an enabled organiser (captain → `recovery_invalid`, disabled → 403); (5) `engine.signInUser` opens an ordinary organiser session with the audit row `user.recovery_login` in the same batch; the browser's previous session ends. Response: `SessionPayload` + `redirect: '/account'`. |
| SPA | `/recover#<token>` (outside the layouts, like `/invite`): removes the fragment from the address bar, posts it, then `location.replace('/account')`. There the organiser connects Google (`intent: link`), which replaces any Google account the organiser had. |
| Google app suspended | Not a per-user problem: make a new OAuth client and update the two secrets ([GOOGLE_OAUTH.md](../cloudflare/GOOGLE_OAUTH.md)). Accounts are matched by Google's `sub`, which belongs to the Google account, so they carry over. |
