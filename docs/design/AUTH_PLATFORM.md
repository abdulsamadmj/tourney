# Auth platform: as built

What phase 2 (and the storage package that landed with it) actually shipped. The original plan,
[AUTH_PLATFORM_PLAN.md](./AUTH_PLATFORM_PLAN.md), is kept unchanged as the decision record; where
the build differs from it, this page says so (section 9). Phase 1 (multi-tenancy) is in
[MULTI_TENANT.md](./MULTI_TENANT.md). Operations: [DEPLOY.md](../cloudflare/DEPLOY.md),
[PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md), [GOOGLE_OAUTH.md](../cloudflare/GOOGLE_OAUTH.md),
[BYO_STORAGE.md](../cloudflare/BYO_STORAGE.md).

## 1. Summary

| Topic | As built |
|---|---|
| Goal | Organisers onboard themselves with email + password or **Continue with Google**; the platform owner runs a `/platform` console. $0, Cloudflare Workers Free. |
| Live auth engine | **Hand-rolled**, `worker/auth/handRolled.ts` (no auth library). |
| better-auth | `better-auth@1.7.29` is kept **dormant** in `worker/auth/betterAuth.ts`, behind a one-line `ENGINE` switch in `worker/auth/engine.ts`, for the paid Workers plan. It is not in the Worker bundle while the switch points at `handRolled`. It failed the CPU gate (section 7). |
| Tables | `auth_users` stays the user table (same ids; every foreign key keeps working). New: `auth_sessions`, `auth_accounts`, `auth_verifications`, `platform_audit`, `platform_settings` (migration `0006`). Table and cookie shapes are better-auth's, so either engine runs on them. |
| Sessions | Organisers: `auth_sessions` + signed cookie `tf.session_token`. Captains and pre-phase-2 organiser sessions: `sessions` + `tf_session` (unchanged). One `Actor`. |
| Passwords | PBKDF2 (`worker/auth/password.ts`, 20,000 iterations by default). Hash in `auth_accounts.password` (provider `credential`), mirrored to `auth_users.password_hash`. Nobody reset a password at rollout. |
| Google | Authorization-code flow with PKCE, signed one-time state and a nonce; no Google token is stored. On only when both secrets exist **and** the console setting `google_signin` is `on`. |
| Email | None (no domain): no verification, no self-service reset. The platform admin resets passwords in the console. |
| Console | `/platform`: Overview, Users, Tournaments, Settings, Audit log. Every write is audited. |
| Impersonation | "View as": read-only, 30 minutes, organisers only, banner on every page, audited. |
| Storage | Bring-your-own bucket per tournament ([BYO_STORAGE.md](../cloudflare/BYO_STORAGE.md)); the console shows each tournament's backend and health. |

## 2. Architecture

```
Browser ── cookie tf_session (captains, pre-phase-2 organiser sessions) ──┐
        └─ cookie tf.session_token (organisers) ──────────────────────────┤
                                                                          ▼
worker/index.ts  handleApi → loadSession (ONE SQL query, no engine) → impersonationGuard → handler
   routes/auth.ts, account.ts, google.ts, platform.ts ──► worker/auth/engine.ts  AuthEngine
                                                            └─ lazy import(ENGINE), one instance per isolate
                                                               = ./handRolled   (in use)
                                                               | ./betterAuth   (dormant)
   GET /api/auth/callback/google ───────────────────────► engine.callback()
```

The engine is loaded **only** by requests that need it: sign-in, sign-up, Google start and callback,
connect/disconnect Google, password change/set/reset, impersonation, and `/api/auth/me` when the
session is due for extension (older than a day). A normal API request never touches it.

### Two session kinds, one actor

| | Organiser | Captain (and legacy organiser) |
|---|---|---|
| Created by | `engine.signInEmail`, `signUpEmail`, Google callback | `POST /api/auth/invite` (unchanged), or a pre-deploy login |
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
- A captain account (`profiles.role = 'captain'`, placeholder email `...@invite.invalid`) can never
  get an organiser session or a credential row.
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

`AuthEngine`: `signUpEmail`, `signInEmail`, `signOut`, `refresh`, `changePassword`, `setOwnPassword`,
`adminSetPassword`, `googleStart`, `callback`, `unlinkGoogle`, `impersonate`, `stopImpersonating`.
Routes import only this interface. Disabling, deleting, role changes and "sign out everywhere" are
plain SQL and need no engine call. Both engines run the same contract tests
(`worker/__tests__/session.test.ts`, `http/bridge.api.ts`).

**Switching engines** (for example on Workers Paid): change the one `ENGINE` line in
`worker/auth/engine.ts` from `import('./handRolled')` to `import('./betterAuth')`. Schema, routes
and SPA do not change. Expect first-use CPU of about 18-57 ms (section 7), and re-read better-auth's
security notes before relying on it.

### Hand-rolled engine details (`worker/auth/handRolled.ts`)

