# Multi-tenant Tourney: build plan

Goal: anyone can sign up, create a tournament, and run it (teams, players, captains, live
auction, fixtures) without touching anyone else's. Stays on the Cloudflare free plan.

Branch `feat/multi-tenant`. Build order: **WP0 (contracts) → WP1–WP6 in parallel → WP7 QA + WP8 docs**.
WP9 (email) is specified but not built until there is a sending domain.

Contents: [1 Current state](#1-current-state) · [2 Target model](#2-target-model) · [3 API](#3-api) ·
[4 SPA](#4-spa) · [5 Demo and offline](#5-demo-and-offline) · [6 Free tier and abuse](#6-free-tier-and-abuse-budget) ·
[7 Work packages](#7-work-packages) · [8 Test plan](#8-test-plan) · [9 Rollout](#9-rollout) · [10 Open questions](#10-open-questions)

## Decisions (defaults chosen; change only via section 10)

| Topic | Decision |
|---|---|
| Tenant | The tournament. No organisation layer. Access = a row in `tournament_members` (`owner` or `admin`). |
| Account kinds | `profiles.role` keeps its two values and stops granting access. `admin` now means "organiser account" (password, dashboard, can create tournaments). `captain` means "invite-link account bound to one tournament". |
| Captains | Bound to one tournament by the new `profiles.tournament_id`. Invite link format `/invite#token` is unchanged. |
| URLs | `/t/:slug/...` for everything inside a tournament; `/dashboard`, `/new`, `/signup`, `/login`, `/join`, `/account` outside. Old URLs redirect. |
| `/` | Platform landing page (create / sign in) with a card for the default tournament. In the public demo build `/` redirects to the demo tournament. |
| Default tournament | Worker var `DEFAULT_TOURNAMENT_SLUG` (`tourney-cup-2026` in production). Used by old links and by `GET /api/tournament` without a slug. |
| Sign-up | Open, email + password, Turnstile required outside localhost, D1 rate limits. No email verification at first (section 6). |
| Rate limiting | D1 counters (new `rate_events` table). The Workers Rate Limiting binding is not used: its docs give no price or plan, its windows are only 10 s or 60 s, and counts are per Cloudflare location. |
| Limits | 3 owned tournaments per account, 32 teams and 400 players per tournament, 5 co-admins, 100 MB media per tournament, 4 live auctions platform-wide. Constants in `worker/limits.ts`. |
| Platform admin | One flag, `auth_users.is_platform_admin`. It acts as owner of any tournament (to remove abuse). No UI; a script prints SQL. |
| Themes, narrator, SFX, haptics | Stay per-browser preferences. Not per tournament. |
| Deleting a tournament | Hard delete by the owner (type the name). D1 cascades; R2 objects under its prefix are removed; its captain accounts are removed. |

---

## 1. Current state

Single-tenant assumptions found. Paths are relative to the repo root.

### Worker

| Where | Assumption |
|---|---|
| `worker/context.ts:21-25` | `requireAdmin` checks only the global `profiles.role`. Any admin can manage any tournament. |
| `worker/context.ts:27-34` | `isAdmin` / `visibleTournament`: any admin can read any private tournament. |
| `worker/auth/session.ts:12-17`, `:91-95` | `Actor` carries one global role; the session query loads no memberships. |
| `worker/db/queries.ts:33` | `findTournament` with no id or slug returns the first tournament in the table. |
| `worker/routes/tournaments.ts:43-51` | `GET /api/tournament` without `?slug` serves that first tournament; private ones open to any admin (`:47`). |
| `worker/routes/tournaments.ts:60`, `:79` | `PATCH /api/tournaments/:id` and `/settings`: global admin, no membership check. |
| `worker/routes/tournaments.ts:116-118`, `:194-196` | `POST /api/teams`, `POST /api/players`: `tournament_id` comes from the body and is not authorised. |
| `worker/routes/tournaments.ts:121`, `:146` | `captain_user_id` accepted without checking the captain belongs to the same tournament. |
| `worker/routes/tournaments.ts:159`, `:174`, `:227`, `:236` | Team and player update / delete: global admin. |
| `worker/routes/tournaments.ts:109-112`, `worker/db/queries.ts:185-188` | `GET /api/captains` lists every captain on the platform. |
| `worker/routes/captains.ts:61-77` | Captain list, invites and session counts are platform-wide. |
| `worker/routes/captains.ts:107`, `:157-167`, `:171`, `:190`, `:202-213` | Create, regenerate, revoke, regenerate-all: global admin; `captainOr404` does not check the tournament. |
| `worker/routes/imports.ts:70`, `:164` | CSV imports: global admin, body `tournament_id`. |
| `worker/routes/media.ts:49-52` | Upload: global admin, `?tournament_id` not authorised, no quota. |
| `worker/routes/matches.ts:30`, `:58`, `:123`, `:139`, `:155`, `:185` | All match writes: global admin. `createMatch` (`:32-46`) does not check that the teams belong to the tournament. |
| `worker/routes/auction.ts:33`, `:60` | Any signed-in user reaches the room of any tournament; the room trusts `actor.role`. |
| `worker/auction/rules.ts:83-86`, `:119`, `:133`, `:148`, `:166`; `worker/auction/room.ts:330` | Auction rules use the global role (`admin` may sell, nominate, proxy-bid anywhere). |
| `worker/routes/auth.ts:17-24` | Session payload: profile plus first captain team; no tournaments. |
| `worker/routes/auth.ts:96` | Invite landing is hardcoded `/admin` or `/captain/auction`. |
| `worker/index.ts:38-81` | Route table has no sign-up, no create / list / delete tournament, no members. |
| `migrations/0001_schema.sql:100` | `profiles.role` is the only authorisation data. |
| `migrations/0004_fresh_start.sql:15-27` | Seeds exactly one tournament. |
| `scripts/cf-create-user.ts:41-64` | Creates a global admin with no tournament link. |

Already tenant-safe (keep): the room is named by tournament id (`worker/context.ts:43-45`); every room query filters by
`tournament_id`; `checkBid` rejects a team from another tournament; live snapshots are built only for public
tournaments (`worker/auction/snapshot.ts:30`); media keys are `<bucket>/<tournament_id>/...` (`worker/routes/media.ts:62`).

### SPA

| Where | Assumption |
|---|---|
| `src/App.tsx:63-112` | Flat routes (`/auction`, `/fixtures`, `/admin/*`, `/captain/*`); no slug; no sign-up, dashboard or wizard. |
| `src/features/authentication/ProtectedRoute.tsx:32` | Guard is the global role. |
| `src/features/authentication/AuthContext.tsx:46-61`, `:288-290` | Context exposes one role, `isAdmin`, `captainTeam`; no memberships, no `signUp`. |
| `src/features/authentication/LoginPage.tsx:23-24`, `:50-51` | After sign-in go to `/admin` or `/captain`. |
| `src/features/authentication/InvitePage.tsx:44` | Fallback redirect `/captain/auction`. |
| 30 call sites of `dataService.getTournament()` with no argument | Every page asks for "the" tournament. Files: `components/layout/useTournamentState.ts:24`, `components/layout/Footer.tsx:13`, `features/auction/live/useLiveAuction.ts:24`, `features/public/HomePage.tsx:206`, `PublicTeamsPage.tsx:23`, `PublicTeamDetailsPage.tsx:35`, `features/fixtures/PublicFixturesPage.tsx:29`, `AdminFixturesPage.tsx:31,88`, `features/matches/MatchDetailsPage.tsx:63`, `AdminMatchScorerPage.tsx:47,69`, `features/standings/StandingsPage.tsx:61`, `features/admin/AdminOverview.tsx:32`, `TournamentSettingsPage.tsx:87`, `TeamsManagementPage.tsx:63,114`, `PlayersManagementPage.tsx:66,128,144`, `CaptainsInvitePage.tsx:93`, `CaptainProvisioningPage.tsx:53,84`, `import/CsvImportDialog.tsx:84,119`, `features/captain/CaptainOverview.tsx:25`, `CaptainSquadPage.tsx:19`, `CaptainWalletPage.tsx:18`, `CaptainFixturesPage.tsx:20`, `lib/demo/auctionSimulator.ts:18`. |
| `src/lib/cloudflare/liveCache.ts:42-46`, `src/lib/cloudflare/dataService.ts:52-55` | `anyLiveSnapshot()` with no slug returns whichever tournament's snapshot is cached. With two tournaments visited in one tab it can answer with the wrong one. |
| `src/lib/cloudflare/dataService.ts:78-80`, `src/lib/cloudflare/captains.ts:30` | `getCaptains()` and `captainsApi.list()` take no tournament. |
| `src/lib/supabase/dataService.ts:62-74`, `:243` | The demo store holds exactly one tournament; `getTournament(slug)` ignores the slug offline. |
| `src/components/layout/Navbar.tsx:10-14`, `:36`, `:46`, `:85` | Absolute public links and `/admin` / `/captain` portal links. |
| `src/components/layout/AdminLayout.tsx:7-15`, `CaptainLayout.tsx:7-11`, `RailLayout.tsx:96-100`, `:145` | Absolute rail paths; "Public site" is `/`. |
| Hardcoded links | `features/public/HomePage.tsx:80,159,269,287,307,316`, `PublicTeamsPage.tsx:56`, `PublicTeamDetailsPage.tsx:59,74`, `features/matches/MatchDetailsPage.tsx:93,110`, `features/fixtures/AdminFixturesPage.tsx:177`, `features/admin/AdminOverview.tsx:99-113,144,150,176,242`, `features/captain/CaptainOverview.tsx:92-106,134`, `features/auction/LiveAuctionScreen.tsx:92`, `components/ui/Scoreboard.tsx:224`, `components/ui/StandingsTable.tsx:82`, `components/layout/Footer.tsx:24`. |

Checked and fine as they are:

| Thing | Finding |
|---|---|
| Realtime topics | `src/lib/cloudflare/realtime.ts:148-159`: one socket per tournament id, map keyed by id. Topics `auction` / `matches` are per room. No change. |
| `liveCache` entries | Keyed by tournament id (`liveCache.ts:29-40`). Only `anyLiveSnapshot` needs the fix above. |
| Narrator | `src/lib/announcer/engine.ts:287`: BroadcastChannel `tinker_announcer` elects one narrating tab per browser. With two tournaments open in two tabs only the visible tab speaks. Intended; no change. |
| SFX / haptic de-dupe | `src/lib/sfx/once.ts` is per tab and keyed by bid / player UUIDs (`useAuctionSfx.ts:10-23`). No collision across tournaments. |
| Preferences | `tinker_announcer`, `tinker_sfx`, `tinker_haptics`, `tf_rail_collapsed`: per browser. Keep. The stage theme is no longer per browser: it is per tournament, set by its admins (`tournament_settings.extra_settings.theme`, see `src/lib/tournament/theme.ts`); the old `tinker_theme` key is ignored. |
| Demo autopilot | `tinker_autopilot_*` keys (`auctionSimulator.ts:307-367`) are demo-only; pin the simulator to the seeded tournament (section 5). |

---

## 2. Target model

### 2.1 Tables and columns

New columns:

| Table | Column | Purpose |
|---|---|---|
| `auth_users` | `email_verified_at TEXT` | Null until verified. Not enforced until email exists (WP9). |
| `auth_users` | `is_platform_admin INTEGER NOT NULL DEFAULT 0` | Abuse handling. |
| `profiles` | `tournament_id TEXT REFERENCES tournaments(id) ON DELETE SET NULL` | The tournament a captain account belongs to. Null for organisers. |
| `tournaments` | `media_bytes`, `media_count` (`INTEGER NOT NULL DEFAULT 0`) | Upload quota counters. |

New tables: `tournament_members` (who manages what), `member_invites` (co-admin links), `rate_events` (rate-limit counters),
`email_tokens` (verify / reset; unused until WP9).

### 2.2 Migration `migrations/0005_multi_tenant.sql`

Additive only. D1 runs the file as one batch; no `BEGIN`/`COMMIT`.

```sql
-- ====================================================================
-- Multi-tenant: per-tournament membership, co-admin invites, rate limits.
-- Additive only. Existing admins keep their access (backfill at the end).
-- ====================================================================

ALTER TABLE auth_users ADD COLUMN email_verified_at TEXT;
ALTER TABLE auth_users ADD COLUMN is_platform_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_platform_admin IN (0, 1));
ALTER TABLE profiles ADD COLUMN tournament_id TEXT REFERENCES tournaments(id) ON DELETE SET NULL;
ALTER TABLE tournaments ADD COLUMN media_bytes INTEGER NOT NULL DEFAULT 0 CHECK (media_bytes >= 0);
ALTER TABLE tournaments ADD COLUMN media_count INTEGER NOT NULL DEFAULT 0 CHECK (media_count >= 0);

CREATE INDEX IF NOT EXISTS idx_profiles_tournament ON profiles(tournament_id);

-- Who manages a tournament. Exactly one owner; any number of admins (capped in the Worker).
CREATE TABLE IF NOT EXISTS tournament_members (
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin')),
    invited_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (tournament_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tournament_members_user ON tournament_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_tournament_owner ON tournament_members(tournament_id) WHERE role = 'owner';

-- Co-admin invite links: https://<host>/join#<token>. Single use, 7 days. Only the SHA-256 is stored.
CREATE TABLE IF NOT EXISTS member_invites (
    id TEXT PRIMARY KEY NOT NULL,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
    token_hash TEXT NOT NULL UNIQUE,
    label TEXT,
    created_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    accepted_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    accepted_at TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS idx_member_invites_tournament ON member_invites(tournament_id, created_at);

-- Generic sliding-window counters (sign-up, tournament create, invite create).
CREATE TABLE IF NOT EXISTS rate_events (
    id INTEGER PRIMARY KEY,
    bucket TEXT NOT NULL,
    key TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX IF NOT EXISTS idx_rate_events ON rate_events(bucket, key, at);

-- Email verification and password reset tokens (used only when email is configured).
CREATE TABLE IF NOT EXISTS email_tokens (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL,
    used_at TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);

-- ---------------------------------------------------------------- backfill
-- 1. The earliest admin account becomes owner of every tournament that has no owner.
INSERT INTO tournament_members (tournament_id, user_id, role)
SELECT t.id,
       (SELECT p.id FROM profiles p JOIN auth_users u ON u.id = p.id
         WHERE p.role = 'admin' ORDER BY u.created_at, p.id LIMIT 1),
       'owner'
  FROM tournaments t
 WHERE EXISTS (SELECT 1 FROM profiles WHERE role = 'admin')
   AND NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.tournament_id = t.id AND m.role = 'owner');

-- 2. Every other existing admin keeps access as co-admin of every existing tournament.
INSERT OR IGNORE INTO tournament_members (tournament_id, user_id, role)
SELECT t.id, p.id, 'admin' FROM tournaments t CROSS JOIN profiles p WHERE p.role = 'admin';

-- 3. Captains belong to their team's tournament (captains without a team: the oldest tournament).
UPDATE profiles
   SET tournament_id = COALESCE(
         (SELECT tm.tournament_id FROM teams tm WHERE tm.captain_user_id = profiles.id ORDER BY tm.created_at LIMIT 1),
         (SELECT id FROM tournaments ORDER BY created_at LIMIT 1))
 WHERE role = 'captain' AND tournament_id IS NULL;

-- 4. The earliest admin is the platform admin.
UPDATE auth_users SET is_platform_admin = 1
 WHERE id = (SELECT p.id FROM profiles p JOIN auth_users u ON u.id = p.id
              WHERE p.role = 'admin' ORDER BY u.created_at, p.id LIMIT 1);

-- 5. Accounts that existed before sign-up count as verified.
UPDATE auth_users SET email_verified_at = created_at
 WHERE email_verified_at IS NULL AND email NOT LIKE '%@invite.invalid';
```

Notes:

- On an empty database (0004 just ran, no users) steps 1–4 do nothing. `scripts/cf-create-user.ts` then makes the first
  admin the owner of every ownerless tournament (WP2), so `docs/cloudflare/DEPLOY.md` step 5 still works.
- `seed/demo.sql` is applied with `--wipe` after the migrations, which deletes tournaments and therefore members. The seed
  generator (`scripts/migrate-supabase-to-cloudflare.ts`) and `worker/schema.ts` learn the new columns in WP0; local owner
  rows come from `npm run cf:user`.
- Checked: this SQL applies cleanly on SQLite 3.50 after 0001–0004, on an empty database and on one with two admins,
  two captains and a team; the backfill gave one owner, one co-admin, bound captains, and the owner index rejected a
  second owner. Not yet run on D1.
- The migration is safe under the currently deployed Worker: old code ignores the new tables and passes unknown columns
  through `decodeRow` (`worker/schema.ts:302-316`).

### 2.3 Permission model

Roles inside one tournament:

| Role | Source | Can |
|---|---|---|
| `owner` | `tournament_members.role = 'owner'` | Everything, plus: slug, visibility, members, transfer, delete. |
| `admin` (co-admin) | `tournament_members.role = 'admin'` | Run the tournament: settings, teams, players, captains, import, media, auction, fixtures, matches. |
| `captain` | since 0021: the account's player (`players.user_id`) is flagged `is_captain` on a squad of the tournament (before: `profiles.role = 'captain'` and `profiles.tournament_id`; see CAPTAIN_AS_PLAYER.md) | Read the tournament (also when private), bid for the team they captain, edit that team's name / colours / logo. |
| public | anyone | Read tournaments where `is_public = 1`. |

Platform admin (`auth_users.is_platform_admin = 1`) resolves to `owner` everywhere.

Memberships are loaded with the session in the same query, so role checks cost no extra D1 round trip.
`loadSession` (`worker/auth/session.ts`) adds to its SELECT:

```sql
u.is_platform_admin,
p.tournament_id AS captain_tournament_id,
(SELECT json_group_object(m.tournament_id, m.role) FROM tournament_members m WHERE m.user_id = u.id) AS memberships
```

Helper contract (`worker/auth/session.ts` and `worker/context.ts`, implemented in WP0):

```ts
// worker/auth/session.ts
export type TournamentRole = 'owner' | 'admin';
export interface Actor {
  userId: string;
  email: string;
  /** Account kind (profiles.role). NOT an authorisation decision outside scopedActor(). */
  role: UserRole;
  displayName: string;
  isPlatformAdmin: boolean;
  /** tournament id -> role, from tournament_members. Empty for captains. */
  memberships: Record<string, TournamentRole>;
  /** profiles.tournament_id; set for captain accounts only. */
  captainTournamentId: string | null;
}

// worker/context.ts
export type EffectiveRole = TournamentRole | 'captain' | null;

/** Signed-in user or 401. (unchanged) */
export function requireUser(c: Ctx): Actor;
/** Signed-in organiser account (profiles.role === 'admin') or 401 / 403. For create-tournament, accept-invite. */
export function requireOrganiser(c: Ctx): Actor;
/** Role of the current session in a tournament. Synchronous. Platform admin -> 'owner'. */
export function tournamentRole(c: Ctx, tournamentId: string): EffectiveRole;
/** 401 when signed out, 403 `forbidden` when the role is below `min`. 'admin' accepts owner and admin. */
export function requireTournamentRole(c: Ctx, tournamentId: string, min: 'admin' | 'owner'): Actor;
/** ownerTournament() + requireTournamentRole() for a row id. 404 when the row does not exist. */
export function requireRowRole(
  c: Ctx, table: 'teams' | 'players' | 'matches' | 'auctions', id: string, min: 'admin' | 'owner',
): Promise<{ actor: Actor; tournamentId: string }>;
/** Public tournament, or a private one the session has any role in. Otherwise 404. */
export function visibleTournament(c: Ctx, tournamentId: string): Promise<Tournament>;
/** Same rule for an already loaded row. */
export function canView(c: Ctx, t: Pick<Tournament, 'id' | 'is_public'>): boolean;
/**
 * Actor to hand to the AuctionRoom: `role` is rewritten to the role IN THIS tournament
 * ('admin' for owner / admin, 'captain' for its captains). 403 when the session has no role.
 * worker/auction/rules.ts and room.ts keep checking actor.role and need no change.
 */
export function scopedActor(c: Ctx, tournamentId: string): Actor;
```

`requireAdmin` and `isAdmin` are deleted in WP0. Every remaining call is then a type error, which is the checklist for WP1.

### 2.4 Route → role table

`view` = `visibleTournament`. `admin` = `requireTournamentRole(..., 'admin')`. `owner` = `requireTournamentRole(..., 'owner')`.
"Derived" = the tournament id is looked up from the row (`requireRowRole`).

| Route | Role | Tournament id from | Extra checks |
|---|---|---|---|
| `GET /api/auth/me` | none | — | — |
| `POST /api/auth/login` | none | — | existing limits |
| `POST /api/auth/signup` | none | — | rate limit, Turnstile, sign-up mode |
| `POST /api/auth/logout`, `/password` | user | — | — |
| `POST /api/auth/invite` | none | — | existing IP limit |
| `GET /api/tournament?slug=` | view | slug | adds `viewer` |
| `GET /api/tournaments` | user | session | lists own memberships |
| `GET /api/slug-check` | organiser | — | — |
| `POST /api/tournaments` | organiser | new | quota, rate limit |
| `PATCH /api/tournaments/:id` | admin | path | `slug`, `is_public` need owner |
| `PATCH /api/tournaments/:id/settings` | admin | path | caps on `max_teams` |
| `DELETE /api/tournaments/:id` | owner | path | `confirm_name`; refused while auction is `active` |
| `POST /api/tournaments/:id/transfer` | owner | path | target is an admin member |
| `GET /api/tournaments/:id/members` | admin | path | invites listed for owner only |
| `POST /api/tournaments/:id/member-invites` | owner | path | caps, rate limit |
| `DELETE /api/tournaments/:id/member-invites/:inviteId` | owner | path | invite belongs to `:id` |
| `DELETE /api/tournaments/:id/members/:userId` | owner, or self (admin leaving) | path | owner cannot be removed |
| `POST /api/member-invites/preview` | none | token | IP fail limit |
| `POST /api/member-invites/accept` | organiser | token | caps |
| `GET /api/tournaments/:id/standings`, `/teams`, `/players`, `/auction`, `/auction-players`, `/matches` | view | path | — |
| `GET /api/teams/:id` | view | derived | — |
| `GET /api/auctions/:id/bids` | view | derived | — |
| `GET /api/realtime/:id` | view | path | — |
| `POST /api/teams` | admin | body `tournament_id` | team cap; captain in same tournament |
| `PATCH /api/teams/:id` | admin, or captain of that team (limited fields, as today) | derived | captain in same tournament |
| `DELETE /api/teams/:id` | admin | derived | — |
| `GET /api/captains?tournament_id=` | admin | query | only that tournament's captains |
| `GET /api/admin/captains?tournament_id=` | admin | query | only that tournament's captains, invites, sessions |
| `POST /api/admin/captains` | admin | derived from `team_id` | sets `profiles.tournament_id` |
| `POST`, `DELETE /api/admin/captains/:id/invite` | admin | derived from the captain's `profiles.tournament_id` | 404 if the captain is in another tournament |
| `POST /api/admin/invites/regenerate` | admin | body `tournament_id` | — |
| `POST /api/players` | admin | body `tournament_id` | player cap |
| `PATCH`, `DELETE /api/players/:id` | admin | derived | — |
| `POST /api/media/:bucket?tournament_id=` | admin | query | per-tournament and global media caps |
| `POST /api/admin/import/teams`, `/players` | admin | body `tournament_id` | team / player caps; captains get `tournament_id` |
| `POST /api/tournaments/:id/auction/bid` | admin or captain (via `scopedActor`) | path | room rules (own team only) |
| `POST /api/tournaments/:id/auction/sell`, `/unsold`, `/nominate`, `/status` | admin (via `scopedActor`) | path | `status: active` checks the live-auction cap |
| `POST /api/matches` | admin | body `tournament_id` | teams and group belong to the tournament |
| `POST /api/tournaments/:id/fixtures/generate` | admin | path | — |
| `PATCH /api/matches/:id/status`, `/score`; `POST /api/matches/:id/events`, `/finalize` | admin | derived | event players belong to the tournament |
| `GET /media/*` | none | — | unchanged (unguessable keys; private tournaments' images stay reachable by URL) |

Route paths that already work are kept, so the SPA data layer changes little.

---

## 3. API

Shared types live in a new file `src/types/tenancy.ts`, imported by both the Worker and the SPA (the Worker already
imports from `src/types`).

```ts
// src/types/tenancy.ts
import type { Auction, Tournament, TournamentSettings, TournamentStatus, Profile, Team } from './database.types';

export type TournamentRole = 'owner' | 'admin';
export type ViewerRole = TournamentRole | 'captain' | null;

export interface TournamentViewer { role: ViewerRole; team_id: string | null }

export interface TournamentBundle { tournament: Tournament; settings: TournamentSettings; viewer: TournamentViewer }

export interface Membership {
  tournament_id: string; slug: string; name: string; role: TournamentRole;
  status: TournamentStatus; tournament_date: string | null; logo_url: string | null;
}

export interface TournamentSummary extends Membership {
  is_public: boolean; team_count: number; player_count: number;
  auction_status: Auction['status'] | null; created_at: string;
}

export interface AppLimits {
  tournaments_per_account: number; teams_per_tournament: number;
  players_per_tournament: number; co_admins_per_tournament: number;
}

export interface AppConfig {
  signup: 'open' | 'invite' | 'closed';
  turnstile_site_key: string | null;
  email: boolean;
  default_tournament_slug: string | null;
  limits: AppLimits;
}

export interface SessionPayload {
  user: { id: string; email: string | null; must_change_password: boolean; email_verified: boolean; is_platform_admin: boolean } | null;
  profile: Profile | null;
  captainTeam: Team | null;
  captainTournament: { id: string; slug: string; name: string } | null;
  memberships: Membership[];
  config: AppConfig;
}

export interface CreateTournamentInput {
  name: string; slug: string;
  tournament_date?: string | null; venue_name?: string | null; is_public?: boolean;
  /** Seconds on the bid clock (auctions.timer_seconds), 10-120. Default 30. */
  timer_seconds?: number;
  settings?: Partial<Pick<TournamentSettings,
    'max_teams' | 'token_budget_per_team' | 'min_squad_size' | 'max_squad_size' |
    'min_starting_bid' | 'bid_increment' | 'max_players_per_team_auction' | 'format'>>;
}

export interface SlugCheck { slug: string; available: boolean; reason?: 'invalid' | 'reserved' | 'taken'; suggestion?: string }

export interface Member { user_id: string; display_name: string; email: string | null; role: TournamentRole; created_at: string; is_you: boolean }
export interface MemberInvite { id: string; label: string | null; created_at: string; expires_at: string; state: 'active' | 'expired' | 'revoked' | 'accepted' }
export interface MemberInviteLink extends MemberInvite { url: string }
export interface MemberInvitePreview { tournament: { name: string; slug: string; logo_url: string | null }; role: 'admin'; inviter_name: string | null }
```

Slug rules (`src/lib/tournament/slug.ts`, shared): `^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$` (3–40 chars), no `--`.
Reserved: `admin api new dashboard login signup invite join media assets t demo account settings auction captain teams
fixtures standings matches platform www samples`. Reads keep accepting the old looser pattern.

### 3.1 New endpoints

Errors use the existing shape `{ error, code, details? }`.

| Endpoint | Request | Response | Errors |
|---|---|---|---|
| `POST /api/auth/signup` | `{ email, password, display_name, turnstile_token?, invite_token? }` | 201 `SessionPayload` + session cookie | 400 `bad_request` (email, password via `passwordProblem`, name 1–80), 400 `turnstile_failed`, 403 `signup_closed`, 409 `email_taken`, 429 `rate_limited`, 503 `signup_unavailable` (no Turnstile secret outside localhost) |
| `GET /api/tournaments` | — | `TournamentSummary[]` (owner first, then newest) | 401 |
| `GET /api/slug-check?slug=` | — | `SlugCheck` | 401 |
| `POST /api/tournaments` | `CreateTournamentInput` | 201 `TournamentBundle` (viewer `owner`) | 400, 409 `slug_taken`, 403 `quota_tournaments`, 429 |
| `DELETE /api/tournaments/:id` | `{ confirm_name }` | `{ success: true }` | 400 `name_mismatch`, 409 `auction_live` |
| `POST /api/tournaments/:id/transfer` | `{ user_id }` | `{ success: true }` | 400 `not_a_member` |
| `GET /api/tournaments/:id/members` | — | `{ members: Member[]; invites: MemberInvite[] }` | — |
| `POST /api/tournaments/:id/member-invites` | `{ label? }` | 201 `MemberInviteLink` (`url` = `<origin>/join#<token>`, shown once) | 403 `quota_members`, 429 |
| `DELETE /api/tournaments/:id/member-invites/:inviteId` | — | `{ success: true }` | 404 |
| `DELETE /api/tournaments/:id/members/:userId` | — | `{ success: true }` | 400 `owner_cannot_leave` |
| `POST /api/member-invites/preview` | `{ token }` | `MemberInvitePreview` | 401 `invite_invalid` / `invite_expired` / `invite_revoked` / `invite_used`, 429 |
| `POST /api/member-invites/accept` | `{ token }` | `{ tournament: { id, slug, name }, role: 'admin' }` | as preview, plus 403 `captain_account`, 403 `quota_members` |

Behaviour:

- **Sign-up** order: mode check → field validation → `enforceRate` → Turnstile → email exists → `hashPassword` (the only
  PBKDF2) → batch insert `auth_users` + `profiles` (role `admin`) → `createSession` → payload. In `invite` mode a valid,
  unused `invite_token` is required (it is not consumed; the client accepts it after sign-up).
- **Create tournament**: one D1 batch inserts `tournaments` (status `registration`), `tournament_settings` (defaults +
  `settings`), `auctions` (`pending`, `timer_seconds`) and `tournament_members` (`owner`).
- **Delete tournament**: one batch deletes the tournament's captain accounts
  (`DELETE FROM auth_users WHERE id IN (SELECT id FROM profiles WHERE role = 'captain' AND tournament_id = ?)`) and the
  tournament (everything else cascades). Then, in `waitUntil`, list and delete R2 keys under
  `<bucket>/<tournament_id>/` for the three buckets (≤ 600 objects: a handful of subrequests).
- **Transfer**: one batch, demote first (`owner` → `admin`), then promote, so the unique owner index holds.
- **Accept invite**: marks the invite accepted and inserts the membership in one batch, guarded by
  `WHERE accepted_at IS NULL AND revoked_at IS NULL`; zero rows changed → `invite_used`. Already a member → success, invite
  left unused.
- **Config**: `AppConfig` is returned inside every `SessionPayload` (also when signed out), so the SPA makes no extra
  request at boot. `signup` is reported `closed` when the mode is closed or when Turnstile is not configured outside localhost.

### 3.2 Changes to existing endpoints

| Endpoint | Change |
|---|---|
| `GET /api/auth/me`, `POST /api/auth/login` | Return `SessionPayload` (adds `captainTournament`, `memberships`, `config`, `user.email_verified`, `user.is_platform_admin`). |
| `POST /api/auth/invite` | `redirect` becomes `/t/<slug>/captain/auction` (the captain's tournament), or `/dashboard` for an organiser. Body adds the same payload fields. |
| `GET /api/tournament` | Returns `TournamentBundle`. Without `?slug`: the tournament named by `DEFAULT_TOURNAMENT_SLUG`; if unset and the table has exactly one tournament, that one; otherwise 404. Private → 404 unless the session has a role. |
| `PATCH /api/tournaments/:id` | Membership check. `slug` validated with the shared rules, 409 `slug_taken`. `slug` / `is_public` need owner. 404 when the id does not exist. |
| `PATCH /api/tournaments/:id/settings` | Membership check. `max_teams` ≤ 32. Accepts `timer_seconds` (10–120): removed from the settings payload and written to `auctions.timer_seconds`. |
| `GET /api/captains`, `GET /api/admin/captains` | Require `?tournament_id=`; return only captains with `profiles.tournament_id = ?`. |
| `POST /api/admin/captains`, CSV team import | New captain profiles get `tournament_id`. |
| `POST /api/teams`, `PATCH /api/teams/:id` | `captain_user_id`, when set, must be a captain profile of the same tournament (422 `bad_reference`). |
| `POST /api/matches` | `home_team_id`, `away_team_id`, `group_id`, `next_match_id` must belong to `tournament_id`. |
| `POST /api/matches/:id/events` | `player_id`, `assist_player_id` must belong to the match's tournament. |
| `POST /api/media/:bucket` | Adds `media_bytes` / `media_count` after a successful put; 403 `quota_media` at the cap. |
| `POST /api/tournaments/:id/auction/:op` | Uses `scopedActor`. `status: active` → 409 `platform_busy` when the live-auction cap is reached. |
| All other writes | Role per section 2.4. Request and response bodies unchanged. |

Cron (`worker/index.ts` `scheduled`) also deletes `rate_events` older than 2 days, `member_invites` expired or revoked more
than 30 days ago, used or expired `email_tokens`, and logs platform totals (users, tournaments, `SUM(media_bytes)`).

### 3.3 New Worker configuration (`wrangler.jsonc`)

| Name | Kind | Default | Meaning |
|---|---|---|---|
| `DEFAULT_TOURNAMENT_SLUG` | var | `"tourney-cup-2026"` | Target of old links. |
| `SIGNUP_MODE` | var | `"open"` | `open`, `invite`, `closed`. |
| `TURNSTILE_SITE_KEY` | var | `""` | Public widget key. |
| `TURNSTILE_SECRET` | secret | unset | Server key. Unset on localhost = Turnstile skipped. Unset elsewhere = sign-up returns 503. |
| `RATE_LIMITS` | var | `"on"` | `"off"` is honoured only on localhost (tests). |

No new bindings. `npm run cf:types` regenerates `worker-configuration.d.ts`.

---

## 4. SPA

### 4.1 Route map

| Old | New | Notes |
|---|---|---|
| `/` | `/` | `LandingPage`. Public demo build: redirect to `/t/<seed slug>`. |
| — | `/signup`, `/dashboard`, `/new`, `/account`, `/join` | New. `/dashboard`, `/new`, `/account` need an organiser session. |
| `/login` | `/login` | After sign-in: `state.from`, else captain → `/t/<slug>/captain`, else `/dashboard`. |
| `/invite` | `/invite` | Unchanged URL. Redirect target comes from the server. |
| `/auction` | `/t/:slug/auction` | Full-viewport stage, inside the provider, no chrome. |
| `/fixtures`, `/standings`, `/teams`, `/teams/:teamId`, `/matches/:matchId` | `/t/:slug/...` same sub-paths | `/t/:slug` is the tournament home (today's `HomePage`). |
| `/admin`, `/admin/*` | `/t/:slug/admin`, `/t/:slug/admin/*` | Adds `setup` and `members`. Guard: owner or admin. |
| `/captain`, `/captain/*` | `/t/:slug/captain`, `/t/:slug/captain/*` | Guard: captain of this tournament. |
| anything else | `NotFoundPage` | Link home. |

Old paths stay registered and render `<LegacyRedirect />`, which keeps the sub-path, query string and hash (`?theme=`,
`?kiosk`, `?as=`, `?team=` keep working) and picks the slug in this order:

1. captain session → `captainTournament.slug`;
2. exactly one membership → that slug;
3. `config.default_tournament_slug`;
4. otherwise `/dashboard` when signed in, else `/`.

Route tree (owned by WP0 in `src/App.tsx`):

```
<AuthProvider>
  /                     LandingPage
  /login /signup /join /invite
  <RequireOrganiser>    /dashboard  /new  /account
  /t/:slug              <TournamentProvider>
      auction           LiveAuctionScreen
      <PublicLayout>    index HomePage · fixtures · matches/:matchId · standings · teams · teams/:teamId
      admin             <RequireTournamentRole need="manager"><AdminLayout>
                          index · setup · settings · teams · players · auction · fixtures · matches · standings · captains · members
      captain           <RequireTournamentRole need="captain"><CaptainLayout>
                          index · squad · auction · wallet · fixtures
  legacy paths          LegacyRedirect
  *                     NotFoundPage
```

### 4.2 Tournament context

The 30 pages keep calling `dataService.getTournament()` with no argument. A module-level "active slug" makes that call
resolve to the tournament in the URL, so the page data code does not change.

```ts
// src/lib/tournament/active.ts
export function setActiveSlug(slug: string | null): void;
export function getActiveSlug(): string | null;

// src/lib/tournament/paths.ts
/** tPath('cup') === '/t/cup'; tPath('cup', '/admin/teams') === '/t/cup/admin/teams'; tPath('cup', '/') === '/t/cup'. */
export function tPath(slug: string, sub?: string): string;

// src/features/tournament/TournamentContext.tsx
export interface TournamentContextValue {
  slug: string;
  tournament: Tournament;
  settings: TournamentSettings;
  viewer: TournamentViewer;
  isManager: boolean;   // owner or admin
  isOwner: boolean;
  /** Path inside this tournament: path('/admin/teams'). */
  path: (sub?: string) => string;
  reload: () => Promise<void>;
}
export const TournamentProvider: React.FC;          // reads :slug, renders <Outlet />
export function useTournament(): TournamentContextValue;        // throws outside the provider
export function useOptionalTournament(): TournamentContextValue | null;
/** Works anywhere: inside the provider it is ctx.path; outside it uses the active slug, else returns `sub` unchanged. */
export function useTournamentPath(): (sub?: string) => string;
```

Provider rules:

- Calls `setActiveSlug(slug)` synchronously during render (before any child effect runs) and clears it on unmount.
- Loads `dataService.getTournament(slug)`; shows `Loader` while loading; on 404 shows "Tournament not found or private"
  with Sign in and Home buttons (`data-testid="tournament-not-found"`).
- Renders children under `key={slug}` so switching tournaments remounts every page and its subscriptions.
- `dataService.getTournament(slug?)` resolves `slug ?? getActiveSlug()`. `liveCache.anyLiveSnapshot(slug)` returns
  `null` when no slug is given.

Guards (`src/features/authentication/ProtectedRoute.tsx`):

| Component | Passes when | Otherwise |
|---|---|---|
| `RequireOrganiser` | signed in and `profile.role === 'admin'` (demo: demo admin) | `/login` with `state.from`; captains → their tournament |
| `RequireTournamentRole need="manager"` | `viewer.role` is `owner` or `admin` | signed out → `/login` with `state.from`; else tournament home |
| `RequireTournamentRole need="captain"` | `viewer.role === 'captain'` | same |

`AuthContext` additions (`isAdmin` stays as an alias of `isOrganiser` so untouched code compiles):

```ts
memberships: Membership[];
captainTournament: { id: string; slug: string; name: string } | null;
config: AppConfig;
isOrganiser: boolean;
signUp: (input: { email: string; password: string; display_name: string; turnstile_token?: string; invite_token?: string }) => Promise<{ error: Error | null }>;
/** Re-read /api/auth/me (after creating, deleting or joining a tournament). */
refresh: () => Promise<void>;
```

### 4.3 dataService additions

`DataService` is `typeof legacyDataService` (`src/lib/supabase/dataService.ts:1458`), so every method is added to the
legacy object (demo and Supabase branches) and to `createCloudflareDataService`.

| Method | Cloudflare | Demo (offline) | Supabase (legacy) |
|---|---|---|---|
| `getTournament(slug?)` → `TournamentBundle` | `GET /api/tournament?slug=` (slug or active slug) | selects the slice by slug; viewer from the demo role | existing query; viewer from `profiles.role` (`admin` → `owner`) |
| `listMyTournaments()` → `TournamentSummary[]` | `GET /api/tournaments` | all slices, role `owner` for the demo admin, `[]` otherwise | the single tournament for admins |
| `checkSlug(slug)` → `SlugCheck` | `GET /api/slug-check` | shared rules + slice slugs | throws `NotSupported` |
| `createTournament(input)` → `TournamentBundle` | `POST /api/tournaments` | new empty slice (cap 3) | throws `NotSupported` |
| `deleteTournament(id, confirmName)` | `DELETE /api/tournaments/:id` | removes the slice (seeded one cannot be deleted) | throws |
| `listMembers(tournamentId)` | `GET .../members` | `{ members: [demo admin as owner], invites: [] }` | throws |
| `createMemberInvite(tournamentId, label?)`, `revokeMemberInvite`, `removeMember`, `transferOwnership` | section 3.1 | throw `NotSupported('Co-admins need the live site')` | throw |
| `previewMemberInvite(token)`, `acceptMemberInvite(token)` | section 3.1 | throw | throw |
| `getCaptains(tournamentId)` | `GET /api/captains?tournament_id=` | unchanged result | unchanged query |
| `updateTournamentSettings(id, updates)` | accepts `timer_seconds` | writes `auction.timer_seconds` | ignores it |

`NotSupported` is an exported `Error` subclass in `src/lib/tournament/errors.ts`; screens show its message in a toast.
`captainsApi.list(tournamentId)` (`src/lib/cloudflare/captains.ts`) gains the argument.
`workerAuth` (`src/lib/cloudflare/auth.ts`) gains `signup(input)` and its types become `SessionPayload`.

### 4.4 Screens

Look: reuse `tf-shell`, `tf-panel`, `tf-display`, `tf-label`, `tf-btn`, `Panel`, `PageHeader`, `Stagger`/`Reveal`,
`Tag`, `Loader`, `Modal`, `Toast`. One primary action per screen. No stats or ratings on new screens. Works at 360 px.
Every new screen sets the `data-testid` listed here (used by WP7).

| Screen | File | Content and states |
|---|---|---|
| Landing | `src/features/public/LandingPage.tsx` | Display headline, one line of copy, "Create a tournament" (→ `/signup`, or `/dashboard` when signed in), "Sign in". If `config.default_tournament_slug`: one card linking to it. `landing-page`, `landing-create`. Sign-up CTA hidden when `config.signup === 'closed'`. |
| Sign up | `src/features/authentication/SignupPage.tsx` | Same two-column layout as `LoginPage`. Fields: name, email, password (min 8, show/hide). Turnstile widget when `config.turnstile_site_key`. Submit → `signUp` → `/new` (or back to `/join` when an invite is pending). Inline errors from the API. Demo: "No account needed in the demo" + button to `/dashboard`. `signup-form`, `signup-name`, `signup-email`, `signup-password`, `signup-submit`, `signup-error`. |
| Login | `LoginPage.tsx` | Copy "Organisers sign in here. Captains use their invite link." Link to `/signup`. Redirect rules from 4.1. Demo role buttons unchanged. |
| Dashboard | `src/features/dashboard/DashboardPage.tsx` | Header "My tournaments" + count "2 of 3". One card per tournament: name, date, status `Tag`, role `Tag`, team / player counts, "Open" (→ admin), "Public page", "Auction". "New tournament" card; disabled with the reason at the cap. Empty state: one CTA to `/new`. `dashboard-page`, `tournament-card` (with `data-slug`), `dashboard-new`. |
| Create wizard | `src/features/dashboard/NewTournamentPage.tsx` | Two steps on one page, then hand-off. **Step 1 Basics**: name, slug (auto from name until edited; debounced 300 ms `checkSlug`; shows `tourney…/t/<slug>` and available / taken + suggestion), date, venue (optional), public toggle. **Step 2 Auction rules**: teams (2–32), budget per team, squad min / max, minimum bid, bid increment, bid timer (10–120 s). Defaults = current column defaults. "Create tournament" → `createTournament` → `refresh()` → `/t/<slug>/admin/setup`. `wizard-name`, `wizard-slug`, `wizard-slug-status`, `wizard-next`, `wizard-create`. |
| Setup | `src/features/admin/SetupPage.tsx` | Checklist of three rows with done ticks: **Teams** (open `CsvImportDialog kind="teams"` or "Add by hand" → teams page), **Players** (`CsvImportDialog kind="players"`), **Captains** (→ captains page). Each row can be skipped. Footer: "Open auction room". Done state comes from counts. `setup-page`, `setup-teams`, `setup-players`, `setup-captains`. |
| Admin overview | `AdminOverview.tsx` | Shows a slim "Finish setup" banner linking to `setup` while there are no teams or no players. Links via `path()`. |
| Settings | `TournamentSettingsPage.tsx` | Existing form, plus: bid timer; **Link** section (slug edit with the same checker and a warning that printed links and QR codes change; owner only); **Visibility** toggle (owner only); **Danger zone** (owner only): delete with typed-name confirm `Modal`. After a slug change navigate to the new path. `settings-slug`, `settings-delete`, `settings-delete-confirm`. |
| Members | `src/features/admin/MembersPage.tsx` | Table: name, email, role, joined. Owner sees: "Invite co-admin" (creates a link, shown once with Copy, like the captain link panel), pending invites with Revoke, Remove per member, "Make owner". Admins see the table and "Leave tournament". `members-page`, `members-invite`, `members-link`, `member-row`. |
| Join | `src/features/authentication/JoinPage.tsx` | Reads `#token`, stores it in `sessionStorage` (`tf_join_token`), clears the fragment, calls `previewMemberInvite`. Shows "<inviter> invited you to help run <name>". Signed in as organiser → "Accept" → `acceptMemberInvite` → `refresh()` → `/t/<slug>/admin`. Signed out → "Create account" / "Sign in" (both return here). Captain session → message to sign out first. `join-page`, `join-accept`, `join-error`. |
| Account | `src/features/dashboard/AccountPage.tsx` | Name and email (read-only), change password (`workerAuth.changePassword`), sign out. `account-page`. |
| Switcher | `src/components/layout/TournamentSwitcher.tsx`, used in `RailLayout` head | Current tournament name + chevron. Menu: memberships (current one ticked), "All tournaments" (→ `/dashboard`), "New tournament". Rendered for managers only; captains see the plain label. Keyboard: Enter / arrows / Esc. `tournament-switcher`, `switcher-item`. |
| Navbar | `Navbar.tsx` | Links through `useTournamentPath()`. Portal button: manager of this tournament → "Admin"; captain of it → "Captain"; other organiser → "Dashboard". |
| Rail layouts | `AdminLayout.tsx`, `CaptainLayout.tsx`, `RailLayout.tsx` | Item paths become subs (`/admin/teams`) resolved with `path()`. Admin gains "Members". Identity role text: "Owner" / "Co-admin". "Public site" → tournament home. |
| Captain invite flow | `CaptainsInvitePage.tsx`, `InvitePage.tsx` | Admin page: `captainsApi.list(tournament.id)`; otherwise unchanged (same link format, QR, CSV export). Invite page: follow the server `redirect`; fallback `/`. |
| Public pages, live auction, captain pages | existing files | Links through `path()` (list in section 1). Data loading unchanged. `LiveAuctionScreen` "back" link → tournament home. All 8 experiences untouched. |

Turnstile widget: `src/components/ui/Turnstile.tsx` loads `https://challenges.cloudflare.com/turnstile/v0/api.js`
on demand (explicit render), calls `onToken(token)`, resets on error. Renders nothing without a site key.

---

## 5. Demo and offline mode

Applies to `VITE_BACKEND=demo` (dev demo and the public demo build `VITE_PUBLIC_DEMO`).

| Area | Behaviour |
|---|---|
| Store shape | `LocalTournamentStore` keeps `slices: Record<tournamentId, Slice>` (a slice = today's fields: tournament, settings, teams, wallets, players, teamMembers, auction, auctionPlayers, bids, matches, matchEvents, transactions) and an in-memory `activeId` per tab. The existing field names become accessors on the active slice, so the ~1,200 lines of demo logic keep working. |
| Selecting a slice | `getTournament(slug)` selects the slice by slug (unknown slug → 404-style error). Every other demo method works on the active slice. |
| Persistence | Same key `tinker_tournament_store`; `LOCAL_SEED_VERSION` 3 → 4; shape `{ seedVersion, slices }`. An old snapshot is replaced by the seed (existing behaviour). `activeId` is not persisted, so two tabs can show two tournaments. |
| Seed | One seeded tournament (`super-7s-champions-cup-2026`), unchanged content. |
| Dashboard offline | Lists the slices. Demo admin is owner of all. "New tournament" creates an empty slice (settings from the wizard, auction `pending`), cap 3. The seeded tournament cannot be deleted. Reset demo data restores the seed and removes created slices. |
| Config | `{ signup: 'closed', turnstile_site_key: null, email: false, default_tournament_slug: <seed slug>, limits }`. |
| Roles | Demo admin → viewer `owner`. Demo captain → viewer `captain` of the seeded tournament only. Spectator → `null`. `?as=` and `?team=` unchanged. |
| Sign-up, members, join | Explain "live site only" (section 4.3). |
| Autopilot / simulator / DemoDock | Always drive the seeded slice (`DEFAULT_TOURNAMENT_ID`), whichever tab runs them. The dock shows only on the seeded tournament's auction screen. |
| Public demo build | `/` → `/t/<seed slug>`. Old shared links (`/auction?autopilot=1`, `/captain/auction?team=...`) land on the same screens through `LegacyRedirect`. No Worker code, bindings or secrets are added to `wrangler.demo.jsonc`. |
| CSV import, photo upload | Unchanged, on the active slice. |

---

## 6. Free tier and abuse budget

### 6.1 What is free

| Need | Choice | Cost and limit |
|---|---|---|
| Bot check on sign-up | Cloudflare Turnstile | Free: unlimited challenges, 20 widgets per account, 10 hostnames per widget. Verification is one `fetch` to `siteverify` (no CPU). |
| Rate limiting | D1 counters (`rate_events`), same pattern as `login_attempts` | One batched COUNT and one INSERT per guarded request. Exact, global, any window. |
| Workers Rate Limiting binding | Not used | Docs list no price or plan; windows are 10 s or 60 s only; "limits are approximate and apply separately in each Cloudflare location". Not a fit for "3 sign-ups per IP per hour". |
| Email (verify, reset) | None at first | Resend free: 3,000 emails / month, 100 / day, one domain, and it needs a verified sending domain (a `workers.dev` host cannot be verified). Cloudflare's `send_email` binding needs a domain onboarded to Cloudflare email and, on restricted plans, only reaches verified destination addresses. Both need a domain the owner controls. |
| Password reset without email | `node scripts/cf-create-user.ts --email ... --reset` (existing), run by the platform owner | $0. |

Because there is no verification, sign-up returns `409 email_taken` for an existing address. That reveals whether an email
has an account; Turnstile and the IP limits bound the probing. Revisit with WP9.

### 6.2 Limits (`worker/limits.ts`)

| Constant | Value | Enforced in |
|---|---|---|
| `SIGNUPS_PER_IP_HOUR` / `_DAY` | 3 / 10 | `POST /api/auth/signup` |
| `SIGNUPS_GLOBAL_DAY` | 200 | same (circuit breaker; 429 "Sign-ups are paused, try tomorrow") |
| Sign-in failures | 8 per email, 30 per IP, per 15 min | existing (`worker/routes/auth.ts:12-14`) |
| `TOURNAMENT_CREATES_PER_USER_DAY` | 5 | `POST /api/tournaments` |
| `MAX_TOURNAMENTS_PER_ACCOUNT` (owned) | 3 | same |
| `MAX_MEMBERSHIPS_PER_ACCOUNT` | 20 | accept invite |
| `MAX_CO_ADMINS_PER_TOURNAMENT` | 5 | create and accept invite |
| `MAX_OPEN_MEMBER_INVITES` / `MEMBER_INVITES_PER_USER_DAY` | 5 / 20 | create invite |
| `MAX_TEAMS_PER_TOURNAMENT` | 32 | settings, create team, team import |
| `MAX_PLAYERS_PER_TOURNAMENT` | 400 | create player, player import |
| `MAX_MEDIA_BYTES_PER_TOURNAMENT` / `MAX_MEDIA_OBJECTS_PER_TOURNAMENT` | 100 MB / 600 | upload |
| `GLOBAL_MEDIA_CAP_BYTES` | 8 GB (R2 free is 10 GB) | upload (`SELECT SUM(media_bytes) FROM tournaments`) |
| `MAX_LIVE_AUCTIONS` | 4 | auction `status: active` (counts auctions `active` and updated in the last 6 h) |

Rate-limit helper contract:

```ts
// worker/limits.ts
export interface RateRule { bucket: string; key: string; max: number; windowSec: number }
/** Counts each rule in one batch; throws 429 `rate_limited` on the first exceeded rule; otherwise records one event per rule. */
export function enforceRate(c: Ctx, rules: RateRule[]): Promise<void>;
/** True when RATE_LIMITS === 'off' and the request host is localhost / 127.0.0.1. */
export function rateLimitsOff(c: Ctx): boolean;
```

### 6.3 Budget

Per-action cost:

| Action | Worker requests | CPU | D1 rows written |
|---|---|---|---|
| Sign up | 1 | ≈ 5 ms (one PBKDF2 at 20k + SHA-256) | ≈ 6 (user, profile, session, 3 rate events) |
| Create tournament | 1 | < 1 ms | 5 |
| Any authorised request | no extra | — | no extra query: memberships come with the session row |
| Delete tournament | 1 | < 1 ms | up to a few thousand (cascade), rate-limited with creates |

Shared daily meters (from `docs/cloudflare/FREE_TIER.md`): one full auction day with ~110 viewers uses about 13% of
Worker requests (100,000 / day), 6% of D1 reads (5 M / day), 4% of Durable Object requests. So the platform fits about
**5 full-size auctions on the same day**; `MAX_LIVE_AUCTIONS = 4` keeps a margin. Past 100,000 requests the whole
platform returns error 1027 until midnight UTC, for every tenant. Private tournaments get no pushed snapshot
(`worker/auction/snapshot.ts:30`) and cost more requests per viewer; the wizard defaults to public.

Abuse levers, cheapest first: `SIGNUP_MODE=invite` or `closed` (a var, one deploy); `auth_users.disabled = 1`
(existing column, ends sessions on next request); platform admin deletes the tournament in the normal UI.
`scripts/cf-platform.ts` prints the SQL for list / disable / enable.

---

## 7. Work packages

Rules for every package:

- Each parallel agent works in its own git worktree branched from the WP0 commit and edits **only the files it owns**.
  Need a change in someone else's file → report it, do not make it.
- `node_modules` is a symlink into the main checkout: do not run `npm install` in a worktree.
- Before finishing: `npm run typecheck && npm test` pass. Worker packages also run `npm run test:api`.
- Local servers: pick your own ports and check them first with `lsof -nP -iTCP:<port> -sTCP:LISTEN`. Never use 8000,
  8081, 4321, 5432. Stop only the PIDs you started. Use `wrangler dev --local --port <port> --persist-to <own dir>`.
- No push. One commit per package.

Dependency graph: `WP0 → {WP1, WP2, WP3, WP4, WP5, WP6} → {WP7, WP8}`. WP9 later.

### WP0 Contracts and scaffolding (opus, first, alone)

Makes the codebase compile with every contract in place, so the six packages need nothing from each other.

| Owns | What |
|---|---|
| `migrations/0005_multi_tenant.sql` | Section 2.2 verbatim. |
| `src/types/tenancy.ts`, `src/types/database.types.ts` | Section 3 types; `Profile.tournament_id`, `Tournament.media_bytes` / `media_count`. |
| `worker/schema.ts` | New columns and tables in `TABLES` / `TABLE_ORDER` (so `encodeWrite` accepts rows the SPA sends back). |
| `worker/auth/session.ts`, `worker/context.ts` | Section 2.3, fully implemented. `requireAdmin` / `isAdmin` removed; existing call sites get a temporary `requireTournamentRole`-based shim only where needed to compile, each marked `// WP1`. |
| `worker/limits.ts`, `src/lib/tournament/slug.ts` | Constants, `enforceRate`, slug rules: fully implemented. |
| `worker/index.ts` | All routes of section 3.1 registered, cron additions. Handlers imported from the new route files. |
| `worker/routes/account.ts`, `tenants.ts`, `members.ts` | Created with exported handler stubs that throw `HttpError(501)`; names fixed here (table below). WP2 fills them in. |
| `wrangler.jsonc`, `worker-configuration.d.ts`, `package.json` | Section 3.3 vars; `test:api` script; no new dependencies. |
| `worker/__tests__/http/harness.ts`, `vitest.api.config.ts` | API test harness (below). |
| `worker/__tests__/authz.test.ts`, `src/__tests__/tenancyContracts.test.ts` | Unit tests for the helpers, slug rules, `tPath`, active slug, `legacyTarget`. |
| `src/lib/tournament/active.ts`, `paths.ts`, `errors.ts`, `src/features/tournament/TournamentContext.tsx` | Section 4.2, fully implemented. |
| `src/App.tsx`, `src/features/authentication/LegacyRedirect.tsx`, `src/features/public/NotFoundPage.tsx` | Section 4.1 route tree and redirects, fully implemented. |
| Placeholder files for every new screen and component in section 4.4 (incl. `TournamentSwitcher.tsx`, `Turnstile.tsx`) | Each exports its component rendering `<Loader />` (or nothing); the owning package replaces it. |
| `src/lib/supabase/dataService.ts`, `src/lib/cloudflare/dataService.ts`, `src/lib/cloudflare/auth.ts`, `AuthContext.tsx`, `ProtectedRoute.tsx` | Signatures only: new methods and context fields added with minimal working demo behaviour (`getTournament` returns a viewer; `listMyTournaments` returns the seeded tournament; `config` as section 5) and Cloudflare calls wired to the endpoints. WP3 owns these files afterwards. |

Handler names: `account.signup`; `tenants.list`, `tenants.slugCheck`, `tenants.create`, `tenants.remove`, `tenants.transfer`;
`members.list`, `members.createInvite`, `members.revokeInvite`, `members.removeMember`, `members.previewInvite`, `members.acceptInvite`.
Session payload builder: `export function sessionPayload(c, userId, email, mustChangePassword): Promise<SessionPayload>` and
`export function appConfig(c): AppConfig` in `worker/routes/auth.ts` (WP2 owns the file after WP0).

API test harness contract:

```ts
// worker/__tests__/http/harness.ts   (tests are named *.api.ts so `npm test` skips them)
export const BASE: string;                                  // http://127.0.0.1:<port> from globalSetup
export class Client {
  get<T>(path: string): Promise<{ status: number; body: T }>;
  post<T>(path: string, body?: unknown): Promise<{ status: number; body: T }>;
  patch<T>(path: string, body: unknown): Promise<{ status: number; body: T }>;
  del<T>(path: string, body?: unknown): Promise<{ status: number; body: T }>;
  ws(path: string): WebSocket;                              // sends the session cookie
}
export function anon(): Client;
/** Seeded by globalSetup with SQL, so tests of existing routes need none of the new endpoints. */
export const fixtures: {
  A: Account; A2: Account; B: Account;                       // organisers: A owns TA, A2 co-admin of TA, B owns TB
  TA: { id: string; slug: string };                           // public
  TB: { id: string; slug: string };                           // private
  teamsA: string[]; teamsB: string[]; playersA: string[]; playersB: string[];   // 2 teams, 4 players each
  captainA: { userId: string; teamId: string; inviteToken: string };
  captainB: { userId: string; teamId: string; inviteToken: string };
};
export interface Account { userId: string; email: string; password: string }
export function login(a: Account): Promise<Client>;           // POST /api/auth/login
export function captain(inviteToken: string): Promise<Client>; // POST /api/auth/invite
// The helpers below call the new endpoints (need WP2 at run time; used by WP2 and WP7).
export function signUp(label?: string): Promise<Client & { userId: string; email: string }>;
export function createTournament(c: Client, over?: Partial<CreateTournamentInput>): Promise<TournamentBundle>;
/** Creates a team, a captain for it, and signs the captain in through the invite link. */
export function addTeamWithCaptain(c: Client, tournamentId: string, name?: string): Promise<{ team: Team; captain: Client; captainUserId: string }>;
export function addPlayer(c: Client, tournamentId: string, name?: string): Promise<Player>;
```

`vitest.api.config.ts` `globalSetup`: applies migrations to a temp persist dir (`wrangler d1 migrations apply tourney
--local --persist-to <dir>`), writes the fixture rows with `wrangler d1 execute tourney --local --persist-to <dir> --file
<generated.sql>` (password hashes from `hashPassword`, invite hashes from `makeInvite`, both importable in Node), starts `wrangler dev --local --port <free port> --persist-to <dir> --var RATE_LIMITS:off`,
waits for `/api/auth/me`, and kills that PID on teardown.

Acceptance: `npm run typecheck`, `npm test`, `npm run cf:build`, `npm run build:demo` pass; `npm run db:migrate:local`
applies 0005 on a fresh local D1 and on one seeded with `seed/demo.sql` + an admin (backfill gives one owner);
the two unit-test files above pass;
`vite` with `VITE_BACKEND=demo`: `/auction` redirects to `/t/<seed slug>/auction` and the stage renders.

**WP0 as built (read before starting WP1–WP6).** Differences from the text above, and where each stub lives:

- `requireAdmin` / `isAdmin` are not in `worker/context.ts` any more. They live, unchanged in behaviour, in
  `worker/legacyAuth.ts` (marked `@deprecated`), imported by `tournaments.ts`, `captains.ts`, `imports.ts`, `matches.ts`,
  `media.ts`. WP1 owns that file, replaces every call and deletes it (`grep -rn "legacyAuth\|requireAdmin\|isAdmin(" worker`
  must return nothing). This keeps the WP0 commit compiling and behaving as before.
- Already in WP0 so existing flows keep working: `GET /api/tournament` returns `viewer` (visibility and the default-slug
  rule are still WP1's); captain profiles created by `POST /api/admin/captains` and the CSV team import get
  `profiles.tournament_id`; `sessionPayload()` / `appConfig()` in `worker/routes/auth.ts` are fully implemented (WP2 may
  refine; the invite `redirect` is still `/admin` or `/captain/auction`, which `LegacyRedirect` maps).
- New route handlers in `account.ts`, `tenants.ts`, `members.ts` throw `501 not_implemented` (`notImplemented()` in
  `worker/http.ts`), each marked `// WP2:`.
- `Profile.tournament_id`, `Tournament.media_bytes` / `media_count` are optional in `database.types.ts` (the Supabase and
  demo backends have no such columns).
- `dataService.getCaptains(tournamentId?)` and `captainsApi.list(tournamentId?)` take an optional id until WP5 passes it
  everywhere; the Worker starts requiring it in WP1.
- `legacyTarget()` lives in `src/lib/tournament/paths.ts` (pure) and has one extra step after the captain rule: the
  tournament this tab last showed (`getLastActiveSlug()` in `active.ts`), so an old absolute link clicked inside
  tournament B stays in B. A fresh tab has no last slug, so old shared links follow the order above.
- Demo / Supabase viewer roles come from `setLegacySessionAccount()` (`src/lib/supabase/dataService.ts`), which
  `AuthContext` calls on every render. The Cloudflare data service caches the viewer per slug so a live snapshot can
  answer `getTournament()`. Demo `createTournament` / `deleteTournament` throw `NotSupported` until WP3 (`// WP3:`).
- Extra shared types in `src/types/tenancy.ts`: `SignupInput`, `MembersList`, `AcceptedInvite`. Extra helpers:
  `src/lib/tournament/limits.ts` (`APP_LIMITS`, timer bounds; `worker/limits.ts` re-exports them),
  `src/lib/tournament/errors.ts` also has `TournamentNotFound` and `isNotFoundError()`; `worker/limits.ts` has
  `signupRateRules()`, `tournamentCreateRateRule()`, `memberInviteRateRule()`, `isLocalRequest()`, and `RateRule.message`.
- `TURNSTILE_SECRET` is declared in `worker/env.d.ts` (secrets are not generated by `wrangler types`).
- API harness extras: `Client.request(method, path, body?, headers?)` (for a foreign `Origin`), fixture password
  `FIXTURE_PASSWORD`, `worker/__tests__/http/smoke.api.ts` (harness self-test). Fixture slugs are `alpha-cup` (TA) and
  `bravo-cup` (TB); `DEFAULT_TOURNAMENT_SLUG` is `alpha-cup` in the API tests.

### WP1 Worker authorisation sweep (opus)

| Owns | `worker/routes/tournaments.ts`, `captains.ts`, `imports.ts`, `matches.ts`, `media.ts`, `auction.ts`, `worker/db/queries.ts`, `worker/__tests__/http/authz.api.ts` |
|---|---|
| Depends on | WP0 helpers and harness. Its tests use only the seeded `fixtures`, `login` and `captain`, so it does not need WP2. |
| Does | Applies section 2.4 and 3.2 to every existing route. Removes every `// WP1` shim. `GET /api/tournament` returns `TournamentBundle` and the default-slug rule. `listCaptains(db, tournamentId)`. Same-tournament checks for captain, match teams, event players. Media counters and caps. Team / player caps (also in imports). Live-auction cap. `auction.command` uses `scopedActor`. |
| Must not change | `worker/auction/room.ts`, `rules.ts`, `snapshot.ts` (the scoped actor makes them correct as they are). |
| Acceptance | Rows 1–24 of the security matrix (section 8.2) pass as `.api.ts` tests. Existing `rules.test.ts`, `platform.test.ts`, `invite.test.ts` still pass. `grep -rn "requireAdmin\|isAdmin(" worker` returns nothing. |

### WP2 Accounts, tenants, members API (opus)

| Owns | `worker/routes/account.ts`, `tenants.ts`, `members.ts`, `auth.ts`, `worker/auth/turnstile.ts`, `scripts/cf-create-user.ts`, `scripts/cf-invite.ts`, `scripts/cf-platform.ts`, `worker/__tests__/http/accounts.api.ts`, `tenants.api.ts`, `members.api.ts`, `worker/__tests__/tenancy.test.ts` |
|---|---|
| Depends on | WP0. |
| Does | Section 3.1 endpoints and behaviours. `sessionPayload` / `appConfig`. Invite redirect. `verifyTurnstile(env, token, ip): Promise<boolean>`. `cf-create-user.ts`: a new admin becomes owner of every ownerless tournament; `--tournament <slug>` adds an owner or admin membership; captains get `profiles.tournament_id`. `cf-platform.ts`: prints SQL for `list`, `disable <email>`, `enable <email>`, `make-platform-admin <email>`. |
| Acceptance | Sign-up creates an account and session; duplicate email 409; weak password 400; 4th sign-up from one IP in an hour 429 (with `RATE_LIMITS` on); sign-up 503 when the host is not local and no secret (unit test with a fake request URL); create → list → slug-check → delete round trip; 4th owned tournament 403 `quota_tournaments`; reserved and taken slugs rejected; invite preview / accept / revoke / reuse; transfer keeps exactly one owner; delete removes the tournament's captains and its R2 prefix; CPU of sign-up measured like the existing PBKDF2 test in `platform.test.ts`. Security matrix rows 25–34. |

### WP3 SPA data layer, auth context, demo store (opus)

| Owns | `src/lib/supabase/dataService.ts`, `src/lib/cloudflare/dataService.ts`, `auth.ts`, `captains.ts`, `liveCache.ts`, `src/lib/demo/seed.ts`, `auctionSimulator.ts`, `DemoDock.tsx`, `src/features/authentication/AuthContext.tsx`, `ProtectedRoute.tsx`, `src/__tests__/liveCache.test.ts`, new `src/__tests__/demoTenancy.test.ts` |
|---|---|
| Depends on | WP0 signatures. No dependency on the screens. |
| Does | Section 4.3 in full for all three backends. Section 5 store refactor (slices, accessors, version 4, persistence, reset). `anyLiveSnapshot` fix. `AuthContext` fields, `signUp`, `refresh`, config; guards from 4.2. Simulator pinned to the seeded slice. |
| Acceptance | Vitest: create two demo tournaments, data in one never appears in the other; slice survives save / load; old snapshot (version 3) is replaced by the seed; cap of 3; seeded tournament cannot be deleted; `getTournament()` follows the active slug; `anyLiveSnapshot()` without slug is `null`. All existing tests pass unchanged (announcer, intensity, narration, CSV import, auction validation, standings). `npm run build:demo` passes. |

### WP4 Account screens and onboarding (opus)

| Owns | `src/features/public/LandingPage.tsx`, `src/features/authentication/SignupPage.tsx`, `LoginPage.tsx`, `JoinPage.tsx`, `InvitePage.tsx`, `src/features/dashboard/DashboardPage.tsx`, `NewTournamentPage.tsx`, `AccountPage.tsx`, `src/components/ui/Turnstile.tsx` |
|---|---|
| Depends on | WP0 contracts (`useAuth`, `dataService`, `tPath`). Develops against the demo backend; live calls arrive with WP2 / WP3. |
| Does | Section 4.4 rows Landing, Sign up, Login, Dashboard, Create wizard, Join, Account, Turnstile; invite page redirect. |
| Acceptance | Every `data-testid` of those rows exists. Demo backend: `/dashboard` lists the seeded tournament; the wizard validates the slug live and blocks reserved / taken ones. 360 px and 1280 px screenshots of each screen in the default theme and in Deadline Day, no horizontal scroll. `npm run typecheck` and both builds pass. |

### WP5 Tournament-scoped navigation sweep (sonnet)

| Owns | `src/components/layout/Navbar.tsx`, `Footer.tsx`, `RailLayout.tsx`, `AdminLayout.tsx`, `CaptainLayout.tsx`, `useTournamentState.ts`, new `TournamentSwitcher.tsx`; `src/components/ui/Scoreboard.tsx`, `StandingsTable.tsx`; `src/features/public/HomePage.tsx`, `PublicTeamsPage.tsx`, `PublicTeamDetailsPage.tsx`; `src/features/fixtures/*`; `src/features/matches/*`; `src/features/standings/*`; `src/features/captain/*`; `src/features/auction/LiveAuctionScreen.tsx`, `CaptainAuctionBiddingPage.tsx`, `AdminAuctionController.tsx`; `src/features/admin/TeamsManagementPage.tsx`, `PlayersManagementPage.tsx`, `CaptainsInvitePage.tsx`, `CaptainProvisioningPage.tsx`, `import/*` |
|---|---|
| Depends on | WP0 (`useTournamentPath`, `useTournament`, `useAuth().memberships`). |
| Does | Replace every hardcoded link in section 1 with `path(...)`. Rail items as subs; "Members" item; switcher; identity labels; navbar portal button. `getCaptains(tournament.id)`, `captainsApi.list(tournament.id)`. Nothing else: no data-loading rewrites, no styling changes, no edits under `experiences/`. |
| Acceptance | `grep -rnE "to=\"/(admin|captain|auction|teams|fixtures|standings|matches)" src` returns nothing. Demo backend click-through: every navbar and rail link stays under `/t/<slug>/`; LIVE marker still shows; the switcher lists tournaments and navigates. All 8 themes render the auction stage at `/t/<slug>/auction?theme=<id>` (screenshot each). |

### WP6 Tournament admin: settings, members, setup (sonnet)

| Owns | `src/features/admin/TournamentSettingsPage.tsx`, `AdminOverview.tsx`, `MembersPage.tsx`, `SetupPage.tsx` |
|---|---|
| Depends on | WP0 contracts; `CsvImportDialog` props (`kind`, `isOpen`, `onClose`, `onImported`) as they are. |
| Does | Section 4.4 rows Setup, Admin overview, Settings, Members. Links via `path()`. |
| Acceptance | Every `data-testid` of those rows exists. Demo backend: setup checklist ticks after a CSV import of `public/samples` files; settings saves the bid timer; owner-only sections hidden for a co-admin viewer (unit-test the `isOwner` branch or screenshot with a mocked viewer); delete needs the exact name. 360 px and 1280 px screenshots. |

### WP7 Integration and QA (opus, after WP1–WP6 are merged)

| Owns | `e2e/**` (Playwright specs and config), `worker/__tests__/http/concurrency.api.ts`, fixes anywhere (now the only writer) |
|---|---|
| Does | Merge the six branches (no conflicts expected: disjoint files). Run the full gate `npm run cf:check` + `npm run test:api`. Complete the security matrix. Write and run the e2e scenario (section 8.3). Playwright is installed in a scratch directory outside the repo (`npx playwright`), not added to `package.json`. Fix what fails. |
| Acceptance | Section 8 is green. Manual pass on `wrangler dev` + `vite` (Cloudflare backend) and on the demo build: captain invite flow, CSV import, photo upload, all 8 themes, narrator and SFX toggles, autopilot in the demo, kiosk mode. `wrangler deploy --dry-run` for both configs. |

### WP8 Docs (sonnet, parallel with WP7)

| Owns | `docs/cloudflare/DEPLOY.md`, `FREE_TIER.md`, `MIGRATION.md`, `BULK_IMPORT.md`, `README.md`, `src/features/auction/experiences/README.md` (URLs only) |
|---|---|
| Does | Section 9.4. |
| Acceptance | No doc mentions `/admin/...` or `/auction` as a current URL without the `/t/:slug` form; the deploy runbook covers 0005, Turnstile, the new vars, first-admin ownership. |

### WP9 Email (not built now)

Schema is already in 0005 (`email_tokens`, `email_verified_at`). When a sending domain exists: `worker/email/send.ts`
(Resend HTTP API, secret `RESEND_API_KEY`, `config.email = true`), `POST /api/auth/verify`,
`POST /api/auth/password/forgot` (always 200), `POST /api/auth/password/reset`, and three small pages. Tokens: 32 random
bytes, SHA-256 stored, 1 h for reset, 24 h for verify, single use. Sign-up then answers 201 for existing emails too
(and emails the owner), closing the enumeration gap.

---

## 8. Test plan

### 8.1 Unit tests (vitest, `npm test`)

| File | Covers |
|---|---|
| `worker/__tests__/authz.test.ts` (WP0) | `tournamentRole`, `requireTournamentRole`, `requireOrganiser`, `scopedActor`, `canView` for owner / admin / captain / other organiser / platform admin / signed out. |
| `worker/__tests__/tenancy.test.ts` (WP2) | Create-input validation; invite state machine; `appConfig` (sign-up reported closed without a Turnstile secret off localhost); limits. |
| `worker/__tests__/rules.test.ts` (existing) | Unchanged; proves the room rules still hold with a scoped actor. |
| `worker/__tests__/platform.test.ts` (existing) | Add: sign-up hashing stays under the CPU budget. |
| `src/__tests__/demoTenancy.test.ts` (WP3) | Section 5 store behaviour. |
| `src/__tests__/tenancyContracts.test.ts` (WP0) | Slug rules and reserved list, active slug, `tPath`, `LegacyRedirect` slug choice (pure function `legacyTarget(pathname, search, hash, session)`). |
| `src/__tests__/liveCache.test.ts` (existing) | `anyLiveSnapshot()` without a slug returns `null`; with a slug only that tournament. |

### 8.2 Security matrix (API tests against `wrangler dev --local`, `npm run test:api`)

Actors: **A** owns tournament TA (public). **B** owns TB (private). **A2** is co-admin of TA. **CA** captains team A1 in TA.
**CB** captains a team in TB. **X** is signed out. Expected status in the last column.

| # | Actor | Request | Expect |
|---|---|---|---|
| 1 | A | `PATCH /api/tournaments/TB` | 403 |
| 2 | A | `PATCH /api/tournaments/TB/settings` | 403 |
| 3 | A | `POST /api/teams` with `tournament_id: TB` | 403 |
| 4 | A | `PATCH` and `DELETE /api/teams/<TB team>` | 403 |
| 5 | A | `POST /api/players` with `tournament_id: TB`; `PATCH` / `DELETE` a TB player | 403 |
| 6 | A | `POST /api/admin/import/teams` and `/players` with `tournament_id: TB` | 403 |
| 7 | A | `POST /api/media/player-photos?tournament_id=TB` | 403 |
| 8 | A | `GET /api/admin/captains?tournament_id=TB`, `GET /api/captains?tournament_id=TB` | 403 |
| 9 | A | `GET /api/admin/captains?tournament_id=TA` | 200, contains CA, never CB |
| 10 | A | `POST /api/admin/captains` with a TB `team_id`; regenerate / revoke CB's invite; `POST /api/admin/invites/regenerate` for TB | 403 / 404 |
| 11 | A | `POST /api/teams` in TA with `captain_user_id: CB` | 422 |
| 12 | A | `POST /api/matches` in TA with a TB team id | 422 |
| 13 | A | `POST /api/matches` for TB; `PATCH /api/matches/<TB match>/score`; `/events`; `/finalize`; `POST /api/tournaments/TB/fixtures/generate` | 403 |
| 14 | A | `POST /api/tournaments/TB/auction/nominate`, `/sell`, `/unsold`, `/status`, `/bid` | 403 |
| 15 | CA | `POST /api/tournaments/TA/auction/bid` for team A1 | 200 |
| 16 | CA | bid in TA for another TA team | 403 |
| 17 | CA | `POST /api/tournaments/TB/auction/bid` with any team | 403 |
| 18 | CA | `POST /api/tournaments/TA/auction/sell`; `POST /api/teams` in TA; `PATCH /api/tournaments/TA` | 403 |
| 19 | CA | `PATCH /api/teams/<A1>` name → 200; with `captain_user_id` or another team → 403 | as stated |
| 20 | X, A, CA | `GET /api/tournament?slug=<TB>`, `GET /api/tournaments/TB/teams`, `/players`, `/auction`, `/matches`, `/standings`, `GET /api/teams/<TB team>`, `GET /api/auctions/<TB auction>/bids` | 404 |
| 21 | X, A | `GET /api/realtime/TB` (WebSocket upgrade) | 404 |
| 22 | B, CB | the same reads and the socket on TB | 200 / 101 |
| 23 | X | every read on TA; `GET /api/tournament` (no slug) returns the default tournament only | 200 |
| 24 | X | every write route in section 2.4 | 401 |
| 25 | A2 | `PATCH /api/tournaments/TA` name → 200; `slug` or `is_public` → 403; `DELETE /api/tournaments/TA` → 403; create member invite → 403; transfer → 403 | as stated |
| 26 | A | `DELETE /api/tournaments/TB`, `GET /api/tournaments/TB/members`, `POST /api/tournaments/TB/member-invites` | 403 |
| 27 | B | accept an invite for TA → member; the same token again (as another user) | 200 then 401 `invite_used` |
| 28 | CA | `POST /api/member-invites/accept`, `POST /api/tournaments` | 403 |
| 29 | A | `GET /api/tournaments` | only TA |
| 30 | A | `POST /api/tournaments` a 4th time | 403 `quota_tournaments` |
| 31 | A | remove A2, then A2 `PATCH /api/tournaments/TA` | 403 (session already open) |
| 32 | A | `DELETE /api/tournaments/TA` then CA `GET /api/auth/me` | CA's session is gone |
| 33 | X | 4 sign-ups from one IP within an hour (`RATE_LIMITS` on) | 4th is 429 |
| 34 | any | cross-origin `POST /api/auth/signup` (foreign `Origin`) | 403 (existing `checkOrigin`) |

Also assert on data: after rows 1–14, TB's rows are unchanged (compare a snapshot of `teams`, `players`, `matches`, `auctions`).

### 8.3 End-to-end scenario

Part 1, API level (`worker/__tests__/http/concurrency.api.ts`, no browser), two organisers at the same time:

1. A and B sign up and each creates a tournament (4 teams, 8 players, a captain per team, via import endpoints).
2. Each opens a realtime socket on their own tournament, plus one spectator socket each.
3. Both set the auction `active` and nominate. In parallel (`Promise.all`), each tournament's captains place 20 interleaved bids; each admin then sells.
4. Assert: every socket received only snapshots whose `tournament.id` is its own; snapshot `seq` is strictly increasing per room; each tournament has exactly its own bids; wallets and `team_members` match the sales; no bid from A's captains exists in TB.
5. A's captain bids on TB → 403; B's totals unchanged.

Part 2, browser (Playwright, `e2e/onboarding.spec.ts`, against `vite` + `wrangler dev --local`, two browser contexts):

1. Context 1: `/signup` → wizard (name, slug, date, budget, squad sizes, timer) → setup: import `public/samples` teams and players CSVs → create a captain, copy the invite link.
2. Context 2: the same with another account and slug.
3. Context 3 (captain): open the invite link → lands on `/t/<slug1>/captain/auction`.
4. Context 1 starts the auction and nominates; context 3 bids; context 1 sells. Context 4 (spectator) on `/t/<slug1>/auction` sees the sold ceremony; a spectator on `/t/<slug2>/auction` sees none of it.
5. Context 1 opens `/t/<slug2>/admin` → redirected to the tournament home (no admin UI). Switcher in context 1 lists only its own tournament.
6. Old links: `/auction`, `/admin/teams`, `/captain/auction` redirect as section 4.1 says for each session.
7. Co-admin: context 1 creates a member invite; context 2 opens `/join#token`, accepts, sees both tournaments on `/dashboard`.

Part 3, demo build (`npm run build:demo`, `vite preview`): `/` lands on the demo tournament; autopilot runs; `/dashboard` lists
it; creating a second tournament works offline and does not disturb the running autopilot; reset restores the seed.

Regression checklist (manual, WP7): 8 themes, narrator, SFX, haptics toggle, kiosk mode, CSV import with errors,
bulk photo upload, invite QR and CSV export, fixtures generation, match scorer, standings.

---

## 9. Rollout

Wrangler on this Mac is not logged in. Use the Cloudflare API through the MCP tool
(account `41a4ec479abec7959c5e7004ef851e5e`, database `aff6a331-9515-423e-803f-fc2e2d332c77`).
Workers Builds deploys both Workers on push to the fork branch `feat/experience-upgrade`.
The migration is compatible with the Worker that is live today, so **migrate first, deploy second**.

### 9.1 Steps

| # | Step | How |
|---|---|---|
| 1 | Gate | On the merged branch: `npm run cf:check` and `npm run test:api` green. |
| 2 | Bookmark | `GET /accounts/{account_id}/d1/database/{database_id}/time_travel/bookmark`. Save the bookmark string and the UTC time in the rollout notes. (Free plan keeps 7 days.) |
| 3 | Baseline | `POST .../query`: `SELECT (SELECT COUNT(*) FROM tournaments) t, (SELECT COUNT(*) FROM profiles WHERE role='admin') a, (SELECT COUNT(*) FROM profiles WHERE role='captain') c, (SELECT COUNT(*) FROM teams) tm, (SELECT COUNT(*) FROM players) p, (SELECT COUNT(*) FROM bids) b;` and `SELECT name FROM d1_migrations ORDER BY id;` |
| 4 | Apply 0005 | Send the file's SQL through `POST .../query` (`{ "sql": "<file contents>" }`; the endpoint runs semicolon-separated statements as one batch). If it rejects the body, use the import flow used for 0001–0004 (`POST .../import`: init → upload → ingest → poll). Run once: `ALTER TABLE ... ADD COLUMN` is not repeatable. |
| 5 | Record it | `INSERT INTO d1_migrations (name) VALUES ('0005_multi_tenant.sql');` so a later `wrangler d1 migrations apply` skips it. |
| 6 | Verify backfill | Section 9.2. Stop and restore (9.3) if any check fails. |
| 7 | Turnstile | Create a widget (API `POST /accounts/{account_id}/challenges/widgets`, mode managed, domain `tourney.samadmj4.workers.dev`; or dashboard → Turnstile). Put the site key in `wrangler.jsonc` `TURNSTILE_SITE_KEY` (commit). Set the secret `TURNSTILE_SECRET` on Worker `tourney` (API `PUT /accounts/{account_id}/workers/scripts/tourney/secrets`, or dashboard → Worker → Settings → Variables and Secrets). If the MCP token cannot do either, the owner does these two clicks. Until both exist, sign-up answers 503 and the UI hides it; everything else works. |
| 8 | Deploy | Merge `feat/multi-tenant` into `feat/experience-upgrade` and push (needs the owner's go-ahead). Workers Builds deploys `tourney` and `tourney-demo`. |
| 9 | Smoke test | Section 9.2, live checks. |
| 10 | Announce | Old links keep working through redirects; no captain needs a new invite link. |

### 9.2 Verification

D1 checks (expected for production in brackets):

```sql
-- every tournament has exactly one owner  [1 row: Tourney Cup 2026, admin@tourney.app, 1]
SELECT t.slug, u.email, COUNT(*) AS owners
  FROM tournaments t LEFT JOIN tournament_members m ON m.tournament_id = t.id AND m.role = 'owner'
  LEFT JOIN auth_users u ON u.id = m.user_id GROUP BY t.id;
-- no admin lost access  [0]
SELECT COUNT(*) FROM profiles p CROSS JOIN tournaments t
 WHERE p.role = 'admin' AND NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.user_id = p.id AND m.tournament_id = t.id);
-- every captain is bound to a tournament  [0]
SELECT COUNT(*) FROM profiles WHERE role = 'captain' AND tournament_id IS NULL;
-- captain binding matches the team  [0]
SELECT COUNT(*) FROM teams tm JOIN profiles p ON p.id = tm.captain_user_id WHERE p.tournament_id <> tm.tournament_id;
-- one platform admin  [1]
SELECT COUNT(*) FROM auth_users WHERE is_platform_admin = 1;
-- row counts unchanged from step 3
SELECT (SELECT COUNT(*) FROM teams) tm, (SELECT COUNT(*) FROM players) p, (SELECT COUNT(*) FROM bids) b;
```

Live checks after the deploy:

| Check | Expect |
|---|---|
| `/auction`, `/fixtures`, `/standings`, `/teams` signed out | Redirect to `/t/tourney-cup-2026/...`, same content as before. |
| Sign in as `admin@tourney.app` | Lands on `/dashboard` with one card, role Owner. `/admin/teams` redirects to `/t/tourney-cup-2026/admin/teams`. |
| An existing captain invite link | Lands on `/t/tourney-cup-2026/captain/auction`; can bid. |
| Sign up with a new email (after step 7) | Wizard → new tournament at `/t/<slug>`; it cannot open `/t/tourney-cup-2026/admin`. |
| `GET /api/tournament` (no slug) | Tourney Cup 2026. |
| Workers logs | No `unhandled_error`; sign-up request CPU < 10 ms. |
| Demo site | `/` opens the demo tournament; autopilot runs. |

### 9.3 Rollback

| Problem | Action |
|---|---|
| Bad deploy, data fine | Roll the Worker back to the previous version (dashboard → Worker `tourney` → Deployments → Rollback), or revert the merge commit and push. The old code runs on the migrated schema, so no data step is needed. |
| Migration or backfill wrong (found in step 6, before deploy) | `POST /accounts/{account_id}/d1/database/{database_id}/time_travel/restore?bookmark=<bookmark from step 2>`, then `DELETE FROM d1_migrations WHERE name = '0005_multi_tenant.sql'` if it was inserted. This discards every write made after the bookmark, so do steps 2–6 in one sitting while no auction is running. |
| Abuse after launch | Set `SIGNUP_MODE` to `closed` (commit + push), disable accounts with `scripts/cf-platform.ts` SQL. |

Do not restore D1 after new organisers have signed up unless losing their data is accepted; prefer a code rollback.

### 9.4 Docs to update (WP8)

| Doc | Change |
|---|---|
| `docs/cloudflare/DEPLOY.md` | Migration 0005; new vars and the Turnstile secret; first admin becomes owner and platform admin; sign-up; applying migrations through the API; rollback with a Time Travel bookmark; local dev (`RATE_LIMITS=off`, `npm run test:api`). |
| `docs/cloudflare/FREE_TIER.md` | Section 6 tables: limits, shared daily meters, the ~5 auctions-per-day ceiling, cron additions, why the Rate Limiting binding and email are not used. |
| `docs/cloudflare/MIGRATION.md` | "RLS → handler checks" table replaced by section 2.4; auth section adds sign-up and memberships. |
| `docs/cloudflare/BULK_IMPORT.md` | Per-tournament URLs, caps (32 teams, 400 players), who may import. |
| `README.md` | Feature list (self-serve organisers, co-admins), route map, project structure, demo behaviour. |
| `src/features/auction/experiences/README.md` | URLs in examples (`/t/<slug>/auction?theme=`). |
| Agent memory `tourney-cloudflare-deploy.md` | After rollout: multi-tenant is live, 0005 applied, Turnstile widget and secret exist. |

---

## 10. Open questions

Only these need the owner. Each has a default that the build uses if there is no answer.

| # | Question | Default |
|---|---|---|
| 1 | Do you have (or want to buy) a domain for sending email? Verification and self-service password reset need one; a `workers.dev` address cannot send. | No email. Sign-up is email + password with Turnstile; password resets are done by you with the script. WP9 stays unbuilt. |
| 2 | Should sign-up be open to anyone on day one, or invite-only until you have watched it for a while? | Open (`SIGNUP_MODE=open`). Switching is one var. |
| 3 | Should `/` become the platform landing page, or keep showing Tourney Cup 2026 as today? | Landing page with a card linking to Tourney Cup 2026. Old deep links redirect either way. |
