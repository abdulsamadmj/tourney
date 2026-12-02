# Tourney phase 2: better-auth, Google sign-in and the platform console

Goal: organisers onboard themselves with email + password or "Continue with Google"; the platform owner gets a
`/platform` console to manage users and tournaments. Stays on the Cloudflare free plan, $0.

Base: branch `feat/multi-tenant` after the integration fixes land (checked at `6b2ce62`). Read
`docs/design/MULTI_TENANT.md` first; this plan reuses its rules for worktrees, ports and file ownership (its section 7).

Build order: **WP-A (contracts + CPU gate) → WP-B, C, D, E, F in parallel → WP-G (QA) + WP-H (docs)**.

Contents: [1 Decision record](#1-decision-record) · [2 Architecture and schema](#2-architecture-and-schema) ·
[3 API](#3-api) · [4 SPA](#4-spa) · [5 Google runbook](#5-google-cloud-runbook-for-the-owner) ·
[6 Anything else](#6-anything-else-checklist) · [7 Work packages](#7-work-packages) · [8 Tests](#8-test-plan) ·
[9 Rollout](#9-rollout-and-rollback) · [10 Sources](#10-sources)

## Decisions at a glance

| Topic | Decision |
|---|---|
| Library | `better-auth` **1.7.29**, pinned exactly (no `^`). Server only; the SPA does not load the better-auth client. |
| How much of it | better-auth owns organiser identity: password sign-in and sign-up, Google OAuth, linking, organiser sessions, impersonation. Our router, error shape, rate limits, Turnstile and authorisation stay. |
| Tables | **Bridge, not a move.** better-auth's `user` model is mapped onto the existing `auth_users` table (same ids, every foreign key keeps working). Three new tables: `auth_sessions`, `auth_accounts`, `auth_verifications`. Migration `0006` only adds. |
| Passwords | better-auth's default scrypt is replaced by our PBKDF2 (`worker/auth/password.ts`) through `emailAndPassword.password.hash/verify`. Existing hashes are copied to `auth_accounts.password`; nobody resets a password. |
| Captains | Stay separate: same invite links, same `sessions` table, same `tf_session` cookie, same code. They are rows in `auth_users` (so the console lists them) but never get a better-auth session. |
| Session → actor | `loadSession` reads better-auth's cookie and `auth_sessions` with **our own single SQL query**, as today. better-auth code does not run on normal API requests. |
| better-auth over HTTP | Only `GET /api/auth/callback/google`. Everything else goes through our routes, which call `auth.api.*` in process. `/api/auth/admin/*` is never routed. |
| Platform admin | `auth_users.platform_role` (`user` / `admin`), read by better-auth's admin plugin. `is_platform_admin` stays as a mirror until the rollback window closes. |
| Account linking | Never automatic into an account whose email is unverified (better-auth's default, kept). Existing users connect Google from `/account` while signed in. |
| Email | None (no domain). No verification, no self-service reset. The platform admin resets passwords in the console. |
| Impersonation | Offered, read-only, 30 minutes, organisers only, banner on every page, audited. |
| Google sign-in flag | On only when both Google secrets exist **and** the platform setting `google_signin` is `on`. |
| Fallback | If the CPU gate in WP-A fails, swap the engine for a hand-rolled Google OAuth module (section 1.4). Schema, routes and SPA do not change. |

---

## 1. Decision record

### 1.1 What was checked, and how

Three kinds of evidence. "Source" = read in the installed `better-auth@1.7.29` package. "Prototype" = run locally
(files in `plans/auth-proto/`, next to this document: `proto.mjs`, `draft0006.sql`, `full.ts`). "Docs" = section 10.

The prototype applied migrations 0001–0005 and the draft 0006 to SQLite (`node:sqlite`), seeded a PBKDF2 admin and an
invite-only captain, and ran better-auth with the mapping of section 2.2. It ran on Node 24 on this Mac, **not on
Workers**: CPU numbers are indicative only.

| Question | Finding | Evidence |
|---|---|---|
| Current version | 1.7.29, published 2026-11-28. No 2.0. Use ≥ 1.7.16 (security release 2026-11-03, 12 advisories including "OAuth sign-in can treat an unverified provider email as verified"). | npm, docs |
| Default password hash | scrypt N=16384, r=16, p=1, 64-byte key. On Workers the `workerd` export picks `node:crypto` scrypt. No published CPU number for Workers Free; Cloudflare says auth workloads "typically use 10–20 ms". Older pure-JS versions hit the limit (issues #969, #8860). | Source, docs |
| Can PBKDF2 be reused | Yes. `password: { hash(password), verify({ hash, password }) }`. The hash lives in `account.password` where `providerId = 'credential'` and `accountId = user id`. The existing admin signed in with the old password after the backfill. | Source, prototype |
| CPU with our PBKDF2 | Warm sign-in 4.9 ms, of which PBKDF2 is 4.0 ms. Warm `getSession` 1.0 ms. Google callback 3–5 ms. **Cold first call: `$context` init 14 ms, first sign-in 45 ms** (JIT included). | Prototype (Node) |
| Bundle size | Worker bundle with core + Google + admin plugin: 775 KB minified, **213 KB gzip** (esbuild, workerd conditions). Limit: the brief says 3 MB compressed on Free; the limits page read on 2026-12-02 lists 64 MiB uncompressed and no compressed limit. Fine either way. | Prototype, docs |
| D1 | `database: env.DB` works since 1.5 (built-in Kysely D1 dialect, detected by `batch`/`exec`/`prepare`). No `kysely-d1`, no drizzle. No transactions on D1: writes are sequential single statements with no rollback. Use latest 1.7.x: earlier 1.7 releases had D1 regressions (#10551, #11346), now fixed. | Source, docs |
| Our tables | Model and field remapping works on STRICT tables: dates are written as ISO strings (TEXT), booleans as 0/1 (INTEGER). The admin plugin's `banned` maps onto our existing `disabled` column. | Prototype |
| Cookies | `<prefix>.session_token`, `__Secure-` prefix when `baseURL` is https. Value = `encodeURIComponent(token + '.' + base64(HMAC-SHA256(secret, token)))`. The 32-character token is stored raw in the session row. HttpOnly, SameSite=Lax, Path=/. | Source, prototype (HMAC recomputed and matched) |
| Per-request cost | `auth.handler()` rebuilds its router on every request; `auth.api.*` does not. Schema validation introspects the database once per instance unless `advanced.database.validateSchema: false`. | Source, docs, issue #10188 |
| Google | Authorization code flow with PKCE (S256) and signed state, always. The callback makes one outbound fetch (token endpoint) and only decodes the ID token it receives over TLS; no JWKS fetch. | Source, prototype |
| Linking | A Google sign-in whose email matches an existing local user is linked only if that user's `emailVerified` is true (`requireLocalEmailVerified`, default true, becoming unconditional). Otherwise the callback redirects with `error=account_not_linked`. | Source, prototype |
| Admin plugin | Adds `role`, `banned`, `banReason`, `banExpires` on user and `impersonatedBy` on session. Blocks banned users when a session is created (password and Google). No audit log of its own. | Source, prototype |

### 1.2 Verdict

better-auth is feasible on Workers Free **if** it stays off the hot path and uses our PBKDF2. Size and D1 are not
problems. The one open risk is CPU on a cold isolate, which nobody has measured on Workers Free and which a laptop
cannot reproduce. WP-A therefore ends with a measured gate on a real free-plan Worker (section 7, G0).

Why this differs from the earlier "invite links instead" answer: that answer was right for captains and still stands
(no password, no hashing, no library on the bidding path). What changed is the need for Google OAuth and a user
console for organisers, which is where a library pays for itself.

### 1.3 Risks

| Risk | Mitigation |
|---|---|
| Cold-isolate CPU over 10 ms on an auth request (error 1102) | Gate G0. better-auth runs only on sign-in, sign-up, callback, link, password and impersonation requests. Module loaded lazily; instance cached per isolate; `validateSchema: false`; built-in rate limiter off; `auth.api.*` instead of `auth.handler`. Fallback 1.4. |
| No D1 transactions: sign-up can leave a user without a profile | `loadSession` and `sessionPayload` self-heal: a missing `profiles` row for a non-captain is inserted from `auth_users.name`. |
| We read better-auth's cookie and session table ourselves | Exact version pin. Contract test: a cookie issued by better-auth must resolve through `loadSession` (fails on an upgrade that changes the format). |
| Pre-registration takeover (attacker signs up with a victim's email, victim later uses Google) | Implicit linking is refused for unverified local emails. 0006 marks **every** existing account unverified (nothing was ever verified; see 2.3). |
| A second, unaudited admin API | `/api/auth/admin/*` is not routed. All admin actions go through `/api/platform/*`, which writes the audit row. |
| Supply chain and upgrades | Pin, lockfile, read the security notes before each bump, run the contract test. |
| `BETTER_AUTH_SECRET` lost or rotated | Organiser cookies stop verifying; everyone signs in again. Captains are unaffected. Store it in the owner's password manager. |

### 1.4 Alternatives considered

| Option | Why not (or when) |
|---|---|
| Move everything to better-auth's default `user`/`session`/`account` tables | Six tables reference `auth_users(id)`. SQLite cannot repoint foreign keys without rebuilding them: not additive, risky for a live tournament. |
| Shadow rows (better-auth `user` + our `auth_users` kept in sync) | Two sources of truth for email, disable and delete. |
| better-auth for captains too | Puts the library and a signed cookie on the bidding path, changes working invite code, gains nothing. |
| better-auth client + admin plugin endpoints straight from the SPA | Two session stores in the SPA, two error shapes, Turnstile and sign-up mode bypassable unless re-implemented as plugin hooks, admin actions unaudited. |
| **Hand-rolled Google OAuth** (fallback) | About 200 lines: state + PKCE cookie, token exchange, ID-token claims check, rows in the same `auth_accounts` / `auth_sessions`. No dependency and predictable CPU, but we own the security review and get no impersonation, linking or future features (passkeys, 2FA, email flows). Used only if G0 fails. The `AuthEngine` seam (section 3.1) makes it a one-file swap. |

---

## 2. Architecture and schema

### 2.1 Shape

```
Browser ── cookie tf_session (captains, legacy organiser sessions) ──┐
        └─ cookie tf.session_token (organisers, better-auth) ────────┤
                                                                     ▼
worker/index.ts  handleApi → loadSession (one SQL query, no better-auth) → route handler
   routes/auth.ts, account.ts, google.ts, platform.ts ──► worker/auth/engine.ts (AuthEngine)
                                                            └─ lazy import → worker/auth/betterAuth.ts
   GET /api/auth/callback/google ─────────────────────────► engine.callback()
```

Two session kinds, one `Actor`:

| | Organiser | Captain |
|---|---|---|
| Created by | better-auth (password or Google) | `POST /api/auth/invite` (unchanged) |
| Table | `auth_sessions` (raw token, unique) | `sessions` (SHA-256 of the token) |
| Cookie | `tf.session_token` (`__Secure-` on https), signed, SameSite=Lax, 14 days sliding | `tf_session`, SameSite=Strict, 30 days |
| Read by | `loadSession` branch 1 | `loadSession` branch 2 |

Rules:

- `loadSession` checks the better-auth cookie first, then `tf_session`. Organiser sessions that exist at deploy time
  (`tf_session`) keep working until they expire; nobody is signed out by the deploy.
- A browser holds one identity. A better-auth sign-in clears `tf_session` and deletes that `sessions` row; an invite
  sign-in clears the better-auth cookies and deletes that `auth_sessions` row.
- A user whose `profiles.role` is `captain` can never get a better-auth session (`databaseHooks.session.create.before`
  refuses; their email is `...@invite.invalid`, which sign-up also rejects).
- Lax is correct for the organiser cookie: the Google callback is a cross-site navigation. Writes stay protected by
  the existing `checkOrigin` (all non-GET requests).

### 2.2 better-auth configuration (`worker/auth/betterAuth.ts`)

This exact mapping ran in the prototype. Model and field names are load-bearing.

```ts
betterAuth({
  database: env.DB,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,                 // https://tourney.samadmj4.workers.dev ; dev: the browser origin
  basePath: '/api/auth',
  trustedOrigins: [new URL(env.BETTER_AUTH_URL).origin],
  telemetry: { enabled: false },
  rateLimit: { enabled: false },                // ours are in D1 (worker/limits.ts)
  advanced: {
    cookiePrefix: 'tf',
    database: { generateId: () => crypto.randomUUID(), validateSchema: false },
    ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
  },
  user: {
    modelName: 'auth_users',
    fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
    // auth_users.password_hash is NOT NULL with no default; better-auth must supply a value.
    additionalFields: { password_hash: { type: 'string', required: false, defaultValue: '!better-auth', input: false, returned: false } },
  },
  session: {
    modelName: 'auth_sessions', expiresIn: ttlDays(env) * 86400, updateAge: 86400,
    fields: { userId: 'user_id', expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at', ipAddress: 'ip_address', userAgent: 'user_agent' },
  },
  account: {
    modelName: 'auth_accounts',
    fields: { accountId: 'account_id', providerId: 'provider_id', userId: 'user_id', accessToken: 'access_token', refreshToken: 'refresh_token',
              idToken: 'id_token', accessTokenExpiresAt: 'access_token_expires_at', refreshTokenExpiresAt: 'refresh_token_expires_at',
              createdAt: 'created_at', updatedAt: 'updated_at' },
    accountLinking: { enabled: true, allowDifferentEmails: true },   // explicit linking only; implicit stays gated on a verified local email
  },
  verification: { modelName: 'auth_verifications', fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' } },
  emailAndPassword: {
    enabled: true, minPasswordLength: 8, maxPasswordLength: 256, requireEmailVerification: false,
    password: { hash: p => hashPassword(p, iterationsFrom(env.PASSWORD_HASH_ITERATIONS)), verify: ({ hash, password }) => verifyPassword(password, hash) },
  },
  socialProviders: googleConfigured(env) ? { google: {
    clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET,
    prompt: 'select_account',
    disableImplicitSignUp: true,                // a new account is created only when our start route passes requestSignUp
    disableIdTokenSignIn: true,                 // redirect flow only
  } } : {},
  plugins: [admin({
    adminRoles: ['admin'], impersonationSessionDuration: 30 * 60,
    schema: { user: { fields: { role: 'platform_role', banned: 'disabled', banReason: 'disabled_reason', banExpires: 'disabled_until' } },
              session: { fields: { impersonatedBy: 'impersonated_by' } } },
  })],
  databaseHooks: { /* section 2.4 */ },
})
```

Notes:

- Google tokens are not needed after sign-in. `databaseHooks.account.create.before` / `update.before` blank
  `accessToken`, `refreshToken` and `idToken` for `providerId = 'google'`, so no Google token is stored at rest.
- With `allowDifferentEmails: true` a signed-in user may connect a Google account with another address. That is safe
  (it needs a live session) and necessary: `admin@tourney.app` is not a Google account.
- The instance is built on first use and cached in module scope. WP-A also measures the documented module-scope form
  (`import { env } from 'cloudflare:workers'`), which moves construction into the 1-second startup budget, and keeps
  whichever is cheaper.

### 2.3 Migration `migrations/0006_auth_platform.sql`

Additive. One batch, no `BEGIN`/`COMMIT`. Safe under the currently deployed Worker (it ignores new columns and tables).
The auth part ran in the prototype on SQLite after 0001–0005; the platform tables are new here and WP-A must run the
whole file locally before anything else.

```sql
-- ============================================================================
-- Phase 2: better-auth bridge (auth_users stays the user table), platform console.
-- Additive only.
-- ============================================================================

-- better-auth "user" fields that auth_users lacks.
ALTER TABLE auth_users ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE auth_users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1));
ALTER TABLE auth_users ADD COLUMN image TEXT;
-- Admin plugin: role, ban reason, ban expiry. `banned` maps onto the existing `disabled` column.
ALTER TABLE auth_users ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user', 'admin'));
ALTER TABLE auth_users ADD COLUMN disabled_reason TEXT;
ALTER TABLE auth_users ADD COLUMN disabled_until TEXT;

-- Organiser sessions (better-auth). Captain sessions stay in `sessions`.
CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    token TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    impersonated_by TEXT REFERENCES auth_users(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);

-- Sign-in methods: 'credential' (password hash) and 'google' (account_id = Google sub).
CREATE TABLE IF NOT EXISTS auth_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    access_token TEXT,
    refresh_token TEXT,
    id_token TEXT,
    access_token_expires_at TEXT,
    refresh_token_expires_at TEXT,
    scope TEXT,
    password TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (provider_id, account_id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_accounts_user ON auth_accounts(user_id);

-- OAuth state and other short-lived values.
CREATE TABLE IF NOT EXISTS auth_verifications (
    id TEXT PRIMARY KEY NOT NULL,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_verifications_identifier ON auth_verifications(identifier);

-- Platform console.
ALTER TABLE tournaments ADD COLUMN disabled_at TEXT;
ALTER TABLE tournaments ADD COLUMN disabled_reason TEXT;

-- No foreign keys: rows must outlive the users and tournaments they describe.
CREATE TABLE IF NOT EXISTS platform_audit (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    actor_user_id TEXT,
    actor_email TEXT,
    action TEXT NOT NULL,
    target_type TEXT CHECK (target_type IN ('user', 'tournament', 'setting', 'session')),
    target_id TEXT,
    target_label TEXT,
    detail TEXT,              -- JSON, never secrets or passwords
    ip TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_platform_audit_at ON platform_audit(at);
CREATE INDEX IF NOT EXISTS idx_platform_audit_target ON platform_audit(target_type, target_id, at);

CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,      -- JSON
    updated_by TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- ---------------------------------------------------------------- backfill
-- 1. Names, platform role. email_verified stays 0 for everyone: no address was ever verified
--    (0005 set email_verified_at for old accounts without proof), and a verified flag is what
--    lets a Google account with the same address link itself in.
UPDATE auth_users
   SET name = COALESCE((SELECT p.display_name FROM profiles p WHERE p.id = auth_users.id), ''),
       platform_role = CASE WHEN is_platform_admin = 1 THEN 'admin' ELSE 'user' END;

-- 2. Password hashes become 'credential' accounts. Repeatable (also the repair step after a rollback).
INSERT INTO auth_accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
SELECT 'cred_' || u.id, u.id, 'credential', u.id, u.password_hash, u.created_at, u.updated_at
  FROM auth_users u
 WHERE u.password_hash LIKE 'pbkdf2_sha256$%'
   AND NOT EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential');
```

What the backfill does to production today:

| Row | Result |
|---|---|
| `admin@tourney.app` | Same id, `platform_role = 'admin'`, one `credential` account with the same PBKDF2 hash. Signs in with the same password. Ownership rows untouched. |
| Captains (`...@invite.invalid`, `password_hash = '!invite-only'`) | `name` filled in, no `credential` account, so no password or Google path exists for them. Invite links and open sessions untouched. |
| `sessions`, `invites`, `tournament_members`, `profiles` | Not modified. |

`email_tokens` and `auth_users.email_verified_at` (from 0005) stay unused; a later cleanup migration drops them
together with `password_hash` and `is_platform_admin` once the rollback window is closed.

### 2.4 Keeping both worlds consistent (database hooks)

| Hook | Does |
|---|---|
| `user.create.before` | Rejects emails ending `@invite.invalid`. For Google sign-ups (request path is the callback): sign-up mode check and `signupRateRules(ip)`; email sign-ups were already checked by our route. |
| `user.create.after` | Inserts the `profiles` row (`role = 'admin'`, `display_name = name`, `email`). Audit `user.signup` with the method. |
| `session.create.before` | Refuses captain accounts. (The admin plugin's own hook refuses disabled users.) |
| `session.create.after` | Sets `auth_users.last_sign_in_at`. |
| `account.create.before`, `account.update.before` | Blanks Google tokens (2.2). |
| `account.create.after` | `google`: audit `user.google_linked`; if the Google address equals the user's email, set `email_verified = 1`. `credential`: mirror the hash to `auth_users.password_hash`. |
| `account.update.after` | `credential` password changed: mirror to `auth_users.password_hash`. |

The two mirrors (`password_hash`, and `is_platform_admin` written beside `platform_role` in the platform route) exist
so the previous Worker still works after a code rollback. They are removed with the cleanup migration.

### 2.5 `loadSession` (the bridge)

```ts
// worker/auth/session.ts
export const BA_COOKIE = 'tf.session_token';             // also read as '__Secure-tf.session_token'
export interface SessionInfo {
  sessionId: string; actor: Actor; mustChangePassword: boolean;
  kind: 'organiser' | 'legacy';                            // which table the session lives in
  impersonatedBy: string | null;                           // platform admin's user id
  expiresAt: string;
}
export interface Actor { /* unchanged fields */ isPlatformAdmin: boolean /* = platform_role === 'admin' */ }
```

Branch 1 (better-auth cookie present):

1. URL-decode, split at the last `.`, verify the HMAC-SHA256 signature with `BETTER_AUTH_SECRET` (WebCrypto, key
   imported once per isolate). Bad signature → treat as signed out.
2. One query: the current `loadSession` SELECT with `FROM auth_sessions s ... WHERE s.token = ?`, `LEFT JOIN profiles`,
   plus `s.impersonated_by`, `u.platform_role`, `u.disabled_until`, `u.name`.
3. Expired, or `disabled = 1` and (`disabled_until` is null or in the future) → delete the row in `waitUntil`, signed out.
4. No profile and not a captain → insert the organiser profile (self-heal), continue.

Branch 2 is today's code, unchanged. Sliding expiry for organisers happens in `GET /api/auth/me` only (section 3.2).

Impersonation guard, in `handleApi` after `loadSession`: if `impersonatedBy` is set and the method is not GET/HEAD
and the path is not `/api/platform/impersonation/stop` → 403 `impersonation_read_only`. While impersonating,
`isPlatformAdmin` is whatever the *target* has (never admin: admins cannot be impersonated).

---

## 3. API

### 3.1 The engine seam

Routes never import better-auth. They use this interface; `betterAuth.ts` implements it (the fallback of 1.4 would too).

```ts
// worker/auth/engine.ts
export interface AuthCookies { setCookies: string[] }
export interface AuthEngine {
  /** Creates user + credential account + session. Throws HttpError 409 email_taken. */
  signUpEmail(c: Ctx, input: { email: string; password: string; name: string }): Promise<AuthCookies & { userId: string }>;
  /** null = wrong email or password (one PBKDF2 either way). Throws 403 account_disabled. */
  signInEmail(c: Ctx, email: string, password: string): Promise<(AuthCookies & { userId: string }) | null>;
  signOut(c: Ctx): Promise<AuthCookies>;
  /** Extends the session when it is older than a day; returns the refreshed cookie, or none. */
  refresh(c: Ctx): Promise<AuthCookies>;
  changePassword(c: Ctx, current: string, next: string): Promise<boolean>;   // also ends the user's other sessions
  /** First password for a Google-only account (the caller's own). */
  setOwnPassword(c: Ctx, next: string): Promise<void>;
  /** Platform admin sets a password for someone else. */
  adminSetPassword(c: Ctx, userId: string, next: string): Promise<void>;
  googleStart(c: Ctx, o: { intent: 'continue' | 'link'; allowSignUp: boolean; next: string }): Promise<AuthCookies & { url: string }>;
  /** GET /api/auth/callback/google. Always a redirect. */
  callback(c: Ctx): Promise<Response>;
  unlinkGoogle(c: Ctx): Promise<void>;                                        // 400 last_sign_in_method when it is the only one
  impersonate(c: Ctx, userId: string): Promise<AuthCookies>;
  stopImpersonating(c: Ctx): Promise<AuthCookies>;
}
/** Lazy `import('./betterAuth')`, one instance per isolate. Throws 503 auth_unavailable without BETTER_AUTH_SECRET off localhost. */
export function getEngine(c: Pick<Ctx, 'env' | 'url'>): Promise<AuthEngine>;
export function googleConfigured(env: Env): boolean;       // both Google secrets set
```

Implementation rules: call `auth.api.<endpoint>({ body, headers: c.request.headers, returnHeaders: true })`; map
`APIError` codes to our `HttpError`s; `callback` uses `auth.api.callbackOAuth` (fall back to `auth.handler` only if
WP-A finds the api call cannot return the redirect). Disabling, deleting, role changes and "sign out everywhere" are
plain SQL on our tables and need no engine call.

### 3.2 Auth routes

Registered in `worker/index.ts`. Nothing else under `/api/auth/` is routed (404), so better-auth's own sign-up,
sign-in and admin endpoints are unreachable over HTTP.

| Route | Change | Behaviour |
|---|---|---|
| `GET /api/auth/me` | changed | Organiser session: `engine.refresh` and forward its `Set-Cookie`. Payload additions below. |
| `POST /api/auth/login` | changed inside | Same body, same `login_attempts` limits, same errors. Then `engine.signInEmail`; clears `tf_session`. A disabled account gets the same 401 as a wrong password. |
| `POST /api/auth/signup` | changed inside | Same order of checks (mode → fields → rate → Turnstile → invite token). Then `engine.signUpEmail`. Same 201 payload and errors. |
| `POST /api/auth/logout` | changed | Ends whichever session the browser has; clears both cookie families. |
| `POST /api/auth/password` | changed inside | Organiser: `engine.changePassword`, then `must_change_password = 0`. 400 `no_password` for a Google-only account. |
| `POST /api/auth/password/set` | **new** | `{ new_password }`. Only when the account has no credential account. `engine.setOwnPassword`. |
| `POST /api/auth/invite` | one line | Unchanged flow; also deletes the browser's `auth_sessions` row and clears the better-auth cookies. |
| `POST /api/auth/google/start` | **new** | `{ intent: 'continue' \| 'link', next?, invite_token? }` → `{ url }` plus the state cookie. 404 `google_off` when the flag is off. `continue`: rate rule `oauth_start` (20 per IP per hour); `allowSignUp` is true when sign-up mode is `open`, or `invite` with a usable `invite_token`. `link`: needs an organiser session. `next` must be a same-site path (`fromPath` rules), default `/dashboard`. |
| `GET /api/auth/callback/google` | **new** | `engine.callback`. Success → 302 to `next` (new users: `/new`) with the session cookie; clears `tf_session`. Failure → 302 `/login?error=<code>` (`/account?error=<code>` for `link`). |
| `POST /api/auth/google/unlink` | **new** | Organiser. `engine.unlinkGoogle`. |

Callback error codes the SPA must handle: `account_not_linked`, `signup_disabled`, `banned`, `state_mismatch`
(any state or PKCE failure), `access_denied` (user cancelled); anything else → generic. WP-B maps better-auth's own
error strings onto these five.

`SessionPayload` and `AppConfig` additions (`src/types/tenancy.ts`):

```ts
user: { ...; has_password: boolean; google_linked: boolean; email_verified: boolean; is_platform_admin: boolean } | null;
impersonation: { by_email: string; expires_at: string } | null;
// AppConfig
google: boolean;                       // googleConfigured(env) && setting google_signin === 'on'
```

Settings and config: `appConfig(c)` becomes async and reads `platform_settings` inside the batch `sessionPayload`
already runs (one query when signed out). Effective sign-up mode is the **stricter** of the `SIGNUP_MODE` var and the
`signup_mode` setting, so the var remains a kill switch.

### 3.3 Platform API (`worker/routes/platform.ts`)

Every route: `requirePlatformAdmin(c)` (401 signed out, 404 otherwise, so the surface is invisible), except
`impersonation/stop`. Every write puts its `platform_audit` row in the same D1 batch as the change. Types in
`src/types/platform.ts`.

| Route | Does | Guards |
|---|---|---|
| `GET /api/platform/overview` | Totals: users, organisers, captains, tournaments, live auctions vs cap, `SUM(media_bytes)` vs the 8 GB cap, sign-ups today, effective sign-up mode, Google on/off, last 10 audit rows. | |
| `GET /api/platform/users?q=&kind=&status=&cursor=` | 50 per page, newest first. Row: id, name, email, kind (organiser/captain), platform role, status (active/disabled), sign-in methods (password, Google), created, last sign-in, owned and co-admin counts. `q` matches email or name (`LIKE`, 2–80 chars). | |
| `GET /api/platform/users/:id` | The row plus memberships (tournament, role), captain tournament and team, open sessions (kind, created, last seen, IP), last 20 audit rows about them. | |
| `POST /api/platform/users/:id/disable` | `{ reason? }`. `disabled = 1`, reason stored, deletes their rows in `auth_sessions` and `sessions`. | not self; not another platform admin |
| `POST /api/platform/users/:id/enable` | Clears the three disable columns. | |
| `POST /api/platform/users/:id/sign-out` | Deletes their rows in both session tables. | |
| `POST /api/platform/users/:id/reset-password` | `generateTempPassword()` → `engine.adminSetPassword` → `must_change_password = 1`, sessions ended. Returns `{ temp_password }` once; never logged or audited. | organisers only (400 `captain_account`) |
| `POST /api/platform/users/:id/platform-admin` | `{ grant: boolean }`. Writes `platform_role` and `is_platform_admin`. | organiser only; cannot revoke self; at least one admin must remain |
| `DELETE /api/platform/users/:id` | `{ confirm_email }`. Deletes the `auth_users` row (cascades). | not self; not a platform admin; 409 `owns_tournaments` with the list until they are transferred or deleted |
| `GET /api/platform/tournaments?q=&status=&cursor=` | Row: id, slug, name, owner (name, email), status, public, disabled, teams, players, auction status, `media_bytes`, `media_count`, created, **`storage`** (below). | |
| `POST /api/platform/tournaments/:id/disable` / `enable` | `{ reason? }`. Sets or clears `disabled_at`, `disabled_reason`. | refused while its auction is `active` unless `{ force: true }` |
| `POST /api/platform/tournaments/:id/visibility` | `{ is_public }` (hide from the public without disabling). | |
| `POST /api/platform/tournaments/:id/transfer` | `{ user_id }`. Any organiser account; added as a member if needed; old owner becomes co-admin. One batch, demote first. | target is an organiser, not disabled |
| `DELETE /api/platform/tournaments/:id` | `{ confirm_name }`. Calls the same function as the owner's delete (`tenants.ts`). | 409 `auction_live` |
| `GET /api/platform/settings` / `PATCH` | Keys: `signup_mode` (`open`/`invite`/`closed`), `google_signin` (`on`/`off`), `tournaments_per_account` (1–20), `max_live_auctions` (1–8), `signups_global_day` (0–1000). Unknown keys 400. | |
| `GET /api/platform/audit?action=&target=&cursor=` | 100 per page, newest first. | |
| `GET /api/platform/abuse` | Last 7 days: sign-ups grouped by IP (from `rate_events`), accounts created per day, accounts with zero tournaments older than 30 days, tournaments with zero teams older than 30 days. | |
| `POST /api/platform/abuse/disable-ip` | `{ ip }`. Disables every account that signed up from that IP in the last 7 days. | skips platform admins; returns the list |
| `POST /api/platform/users/:id/impersonate` | `engine.impersonate`. Audit `impersonation.start`. | organiser target; not a platform admin; not disabled |
| `POST /api/platform/impersonation/stop` | Requires a session with `impersonatedBy`. `engine.stopImpersonating`. Audit `impersonation.stop`. | |

Storage hook for the later BYO-storage plan. The field ships now with one variant so the console and types do not
change shape later:

```ts
// src/types/platform.ts
export type StorageBackendInfo =
  | { backend: 'platform-r2'; health: 'ok'; bytes: number; objects: number };
  // BYO plan adds: { backend: 's3' | 'r2-external'; health: 'ok' | 'degraded' | 'unreachable'; checked_at: string; ... }
// Server side: one function, worker/platform/storage.ts  storageInfo(tournamentRow): StorageBackendInfo
```

Audit actions (fixed list, `worker/platform/audit.ts`): `user.signup`, `user.google_linked`, `user.google_unlinked`,
`user.disable`, `user.enable`, `user.sign_out`, `user.password_reset`, `user.platform_admin.grant` / `.revoke`,
`user.delete`, `tournament.disable` / `.enable` / `.visibility` / `.transfer` / `.delete`, `setting.update`,
`abuse.disable_ip`, `impersonation.start` / `.stop`. Cron keeps 365 days.

### 3.4 Effects on existing code

| Where | Change | Owner |
|---|---|---|
| `worker/context.ts` | `requirePlatformAdmin`. A disabled tournament: `canView` / `visibleTournament` → 404 for everyone except a platform admin; `requireTournamentRole` and `scopedActor` → 403 `tournament_disabled` for non-platform-admins. | WP-A |
| `worker/limits.ts` | `oauth_start` rule; limits that have a setting read it (`effectiveLimits(c)`), constants stay as defaults. | WP-A |
| `worker/index.ts` | New routes; impersonation guard; cron also deletes expired `auth_sessions`, expired `auth_verifications`, audit rows older than 365 days. | WP-A |
| `worker/schema.ts` | New columns of `auth_users` and `tournaments` so `decodeRow`/`encodeWrite` know them. | WP-A |
| `worker/routes/tenants.ts` | Export `deleteTournament(c, id)` and `transferOwner(c, id, userId, { addIfMissing })` for the platform routes. Behaviour of the owner routes unchanged. | WP-C |
| `worker/routes/captains.ts`, `imports.ts`, `worker/auction/*` | **No change.** New `auth_users` columns have defaults; captains and the room never see better-auth. | — |
| `scripts/cf-create-user.ts` | Printed SQL also sets `name` and inserts/updates the `credential` row in `auth_accounts`; `--reset` updates both hash locations; first admin gets `platform_role = 'admin'`. | WP-B |
| `scripts/cf-platform.ts` | Uses `platform_role`; `disable` also deletes `auth_sessions`; new `audit` command. Still prints SQL only (break-glass when the console is unreachable). | WP-C |

New configuration:

| Name | Kind | Value |
|---|---|---|
| `BETTER_AUTH_URL` | var | `https://tourney.samadmj4.workers.dev`. Dev and tests override with `--var`. |
| `BETTER_AUTH_SECRET` | secret | 32 random bytes, base64. Listed in `secrets.required` in `wrangler.jsonc` (wrangler 4.170 has the key; WP-A confirms what it does on deploy and keeps the runtime 503 either way). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secrets | From section 5. Both optional; without them Google sign-in is off. |
| `GOOGLE_OAUTH_MOCK` | var, tests only | Base URL of the fake Google (section 8.2). Honoured only when the request host is localhost. Not in `wrangler.jsonc`. |

Dependency: `better-auth@1.7.29` in `dependencies`, exact. It brings kysely, zod, jose, @noble/*, better-call, nanostores
(15 packages). Nothing is added to the SPA bundle.

---

## 4. SPA

No better-auth client. `AuthContext` stays the only session store. Look: `tf-shell`, `tf-panel`, `tf-display`,
`tf-label`, `tf-btn`, `Panel`, `PageHeader`, `Tag`, `Table`, `Modal`, `Toast`, `Loader`. One primary action per screen,
no charts, no decoration. Works at 360 px. Check in the default theme and in Deadline Day.

### 4.1 Sign in, sign up, account

| Screen | Change |
|---|---|
| `GoogleButton.tsx` (new, `src/features/authentication/`) | "Continue with Google" (`tf-btn`, Google "G" as inline SVG, no external script). Calls `workerAuth.googleStart(...)` then `window.location.assign(url)`. Renders nothing unless `config.google`. `google-button`. |
| `LoginPage.tsx` | Button above the form, then a thin "or" rule. Reads `?error=` and shows one line (table below), then removes the parameter. Passes `state.from` as `next`. |
| `SignupPage.tsx` | Same button (no Turnstile for Google; passes the pending join token as `invite_token`). Hidden when sign-up is closed. |
| `JoinPage.tsx` | Signed out: the Google button beside "Create account" / "Sign in", returning to `/join`. |
| `AccountPage.tsx` | New section **Sign-in methods**: Password (Change, or "Set a password" when `!has_password`), Google ("Connect Google" → `intent: 'link'`, or "Connected" + "Disconnect"; Disconnect disabled with a hint when it is the only method). `account-google-connect`, `account-google-disconnect`, `account-set-password`. Platform admins see a "Platform console" link. |
| `ImpersonationBanner.tsx` (new, `src/components/layout/`) | Fixed top bar on every route when `impersonation` is set: "Viewing as <name> (read-only) · Stop". Stop → `platformApi.stopImpersonating()` → `/platform/users`. `impersonation-banner`. |
| `AuthContext.tsx`, `src/lib/cloudflare/auth.ts` | `googleStart`, `googleUnlink`, `setPassword`; expose `impersonation`, `isPlatformAdmin`, `user.has_password`, `user.google_linked`. Demo and Supabase backends: `config.google = false`, the new calls throw `NotSupported`. |

Error copy:

| `?error=` | Message |
|---|---|
| `account_not_linked` | "You already have an account with this email. Sign in with your password, then connect Google under Account." |
| `signup_disabled` | "No account uses that Google address yet." + link "Create one" (when sign-up is open) |
| `banned` | "This account has been disabled." |
| `access_denied` | "Google sign-in was cancelled." |
| other | "Google sign-in did not finish. Try again." |

### 4.2 `/platform` console

Routes (in `src/App.tsx`, behind `RequirePlatformAdmin`; everyone else gets `NotFoundPage`): `/platform`,
`/platform/users`, `/platform/users/:id`, `/platform/tournaments`, `/platform/settings`, `/platform/audit`.
`platform` is already a reserved slug. Layout `PlatformLayout.tsx` = `RailLayout` with five items (Overview, Users,
Tournaments, Settings, Audit log), area "Platform". Data: `src/lib/cloudflare/platform.ts` (`platformApi`), plain
`useEffect` loads like the existing admin pages.

| Screen | File (`src/features/platform/`) | Content |
|---|---|---|
| Overview | `PlatformOverviewPage.tsx` | Six plain figures in one row (users, tournaments, live auctions "1 of 4", storage "0.4 of 8 GB", sign-ups today, sign-up mode). One switch: "Pause sign-ups" (sets `signup_mode = closed`). "Recent activity": last 10 audit rows. `platform-overview`. |
| Users | `PlatformUsersPage.tsx` | Search box, two filters (kind, status). Table: name, email, kind, methods, tournaments, created, last sign-in, status `Tag`. Row → detail. "Load more". `platform-users`, `platform-user-row`. |
| User | `PlatformUserPage.tsx` | Header (name, email, tags). Panels: Tournaments (links to each admin area), Sessions, Activity. One action menu: Sign out everywhere · Reset password · Disable / Enable · Make / remove platform admin · View as · Delete. Destructive ones use a typed confirm `Modal`. Reset shows the temp password once with Copy. `platform-user`, `user-action-*`. |
| Tournaments | `PlatformTournamentsPage.tsx` | Search, status filter. Table: name + slug, owner, status, teams / players, storage (size and backend label from `storage`, health dot), created. Row menu: Open admin · Hide / Show · Disable / Enable · Transfer owner (pick a user by email search) · Delete (typed name). `platform-tournaments`, `platform-tournament-row`. |
| Settings | `PlatformSettingsPage.tsx` | Sign-up mode (three radio rows with one-line explanations), Google sign-in switch (disabled with "Add Google keys first" when the secrets are missing), three numeric limits. Save. Below: "Suspicious sign-ups" list from `/abuse` (IP, count, "Disable these accounts"). `platform-settings`. |
| Audit log | `PlatformAuditPage.tsx` | Table: time, who, action (plain words), target (linked), details. Filter by action. "Load more". `platform-audit`. |

A disabled tournament shows its members a plain page: "This tournament has been disabled by the platform. Contact
support." Public visitors get the existing not-found screen.

---

## 5. Google Cloud runbook (for the owner)

You sign in to Google yourself; an agent can drive the browser beside you. Time: about 15 minutes. Cost: $0.
Console labels below come from Google's help pages (the console needs a login, so they were not checked live);
small wording differences are possible.

**Before you start, decide which Google account owns the project** (use one you will keep).

| # | Where | Do |
|---|---|---|
| 1 | `https://console.cloud.google.com/projectcreate` | Project name `Tourney`. Leave Location as is. **Create**. Make sure the project picker (top bar) shows `Tourney` for every later step. |
| 2 | `https://console.cloud.google.com/auth/overview` → **Get started** | App name `Tourney`. User support email: your address. Audience: **External** (not Internal, not Personal: Personal can never be changed). Contact email: your address. Agree to the policy, **Create**. |
| 3 | **Branding** (`/auth/branding`) | App home page `https://tourney.samadmj4.workers.dev/`. Privacy policy `https://tourney.samadmj4.workers.dev/privacy`. Terms `https://tourney.samadmj4.workers.dev/terms`. Authorized domain: `samadmj4.workers.dev`. Do **not** upload a logo (a logo forces brand verification). Save. If the console refuses the authorized domain, leave the three links empty for now and tell us. |
| 4 | **Data Access** (`/auth/scopes`) → **Add or remove scopes** | Tick only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. **Update**, **Save**. Nothing sensitive. |
| 5 | **Clients** (`/auth/clients`) → **Create client** | Application type **Web application**. Name `Tourney web`. Then the two lists below. **Create**. |
| 6 | The dialog that appears | Copy the **Client ID** and the **Client secret**, or **Download JSON**. The full secret is shown **only now**. (Lost it: open the client → **Add secret**.) |
| 7 | **Audience** (`/auth/audience`) | Leave on **Testing** and add your own address under **Test users** for the first try. After the live check in section 9 works: **Publish app** → status "In production". |

Step 5 values (exact; no trailing slash on origins; no wildcards):

| Field | Values |
|---|---|
| Authorized JavaScript origins | `https://tourney.samadmj4.workers.dev` · `http://localhost:5173` · `http://localhost:8787` |
| Authorized redirect URIs | `https://tourney.samadmj4.workers.dev/api/auth/callback/google` · `http://localhost:5173/api/auth/callback/google` · `http://localhost:8787/api/auth/callback/google` |

5173 is `vite`, 8787 is `wrangler dev`. A dev session on other ports cannot use real Google (the redirect must match
exactly); automated tests use a fake Google and need nothing registered. Changes can take from 5 minutes to a few
hours to apply.

**Hand back exactly two values:** the Client ID (`....apps.googleusercontent.com`) and the Client secret
(`GOCSPX-...`). Nothing else. The Client ID is not secret; the secret is.

### 5.1 What the choices mean

| Question | Answer |
|---|---|
| Testing mode | Only addresses on the Test users list can sign in (others get "Error 403: access_denied"). The list holds 100 users over the project's lifetime. The 7-day refresh-token expiry of Testing mode does **not** apply to apps that request only name, email and profile. |
| Publishing to production | No Google review is needed for these three scopes, and no user cap applies (the 100-user cap belongs to the "unverified app" screen for sensitive scopes). Anyone with a Google account can sign in. |
| What users see without brand verification | The consent screen shows the **domain** instead of the name "Tourney", and no logo. No scary "unverified app" warning (that warning is tied to sensitive scopes; inferred from Google's wording, so confirm with a second Google account). |
| Is a privacy policy or terms page required | Google says the home page, privacy and terms links are "required for all external production apps". Whether Publish is blocked without them for a basic-scope app is unconfirmed. WP-F ships `/privacy` and `/terms`, so fill them in. |
| Does `*.workers.dev` work | As redirect URI and origin: yes (`workers.dev` is on the Public Suffix List, so `samadmj4.workers.dev` counts as its own registrable domain). For **brand verification**: very likely no. Google wants "a verified domain that you own"; every report found for `pages.dev`, `vercel.app`, `web.app` and `github.io` was a rejection ("not registered to you") even after Search Console verification. Showing the name "Tourney" and a logo needs a custom domain. |
| Housekeeping | Google deletes OAuth clients unused for 6 months (email warning first). |

### 5.2 Setting the secrets (lead agent, Cloudflare API via the MCP tool)

Account `41a4ec479abec7959c5e7004ef851e5e`, Worker `tourney`. Token permission: Workers Scripts Edit.
One request per secret. Values are never written to a file, a commit, a log line or the chat transcript beyond the
owner's own paste; the SPA bundle never contains them.

```
PUT /accounts/{account_id}/workers/scripts/tourney/secrets
{ "name": "BETTER_AUTH_SECRET",   "text": "<openssl rand -base64 32>", "type": "secret_text" }
{ "name": "GOOGLE_CLIENT_ID",     "text": "<client id>",               "type": "secret_text" }
{ "name": "GOOGLE_CLIENT_SECRET", "text": "<client secret>",           "type": "secret_text" }
```

- Secrets survive later git-triggered deploys (wrangler does not delete secrets on deploy). Setting one creates a new
  Worker version; no code upload is needed.
- Alternative with no value passing through an agent: the owner pastes each one in the Cloudflare dashboard →
  Workers & Pages → `tourney` → Settings → Variables and Secrets → Add → type Secret.
- `BETTER_AUTH_SECRET` must exist **before** the phase 2 deploy. Also save it in a password manager.

Turnstile (if `TURNSTILE_SECRET` is still unset from phase 1; token permission Account → Turnstile → Edit):

```
POST /accounts/{account_id}/challenges/widgets
{ "name": "Tourney", "domains": ["tourney.samadmj4.workers.dev"], "mode": "managed" }
→ result.sitekey  → wrangler.jsonc TURNSTILE_SITE_KEY (commit)
→ result.secret   → PUT .../secrets { "name": "TURNSTILE_SECRET", ... }
```

Free: 20 widgets, 10 hostnames each, unlimited checks. Acceptance of a `workers.dev` hostname is not stated in the
docs; if the API rejects it, create the widget in the dashboard and report the error. Local dev and tests use
Cloudflare's test pair (`1x00000000000000000000AA` / `1x0000000000000000000000000000000AA`), not the real widget.

---

## 6. "Anything else?" checklist

Each item has a default the build uses if there is no answer.

| # | You decide or provide | Default | Why it matters |
|---|---|---|---|
| 1 | Google Client ID and secret (section 5) | Google sign-in stays off; everything else ships. | Needs your Google login. |
| 2 | Which Google account owns the Cloud project | The one you sign in with. | Clients unused for 6 months are deleted; recovery goes to this account. |
| 3 | Publish the Google app, or stay in Testing | Publish after the first live sign-in works. | Testing admits only listed users. |
| 4 | A custom domain (about $10/yr for `.com` at Cloudflare Registrar; cheapest listed about $4–5/yr for TLDs such as `.win`; over the $1 cap, so your call) | None. | Unlocks: the name and logo on Google's screen, email (item 5), a nicer URL. Changing domain later means adding the new redirect URI and `BETTER_AUTH_URL`; accounts carry over. |
| 5 | Email | None. No verification; "Forgot password?" says "Ask the platform admin"; you reset passwords in the console. | No free provider sends to arbitrary recipients without a domain you own (Cloudflare Email Service and Resend both need one). With a domain: phase 1's WP9 design, wired to better-auth's `sendResetPassword` / `sendVerificationEmail`. |
| 6 | Privacy policy and terms text | A short plain template naming you as operator and a contact address, listing what is stored (name, email, Google account id, session IP and browser) and that nothing is sold or shared. | Google's branding page asks for the links. You should read it once; it is published under your name. |
| 7 | Contact address shown on those pages and on Google's screen | Your Google account address. | It becomes public. |
| 8 | Your own sign-in | Keep `admin@tourney.app` + password and connect your Google account under Account. | `admin@tourney.app` is not a mailbox you own. Optional follow-up: change the admin email to your real address. |
| 9 | Sign-up mode on day one | `open` (unchanged). Switchable in the console in one click. | |
| 10 | Impersonation ("View as") | Built, read-only, 30 minutes, audited. | Say so if you would rather not have it at all. |
| 11 | Who else is a platform admin | Only you. | Each admin can disable any account and delete any tournament. |
| 12 | Audit log retention | 365 days. | |
| 13 | Deleting a user who owns tournaments | Refused until they are transferred or deleted. | Avoids silent data loss. |
| 14 | Store Google profile pictures | Yes, the URL only (`auth_users.image`), shown in the console. Not shown publicly. | |
| 15 | Where `BETTER_AUTH_SECRET` is kept | Your password manager. | Losing it signs every organiser out (no data loss). |
| 16 | Go-ahead to merge to the deploy branch | Needed, as in phase 1. | Workers Builds deploys on push. |

Not in this phase: passkeys, 2FA, magic links, other providers (each is a better-auth plugin later), BYO storage
(own plan; hook in 3.3), organisations above tournaments.

---

## 7. Work packages

Rules: MULTI_TENANT.md section 7 (own worktree from the WP-A commit, edit only owned files, no `npm install` in
worktrees after WP-A, own ports checked with `lsof`, never 8000/8081/4321/5432, stop only your own PIDs, one commit,
no push). `npm run typecheck && npm test` before finishing; Worker packages also `npm run test:api`.

Graph: `WP-A → {WP-B, WP-C, WP-D, WP-E, WP-F} → {WP-G, WP-H}`.

### WP-A Contracts, engine and CPU gate (opus, first, alone)

| Owns | What |
|---|---|
| `package.json`, `package-lock.json` | `better-auth@1.7.29` exact. Runs `npm install` once in the main checkout. |
| `migrations/0006_auth_platform.sql` | Section 2.3 verbatim. |
| `wrangler.jsonc`, `worker/env.d.ts`, `worker-configuration.d.ts` | Section 3.4 configuration. |
| `worker/schema.ts`, `src/types/tenancy.ts`, `src/types/platform.ts`, `src/types/database.types.ts` | New columns; payload additions; every platform request and response type. |
| `worker/auth/engine.ts`, `worker/auth/betterAuth.ts` | Section 3.1 and 2.2, **fully implemented** including the hooks of 2.4 and the test-only Google mock switch (8.2). |
| `worker/auth/session.ts`, `worker/context.ts`, `worker/limits.ts` | Section 2.5 and 3.4, fully implemented. |
| `worker/platform/audit.ts`, `settings.ts`, `storage.ts` | `auditStatement(c, entry): D1PreparedStatement`, `getSettings(c)`, `effectiveSignupMode(c)`, `storageInfo(row)`: fully implemented. |
| `worker/index.ts` | All routes of 3.2 and 3.3 registered; impersonation guard; cron additions. |
| `worker/routes/google.ts`, `worker/routes/platform.ts` | Created with exported handlers that throw 501 (`// WP-B:` / `// WP-C:`). Handler names fixed here. |
| `src/App.tsx`, `ProtectedRoute.tsx` (`RequirePlatformAdmin`), placeholders for every new file in section 4 | Routes wired; placeholders render `<Loader />`. |
| `worker/__tests__/http/harness.ts`, `globalSetup.ts`, `fixtures.ts`, `fakeGoogle.ts` | Fixture `P` (platform admin) and the fake Google server; helpers `platformAdmin()`, `googleSignIn(claims, opts)`. |
| `worker/__tests__/session.test.ts`, `http/bridge.api.ts` | Unit: cookie parse and signature check, disabled-until logic. API: the contract test of 1.3. |

Gate **G0** (must pass before the other packages start; record the numbers in the commit message):

1. Local: 0006 applies after 0001–0005 on an empty D1, on `seed/demo.sql` + admin, and on the e2e production-like seed.
2. Local: existing `npm run test:api` suites pass unchanged with the engine wired into `login` and `signup`
   (WP-A does that minimal wiring; WP-B owns the files afterwards).
3. **Real Workers Free measurement.** Upload the built Worker as a scratch script `tourney-auth-spike` with a scratch
   D1 (Cloudflare API; delete both afterwards). For each of: cold and warm password sign-in, sign-up, Google callback
   against a stub token endpoint, `GET /api/auth/me` with refresh, and a plain authorised request (must show no
   better-auth cost): 20 runs, read `cpuTime` from Workers Logs.
   - Pass: zero error 1102 in 20 cold runs of each; warm median ≤ 8 ms for sign-in and callback; plain request median
     within 1 ms of today's.
   - If cold runs fail: try module-scope construction, then `storeStateStrategy: 'cookie'`. Still failing → stop and
     report; the lead switches to the fallback of 1.4 (only `betterAuth.ts` is replaced).
4. `npm run typecheck`, `npm test`, `npm run cf:build`, `npm run build:demo`, `wrangler deploy --dry-run` pass; the
   dry run prints the bundle size (expect about 0.25 MB gzip).

### WP-B Auth routes on the engine (opus)

| Owns | `worker/routes/auth.ts`, `account.ts`, `google.ts`, `worker/auth/betterAuth.ts` (fixes only), `scripts/cf-create-user.ts`, `worker/__tests__/http/accounts.api.ts`, new `google.api.ts`, `worker/__tests__/tenancy.test.ts` |
|---|---|
| Does | Section 3.2 in full; async `appConfig`; payload additions; cookie hand-over between the two session kinds; script changes. |
| Acceptance | Matrix rows 1–16 (8.3). Every existing assertion in `accounts.api.ts` still passes. `password_hash` mirror verified after sign-up and after a password change. |

### WP-C Platform API (opus)

| Owns | `worker/routes/platform.ts`, `worker/routes/tenants.ts`, `worker/platform/queries.ts` (new), `scripts/cf-platform.ts`, new `worker/__tests__/http/platform.api.ts`, `worker/__tests__/platformRules.test.ts` |
|---|---|
| Does | Section 3.3 in full. Pure guard functions (`canDisable`, `canDelete`, `canRevokeAdmin`) unit-tested. |
| Acceptance | Matrix rows 17–34. Every write leaves exactly one audit row; no audit row contains a password or token (`grep` test on the table dump). |

### WP-D Sign-in, sign-up and account screens (sonnet)

| Owns | `src/features/authentication/LoginPage.tsx`, `SignupPage.tsx`, `JoinPage.tsx`, `GoogleButton.tsx`, `AuthContext.tsx`, `src/features/dashboard/AccountPage.tsx`, `src/lib/cloudflare/auth.ts`, `src/components/layout/ImpersonationBanner.tsx`, `src/lib/supabase/dataService.ts` (config default only) |
|---|---|
| Does | Section 4.1. |
| Acceptance | Every listed `data-testid` exists. With `config.google = false` the screens look exactly as today. Each `?error=` value shows its message and is removed from the URL. 360 px and 1280 px screenshots, default theme and Deadline Day. `npm run build:demo` passes and the demo shows no Google button. |

### WP-E Platform console (opus)

| Owns | `src/features/platform/**`, `src/components/layout/PlatformLayout.tsx`, `src/lib/cloudflare/platform.ts`, `src/__tests__/platformUi.test.ts` |
|---|---|
| Does | Section 4.2, against the types of `src/types/platform.ts`. Develops with a local mock of `platformApi` until WP-C merges. |
| Acceptance | Every listed `data-testid` exists. Destructive actions need the typed confirmation. The temp password is shown once and is gone after closing the dialog. No horizontal scroll at 360 px. Screenshots of all six screens in both themes. |

### WP-F Legal pages and disabled-tournament screen (sonnet)

| Owns | `src/features/public/PrivacyPage.tsx`, `TermsPage.tsx`, `src/components/layout/Footer.tsx`, `src/features/tournament/TournamentContext.tsx` (disabled state only), `src/features/public/LandingPage.tsx` (footer links only) |
|---|---|
| Does | `/privacy` and `/terms` (routes pre-registered by WP-A) with the template of checklist item 6; footer links; the disabled-tournament message. |
| Acceptance | Both pages load signed out, are linked from the landing page footer, and state the operator, contact address and data stored. |

### WP-G Integration and QA (opus, after B–F merge)

| Owns | `e2e/specs/auth-platform.spec.ts`, `e2e/lib/*` additions, `worker/__tests__/http/authPlatformMatrix.api.ts`, fixes anywhere |
|---|---|
| Does | Merge; full gate (`npm run cf:check`, `npm run test:api`, `npm run e2e`); finish the matrix; section 8.4 scenario; rehearse section 9 on a local D1 built the way production was (the e2e runner already does 0001–0005 that way). Re-run the phase 1 concurrency test to prove captains and the room are untouched. |
| Acceptance | Section 8 green. `grep -rn "better-auth" src` returns nothing. `grep -rn "from 'better-auth" worker` hits only `worker/auth/betterAuth.ts`. |

### WP-H Docs (sonnet, with WP-G)

| Owns | `docs/cloudflare/DEPLOY.md`, `FREE_TIER.md`, `MIGRATION.md`, new `docs/cloudflare/GOOGLE_OAUTH.md` (section 5), new `docs/design/AUTH_PLATFORM.md` (this plan, with "as built" notes), `README.md` |
|---|---|
| Acceptance | The deploy runbook covers 0006, the three secrets, the Google flag, the console, break-glass SQL and rollback. |

---

## 8. Test plan

### 8.1 Unit (vitest, `npm test`)

| File | Covers |
|---|---|
| `worker/__tests__/session.test.ts` | Cookie parsing for both names; signature accept and reject; tampered token; `disabled_until` in the past and future. |
| `worker/__tests__/platformRules.test.ts` | Guard functions; settings validation; stricter-of-two sign-up mode; audit entry builder never includes `password`, `token`, `secret` keys. |
| `worker/__tests__/tenancy.test.ts` | `appConfig.google` truth table (secrets × setting); mock switch ignored off localhost. |
| `worker/__tests__/platform.test.ts` (existing) | PBKDF2 budget test stays. |
| `src/__tests__/platformUi.test.ts` | Row formatting, action availability per user kind, error-code → message map. |

### 8.2 Fake Google (tests only)

`worker/__tests__/http/fakeGoogle.ts`: a small Node HTTP server started by `globalSetup` on a free port.

- `POST /__identity` sets the claims of the next sign-in (`sub`, `email`, `email_verified`, `name`, `picture`).
- `GET /authorize` → 302 to the `redirect_uri` with `code` and the received `state` (or `error=access_denied` when told to).
- `POST /token` → `{ access_token, id_token, ... }`; the ID token is an unsigned JWT of the claims. This is enough:
  on the redirect flow better-auth only decodes the ID token (verified in the prototype). It also records the request
  so tests can assert `code_verifier`, `redirect_uri` and `client_secret` were sent.

Worker side, in `betterAuth.ts` only: when `GOOGLE_OAUTH_MOCK` is set **and** the request host is localhost, set the
provider's `authorizationEndpoint` to the fake and route the token request to it (a scoped wrapper around the one
outbound call to `https://oauth2.googleapis.com/token`). Off localhost the variable is ignored (unit-tested).
Playwright uses the same server, so the browser really follows the redirects.

### 8.3 Security matrix (API tests against `wrangler dev --local`)

Actors: **P** platform admin, **A** organiser (password), **A2** organiser, **CA** captain, **X** signed out,
**G** a fake-Google identity.

| # | Actor | Request | Expect |
|---|---|---|---|
| 1 | A (seeded PBKDF2 hash, as migrated) | `POST /api/auth/login` | 200, cookie `tf.session_token`, `SessionPayload` as before |
| 2 | A with an old `tf_session` cookie only | `GET /api/auth/me`, a tournament write | 200 (legacy session still valid) |
| 3 | X | `POST /api/auth/signup` | 201; rows in `auth_users`, `auth_accounts` (credential), `profiles`; `password_hash` mirrored |
| 4 | X | `POST /api/auth/sign-up/email`, `/sign-in/email`, `/api/auth/admin/list-users`, `/api/auth/get-session` | 404 |
| 5 | X | `POST /api/auth/google/start` with the flag off | 404 `google_off` |
| 6 | X | start → fake Google → callback, new identity, sign-up open | 302 `/new`; session; profile created; `email_verified = 1`; no Google tokens stored |
| 7 | X | same with sign-up `closed` | 302 `/login?error=signup_disabled`; no user row |
| 8 | G whose email equals A's (A unverified) | start → callback | 302 `/login?error=account_not_linked`; A has no google account; A's password still works |
| 9 | A | `google/start` `intent: link` → callback (different Google email) | linked; later Google sign-in lands in A's account |
| 10 | X | callback with a tampered `state`, a replayed `state`, or without the state cookie | 302 error; no session |
| 11 | X | start; assert the URL has `code_challenge_method=S256`, `state`, exact `redirect_uri`, scopes `openid email profile`; fake records a matching `code_verifier` | as stated |
| 12 | A (Google-only account) | `google/unlink` | 400 `last_sign_in_method`; after `password/set` → 200 |
| 13 | CA | `google/start` link; `POST /api/auth/login` with the placeholder email | 403 / 401; no `auth_sessions` row for a captain ever |
| 14 | A then captain invite in the same browser; and the reverse | second sign-in | one identity: the other cookie is cleared and its session row deleted |
| 15 | any | cross-origin `POST /api/auth/google/start` | 403 (`checkOrigin`) |
| 16 | X | 21 `google/start` calls from one IP in an hour (`RATE_LIMITS` on) | 21st is 429 |
| 17 | A, CA, X | every `/api/platform/*` route | 404 for A and CA, 401 for X |
| 18 | P | `GET /api/platform/users`, `/tournaments`, `/overview`, `/audit` | 200; captains and organisers both listed |
| 19 | P | disable A; then A's open session `GET /api/auth/me`; A password login; A Google login | signed out; 401; `error=banned` |
| 20 | P | disable CA; CA's invite link and open session | 401 / signed out |
| 21 | P | enable A; A logs in | 200 |
| 22 | P | reset A's password | temp password works once; `must_change_password`; old sessions gone; audit row has no password |
| 23 | P | disable self; delete self; revoke own platform admin; disable another platform admin | 400 each |
| 24 | P | delete A while A owns a tournament | 409 `owns_tournaments`; after transfer → 200 and A's rows are gone |
| 25 | P | disable tournament TA; then X reads, A writes, CA bids | 404, 403 `tournament_disabled`, 403; P still reads |
| 26 | P | transfer TA to A2 (not a member) | A2 owner, A co-admin, exactly one owner |
| 27 | P | delete TA with a wrong then right `confirm_name` | 400, then 200; captains and R2 prefix removed (existing behaviour) |
| 28 | P | `PATCH /api/platform/settings` `signup_mode: closed`; X signs up (password and Google) | 403 `signup_closed`; `signup_disabled` |
| 29 | P | settings with an unknown key or an out-of-range limit | 400 |
| 30 | P | impersonate A; then `GET` as A; any write; `/api/platform/users` | 200; 403 `impersonation_read_only`; 404 |
| 31 | P | stop impersonating | P's own session is back; two audit rows (start, stop) |
| 32 | P | impersonate another platform admin; impersonate CA | 400 each |
| 33 | P | `abuse/disable-ip` for an IP used by two sign-ups and by P | the two are disabled, P is not |
| 34 | P | each write in 17–33 | exactly one `platform_audit` row with actor, action, target |

Also: after rows 17–34 run, the phase 1 matrix (MULTI_TENANT.md 8.2) still passes unchanged.

### 8.4 End-to-end (Playwright via the existing `e2e/run.ts`)

1. **Migration:** production-like seed → 0006 → the seeded admin signs in with the old password; a seeded captain's
   invite link opens the auction console; counts of teams, players and bids are unchanged.
2. **Google onboarding:** `/signup` → Continue with Google (fake) → `/new` → create a tournament → `/account` shows
   Google connected and "Set a password".
3. **Linking:** password user → `/account` → Connect Google → sign out → Continue with Google lands in the same account.
4. **Refusal:** Google identity with an existing unverified email → the `account_not_linked` message on `/login`.
5. **Console:** platform admin → `/platform/users` → search → disable the user from step 2 → that browser context is
   signed out on its next action → enable → reset password → sign in with the temp password → forced change.
6. **Tournaments:** disable a tournament → its public page is not found, its organiser sees the disabled message →
   enable → transfer → delete with the typed name.
7. **View as:** banner visible on every page, a save button fails with the read-only message, Stop returns to the console.
8. **Unchanged:** phase 1 e2e specs and the live-auction flow with a captain, in the default theme and Deadline Day.

Manual, once, after the owner provides the keys: real Google sign-in on production with the owner's account, then
with a second Google account after publishing.

---

## 9. Rollout and rollback

Same mechanics as phase 1 (Cloudflare API through the MCP tool; account `41a4ec479abec7959c5e7004ef851e5e`, database
`aff6a331-9515-423e-803f-fc2e2d332c77`). **Migrate first, deploy second**: 0006 is compatible with the Worker that
is live.

| # | Step | How |
|---|---|---|
| 1 | Gate | Merged branch: `npm run cf:check`, `npm run test:api`, `npm run e2e` green. G0 numbers recorded. |
| 2 | Quiet window | No auction `active` (`SELECT COUNT(*) FROM auctions WHERE status = 'active'`). |
| 3 | Bookmark | `GET .../d1/database/{id}/time_travel/bookmark`. Save the bookmark and UTC time. (Free plan keeps 7 days.) |
| 4 | Baseline | Counts of `auth_users`, `profiles` by role, `sessions`, `tournament_members`, `teams`, `players`, `bids`; `SELECT name FROM d1_migrations`. |
| 5 | Apply 0006 | `POST .../query` with the file (import flow if the body is rejected). Once only: `ADD COLUMN` is not repeatable. Then `INSERT INTO d1_migrations (name) VALUES ('0006_auth_platform.sql')`. |
| 6 | Verify | Checks below. Any failure → restore (9.2) before going on. |
| 7 | Secrets | `BETTER_AUTH_SECRET` now (section 5.2). Google secrets whenever the owner has them; they are not needed to deploy. |
| 8 | Deploy | Owner's go-ahead → merge to `feat/experience-upgrade` → Workers Builds. Google sign-in is **off** (setting `google_signin` defaults to `off`). |
| 9 | Smoke | Live checks below. |
| 10 | Turn Google on | After the Google secrets are set: sign in as the platform admin → `/platform/settings` → Google sign-in on. Test with the owner's account (Testing mode), then Publish app, then test with a second account. |

D1 checks after step 5 (expected for production in brackets):

```sql
-- every password account has exactly one credential row with the same hash  [0]
SELECT COUNT(*) FROM auth_users u WHERE u.password_hash LIKE 'pbkdf2_sha256$%'
  AND (SELECT COUNT(*) FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential' AND a.password = u.password_hash) <> 1;
-- no captain got a credential row  [0]
SELECT COUNT(*) FROM auth_accounts a JOIN profiles p ON p.id = a.user_id WHERE p.role = 'captain';
-- platform admin carried over  [admin@tourney.app | admin | 1]
SELECT email, platform_role, is_platform_admin FROM auth_users WHERE platform_role = 'admin' OR is_platform_admin = 1;
-- names filled  [0]
SELECT COUNT(*) FROM auth_users u JOIN profiles p ON p.id = u.id WHERE u.name <> p.display_name;
-- nothing verified, nothing disabled by accident  [0, same as baseline]
SELECT SUM(email_verified), SUM(disabled) FROM auth_users;
-- row counts equal to step 4
```

Live checks after step 8:

| Check | Expect |
|---|---|
| Browser already signed in as admin before the deploy | Still signed in. |
| Sign out, sign in as `admin@tourney.app` with the existing password | Dashboard; cookie `__Secure-tf.session_token`; `/platform` opens. |
| An existing captain invite link and an already open captain session | Auction console; can bid. |
| New email sign-up | Works as before (Turnstile). |
| `/api/auth/sign-in/email`, `/api/auth/admin/list-users` | 404. |
| Login page | No Google button yet. |
| Workers Logs | No 1102; sign-in CPU within the G0 numbers; a tournament read shows no CPU change. |

### 9.1 Feature flags

| Flag | Where | Off means |
|---|---|---|
| Google sign-in | Console setting `google_signin` (and the two secrets) | No button; `google/start` 404. Linked Google accounts stay linked; those users need a password (console reset) while it is off. |
| Sign-up | Console `signup_mode`, and var `SIGNUP_MODE` as the kill switch | As phase 1. |

### 9.2 Rollback

| Problem | Action | Consequence |
|---|---|---|
| Google sign-in misbehaves | Switch `google_signin` off in the console (or delete the `GOOGLE_CLIENT_SECRET` secret). | Seconds; no deploy. |
| Bad deploy, data fine | Roll the Worker back (dashboard → `tourney` → Deployments → Rollback) or revert the merge. | The old Worker ignores the new tables. Password users keep working because hashes are mirrored to `auth_users.password_hash`. Organisers signed in under the new code sign in again. Google-only accounts cannot sign in until the redeploy. |
| Redeploy after such a rollback | Re-run backfill statement 2 of 0006 (it is repeatable) so accounts created by the old Worker get a `credential` row. | |
| Migration or backfill wrong (found in step 6) | `POST .../time_travel/restore?bookmark=<step 3>`; delete the `d1_migrations` row if inserted. | Loses every write after the bookmark: do steps 3–6 in one sitting. |
| Console unreachable, urgent abuse | `scripts/cf-platform.ts` prints the SQL (disable user, close sign-up via the var). | |

Do not restore D1 once new organisers have signed up, unless losing their data is accepted.

---

## 10. Sources

Read on 2026-12-02. better-auth facts marked "Source" in section 1.1 were read in the installed package
(`better-auth@1.7.29`, `@better-auth/core`, `@better-auth/kysely-adapter`, `@better-auth/utils@0.5.1`).

| Topic | Link |
|---|---|
| better-auth version and dates | https://registry.npmjs.org/better-auth |
| Cloudflare guide, D1 binding, module-scope instance | https://github.com/better-auth/better-auth/blob/v1.7.29/docs/content/docs/guides/cloudflare.mdx |
| Custom password hash, where passwords are stored | https://github.com/better-auth/better-auth/blob/v1.7.29/docs/content/docs/authentication/email-password.mdx |
| Database, hooks without transactions | https://github.com/better-auth/better-auth/blob/v1.7.29/docs/content/docs/concepts/database.mdx |
| Account linking gate | https://github.com/better-auth/better-auth/blob/v1.7.29/packages/better-auth/src/oauth2/link-account.ts |
| Google provider | https://github.com/better-auth/better-auth/blob/v1.7.29/packages/core/src/social-providers/google.ts |
| Admin plugin routes and schema | https://github.com/better-auth/better-auth/blob/v1.7.29/packages/better-auth/src/plugins/admin/routes.ts |
| Security reference (origins, CSRF) | https://github.com/better-auth/better-auth/blob/v1.7.29/docs/content/docs/reference/security.mdx |
| 1.7 upgrade notes; security release 2026-11-03 | https://github.com/better-auth/better-auth/blob/v1.7.29/docs/content/docs/guides/1-7-upgrade-guide.mdx · https://github.com/better-auth/better-auth/blob/v1.7.29/docs/content/blogs/security-release-2026-11-03.mdx |
| CPU reports on Workers | https://github.com/better-auth/better-auth/issues/8860 · https://github.com/better-auth/better-auth/issues/969 · https://github.com/better-auth/better-auth/issues/10188 |
| Workers limits (CPU, size, startup, subrequests) | https://developers.cloudflare.com/workers/platform/limits/ |
| Worker secrets API; secrets and deploys | https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/secrets/methods/update/ · https://developers.cloudflare.com/workers/configuration/secrets/ |
| Turnstile widget API, plan, test keys | https://developers.cloudflare.com/api/resources/turnstile/subresources/widgets/methods/create/ · https://developers.cloudflare.com/turnstile/plans/ · https://developers.cloudflare.com/turnstile/troubleshooting/testing/ |
| D1 Time Travel | https://developers.cloudflare.com/d1/reference/time-travel/ |
| Google Auth Platform: get started, clients and secrets, audience, branding, scopes | https://support.google.com/cloud/answer/15544987 · https://support.google.com/cloud/answer/15549257 · https://support.google.com/cloud/answer/15549945 · https://support.google.com/cloud/answer/15549049 · https://support.google.com/cloud/answer/15549135 |
| Redirect URI rules; refresh-token expiry exemption | https://developers.google.com/identity/protocols/oauth2/web-server · https://developers.google.com/identity/protocols/oauth2#expiration |
| Brand verification | https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification |
| Shared-suffix hosts rejected for branding (community reports) | https://discuss.google.dev/t/oauth-brand-verification-for-a-controlled-pages-dev-subdomain/406441 · https://discuss.google.dev/t/oauth-branding-verification-stuck-home-page-url-not-registered-despite-search-console-verification-vercel-app/396107 |
| Public Suffix List (`workers.dev`) | https://publicsuffix.org/list/public_suffix_list.dat |
| Email without a domain | https://developers.cloudflare.com/email-service/get-started/send-emails/ · https://resend.com/docs/knowledge-base/403-error-resend-dev-domain |
| Domain prices (third-party tracker of Cloudflare Registrar) | https://cfdomainpricing.com/ |

Not verified, and where it is handled:

| Unknown | Handled by |
|---|---|
| better-auth CPU on a real Workers Free isolate, cold and warm | Gate G0 (WP-A). |
| Whether `auth.api.callbackOAuth` returns the redirect response as needed | WP-A; fallback `auth.handler` for that one route. |
| What `secrets.required` does at deploy time in wrangler 4.170 | WP-A; the runtime 503 exists regardless. |
| Google: whether the Branding page accepts `samadmj4.workers.dev`, whether Publish needs the links, the exact consent wording without verification, live button labels | Runbook step 3 and the second-account check in rollout step 10. |
| Turnstile accepting a `workers.dev` hostname through the API | Section 5.2 fallback (dashboard). |
| Whether the REST secret `PUT` deploys immediately | Rollout step 9 checks the live behaviour after setting it. |