| Piece | Behaviour |
|---|---|
| Sign-in | One PBKDF2 per attempt, also for unknown emails and password-less accounts (a dummy hash), so timing does not reveal accounts. A disabled account gets the same 401 as a wrong password. Failed attempts: 8 per email and 30 per IP per 15 minutes (`login_attempts`). A hash at another cost is re-hashed on sign-in. An account with only `auth_users.password_hash` (written by a script or the old Worker) is accepted and gets its `credential` row. |
| Sign-up | Order: mode, fields, rate limits, Turnstile, invite token (invite mode), email exists, then one D1 batch writes user + credential + profile (`role = 'admin'`) + audit `user.signup`, then the session. `409 email_taken` reveals that an address exists (bounded by Turnstile and the IP limits). |
| Password change | Ends the user's other sessions in both tables. A Google-only account gets `400 no_password` and uses `POST /api/auth/password/set` once (`400 password_already_set` afterwards). |
| Google start | `POST /api/auth/google/start {intent, next?, invite_token?}` → `{ url }` + a signed `tf.state` cookie. `google_off` (404) unless the flag is on. `continue` is rate-limited to 20 per IP per hour (`oauth_start`); a new account may be created when sign-up is `open`, or `invite` with a usable co-admin invite token. `link` needs an organiser session (captains 403, legacy 400 `sign_in_again`). `next` must be a same-site path. |
| Google callback | State is single-use, valid 10 minutes, stored in `auth_verifications` and bound to the browser by the signed cookie. One outbound fetch (the token endpoint). The ID token is **decoded, not signature-verified**: it arrives over TLS straight from Google's token endpoint in exchange for our code, secret and PKCE verifier (OpenID Connect Core 3.1.3.7, same as better-auth on this flow). Issuer, audience, expiry, `sub`, email and the **nonce** are checked. Always answers a 302. |
| Linking | A Google sign-in whose address matches an existing account links **only if** that account's `email_verified` is 1 **and** Google says the address is verified; otherwise `?error=account_not_linked`. Password accounts are created unverified (no email exists), so users connect Google while signed in (`intent: link`, any address allowed, needs a live session). A new Google account is created verified when Google says so. Unlinking is refused (`400 last_sign_in_method`) when Google is the only method. |
| New Google user | `auth_users` + `profiles` (`admin`) + `auth_accounts` (google) + two audit rows (`user.signup` with method google, `user.google_linked`) in one batch; lands on `/new`. Subject to the sign-up mode and the sign-up rate rules. |
| Callback errors | `/login?error=` (or `/account?error=` for link): `account_not_linked`, `signup_disabled`, `banned`, `state_mismatch`, `access_denied`, `google_failed`. |
| Impersonation | `impersonate` opens a 30-minute `auth_sessions` row with `impersonated_by` and stashes the admin's own session token in a signed `tf.admin_session` cookie; `stopImpersonating` restores it (or signs out if the admin session is gone). |
| Atomicity | Every multi-row write is one D1 batch. (The dormant better-auth engine writes sequentially.) |

The placeholder `password_hash` value for Google-created accounts is the string `!better-auth`
(a leftover from the design; it never matches a PBKDF2 hash).

## 3. Schema (`0006_auth_platform.sql`)

Additive. Details and backfill: [MIGRATION.md](../cloudflare/MIGRATION.md).

- `auth_users` gains `name`, `email_verified`, `image`, `platform_role` (`user`|`admin`),
  `disabled_reason`, `disabled_until`. `banned` maps onto the existing `disabled` column.
- `auth_sessions`, `auth_accounts` (`credential` and `google` rows), `auth_verifications` (OAuth
  state).
- `tournaments.disabled_at`, `disabled_reason`.
- `platform_audit` (no foreign keys: rows outlive what they describe; 365-day retention) and
  `platform_settings` (JSON values).
- Mirrors kept for a code rollback: the hash in `auth_users.password_hash`, and
  `is_platform_admin` written beside `platform_role`. They are removed by a later cleanup
  migration, after the rollback window. `email_tokens` and `auth_users.email_verified_at` (0005)
  stay unused.

## 4. API

Only these paths exist under `/api/auth/`; anything else (better-auth's own `sign-in/email`,
`sign-up/email`, `get-session`, `admin/*`) answers 404.

| Route | Notes |
|---|---|
| `GET /api/auth/me` | Session payload plus `config` (`signup`, `turnstile_site_key`, `google`, limits, ...). Extends an organiser session when it is older than a day. 200 with nulls when signed out. |
| `POST /api/auth/login`, `signup`, `logout` | As phase 1, on the engine. |
| `POST /api/auth/password`, `password/set` | Change; first password for a Google-only account. |
| `POST /api/auth/invite` | Captain invite links, unchanged; also clears organiser cookies. |
| `POST /api/auth/google/start`, `GET /api/auth/callback/google`, `POST /api/auth/google/unlink` | Section 2. |

**Platform API** (`worker/routes/platform.ts`): every route starts with `requirePlatformAdmin`
(401 signed out, **404** for everyone else, so the surface is invisible), except
`impersonation/stop`. Every write puts its `platform_audit` row in the same D1 batch (the two
engine-owned writes, impersonation sessions and the reset hash, are audited next to the engine call).
Full reference and guards: [PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md).

```
GET  /api/platform/overview            GET  /api/platform/settings       GET  /api/platform/audit
GET  /api/platform/users               PATCH /api/platform/settings      GET  /api/platform/abuse
GET  /api/platform/users/:id           GET  /api/platform/tournaments    POST /api/platform/abuse/disable-ip
POST /api/platform/users/:id/{disable,enable,sign-out,reset-password,platform-admin,impersonate}
DELETE /api/platform/users/:id         POST /api/platform/impersonation/stop
POST /api/platform/tournaments/:id/{disable,enable,visibility,transfer}
DELETE /api/platform/tournaments/:id
```

## 5. Settings and switches

| Setting (`platform_settings`) | Default | Range | Effect |
|---|---|---|---|
| `signup_mode` | `open` | `open` / `invite` / `closed` | Effective mode is the **stricter** of this and the `SIGNUP_MODE` var (the var is the kill switch). It is reported `closed` to the SPA when Turnstile is unavailable (no secret off localhost). |
| `google_signin` | `off` | `on` / `off` | Offered only with both Google secrets. |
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
- Audit rows never hold passwords, tokens or secrets (tested). The temp password of a reset is
  returned once and never logged or audited.
- `GOOGLE_OAUTH_MOCK` and `STORAGE_TEST_LOOPBACK` (tests only) are honoured only when the request
  host is localhost.

## 7. CPU gate G0 and the better-auth decision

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
| `npm test` | Unit suites in `src/__tests__` and `worker/__tests__` (sessions and cookies, platform guards and settings, tenancy and `appConfig`, storage rules, PBKDF2 budget, console formatting). |
| `npm run test:api` | `worker/__tests__/http/*.api.ts` against a local `wrangler dev` with a temp D1 and a fake Google (`fakeGoogle.ts`): accounts, Google flows (PKCE, state tamper/replay, linking refusals, banned, unlink), platform console, authorisation matrix, bridge contract, storage. |
| `npm run e2e` | Playwright specs in `e2e/specs` against a production-like local database. The auth-platform spec of plan WP-G (section 8.4) is **not in this branch**; existing specs: demo, migration, onboarding, regression. |
| `packages/storage` | `cd packages/storage && npm install && npm test`: offline, SigV4 vectors, SSRF cases, secrets, connection test, driver contract. |

## 9. Differences from the plan

| Plan | As built |
|---|---|
| better-auth runs the engine | Hand-rolled engine in use; better-auth dormant (section 7). The comments in `0006`, `wrangler.jsonc` and some modules still say "better-auth" for tables, cookie format and `BETTER_AUTH_*` names. |
| Account-linking and callback errors via better-auth strings mapped to five codes | Six codes: adds `google_failed` for everything else. |
| `GET /api/platform/abuse`: sign-ups grouped by IP from `rate_events` | Built from the `user.signup` audit rows (last 7 days), so IPs older than the audit window do not appear and Google sign-ups count too. |
| Overview shows sign-ups today and a 30-day figure | The API reports only `signups_today`; the UI shows other windows only where it can derive them and hides the 30-day one. The abuse block (suspicious IPs) sits on the Overview, not on Settings. |
| `link` and "View as" work for any signed-in organiser | They need a current-style session: a pre-deploy `tf_session` organiser gets 400 `sign_in_again`. |
| Delete user confirms with `confirm_email` | Same; captains (no real email) confirm with their name. |
| `StorageBackendInfo` has one variant (`platform-r2`) | Phase 2 shipped that; WP-S added the `byo` variant (provider, status, health, mode, bytes, objects). |
| Prototype files in `plans/auth-proto/` | Live in `docs/design/auth-proto/`. |
| E2E scenario of section 8.4 (WP-G) | Not present on this branch. |

## 10. Source map

| Area | Files |
|---|---|
| Engine seam and engines | `worker/auth/engine.ts`, `handRolled.ts`, `betterAuth.ts` (dormant), `accounts.ts`, `password.ts`, `session.ts`, `turnstile.ts`, `invite.ts` |
| Routes | `worker/routes/auth.ts`, `account.ts`, `google.ts`, `platform.ts`, `worker/index.ts` (routing, cron) |
| Platform logic | `worker/platform/audit.ts`, `settings.ts`, `queries.ts`, `storage.ts`; `worker/limits.ts`; `worker/context.ts` |
| SPA | `src/features/authentication/*` (Login, Signup, Join, `GoogleButton`), `src/features/dashboard/AccountPage.tsx`, `src/features/platform/*`, `src/components/layout/ImpersonationBanner.tsx`, `PlatformLayout.tsx`, `src/features/public/PrivacyPage.tsx`, `TermsPage.tsx` |
| Types | `src/types/tenancy.ts`, `platform.ts`, `storage.ts` |
| Ops | `scripts/cf-create-user.ts`, `scripts/cf-platform.ts` |
