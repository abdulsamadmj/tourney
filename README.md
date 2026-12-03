# Tourney

Tourney is a configurable football tournament and live player auction platform. Organisers sign up,
create their own tournament, auction players to captains in real time, then run fixtures, live
scoring and standings from the same app. It runs on one Cloudflare Worker on the **free plan**
(Worker, D1, R2, a Durable Object per tournament) at https://tourney.samadmj4.workers.dev, and also as
an offline demo with no backend.

## Overview

| | |
|---|---|
| **Multi-tenant** | The tenant is the tournament. Anyone can sign up, create up to 3 tournaments (a console setting), invite co-admins, and run them without touching anyone else's. Everything inside a tournament lives under `/t/<slug>/...`. |
| **Sign-up and sign-in** | **Continue with Google** is the only way organisers sign in or sign up (no passwords; D1 rate limits on sign-up). Captains never need an account: they sign in with an invite link. A locked-out organiser gets a one-time recovery link from the command line. |
| **Platform console** | `/platform` for the platform owner: users (with their sign-in method), tournaments, sign-up mode, the Google switch, limits, audit log, abuse tools, read-only "View as". Break-glass SQL and recovery links in `scripts/cf-platform.ts`. |
| **Bring your own storage** | A tournament owner can keep photos and logos in their own R2, S3, Backblaze B2, Wasabi, Spaces or other S3-compatible bucket. Credentials are sealed, endpoints are SSRF-checked, and images are served straight from the bucket. |
| **Free-plan design** | Per-tenant and platform caps, D1 rate limits, pushed live snapshots instead of polling, a hand-rolled auth engine (better-auth used 44-57 ms of CPU against the 10 ms limit), and Google-only sign-in (3-5 ms, where password sign-in measured 8-12 ms). |

Status: multi-tenancy (`0005`), the auth platform (`0006`) and bring-your-own storage (`0007`) are
merged on the integration branch. Rolling them out to production is the runbook in
[docs/cloudflare/DEPLOY.md](docs/cloudflare/DEPLOY.md) Part A (production was at migrations 0001-0004
when this was written).

### Who can do what

| Role | How they sign in | Can |
|---|---|---|
| Public | no sign-in | Read public tournaments: homepage, live auction screen, fixtures, standings, teams. |
| Captain | invite link `/invite#<token>` (bound to one tournament) | Bid for their team, see their squad, wallet and fixtures, edit their team's name, colours and logo. |
| Co-admin | organiser account, invited by the owner at `/join#<token>` | Run the tournament: settings, teams, players, captains, import, media, auction, fixtures, matches. |
| Owner | organiser account that created the tournament | Everything, plus slug, visibility, co-admins, transfer, delete, storage. |
| Platform admin | organiser account with the platform role | Opens `/platform`; acts as owner of any tournament; disables accounts, tournaments, sign-up. |

### Routes

| Path | What |
|---|---|
| `/`, `/t/<slug>/{auction,fixtures,standings,teams,matches/:id}` | Public site and the live auction screen |
| `/t/<slug>/admin/*`, `/t/<slug>/captain/*` | Tournament admin (setup, settings, teams, players, auction, fixtures, matches, captains, members, storage) and captain console |
| `/signup`, `/login`, `/join`, `/invite#<token>`, `/recover#<token>` | Continue with Google (`/signup` is the same page), co-admin invite, captain invite, break-glass recovery link |
| `/dashboard`, `/new`, `/account` | An organiser's tournaments, new-tournament wizard, the Google account they sign in with |
| `/platform/{users,tournaments,settings,audit}` | Platform console (platform admins only; 404 for everyone else) |
| `/privacy`, `/terms` | Legal pages (also linked from the Google consent screen) |
| `/api/*`, `/media/*` | The Worker: JSON API and media; everything else is the static SPA |

Old single-tournament links (`/auction`, `/admin/...`) redirect to the default tournament.

---

## Key product features

### 1. Public Tournament Website
- **Dynamic Homepage**: Adapts to tournament lifecycle state (`draft` ➔ `registration` ➔ `auction` ➔ `ready` ➔ `in_progress` ➔ `completed`). Displays live match scoreboards, next upcoming games, quick standings table, and club roster teasers.
- **Dedicated Live Auction Screen**: High-impact spotlight for stadium lounges, projectors, and mobile displays showing the player in the ring, current highest bid with team badge, live bid stream, and upcoming player queue.
- **Fixtures & Live Scoreboards**: Filter matches by status (`Live`, `Upcoming`, `Completed`, or `All`).
- **Match Details Page**: Match kick-off time, venue, goal scorers timeline, descriptions, and squad lineups.
- **Standings & Knockout Brackets**: Live points table (Played, Won, Drawn, Lost, GF, GA, GD, Points) with configurable scoring rules, and a knockout bracket visualizer (Semi-Finals ➔ Grand Final ➔ Champion).
- **Club Details & Squad Rosters**: Explore all competing teams, team captains, pre-registered players, and auction acquisitions with final acquisition prices.

### 2. Live Auction System (Admin & Captain)
- **Admin Auction Controller**:
  - Nominate players into the ring with customizable starting bids.
  - Pause, resume, or finish auction sessions.
  - **Atomic Player Sale**: one auction command (the tournament's Durable Object on Cloudflare, the `sell_player` RPC on Supabase) confirms the winner, deduct tokens from team wallet, append to immutable audit ledger, assign player to squad, and celebrate with confetti.
  - **Mark Unsold**: Clears current ring and updates catalogue.
  - Real-time synchronization across all spectator screens and captain consoles.
- **Captain Bidding Console**:
  - Live spotlight with player FIFA ratings and 5-attribute metrics (Pace, Shooting, Passing, Defense, Physical).
  - Quick bid triggers: **Minimum Next Bid** (`current_bid + increment`), `+20 TKN`, `+50 TKN`.
  - **Strict Server-Side Validation**: Prevents bids if tokens are insufficient, squad size limit (10 players) is reached, auction is paused, or if the captain's team already holds the highest bid.

### 3. Admin Management Suite
- **Tournament Configuration**: Configure tournament name, venue, dates, max teams, squad limits, 7-a-side format, token budget per team (e.g. 1000 TKN), minimum starting bid, bid increment, match duration (20m), half duration (10m), break duration, and format (`group_knockout`, `round_robin`, `straight_knockout`).
- **Team & Captain Management**: Register clubs with custom kit colors, logos, and assign captain accounts. View and manage team wallets and squads.
- **Player Roster**: Register players with positions (`GK`, `DEF`, `MID`, `FWD`, `ALL_ROUNDER`), FIFA overall ratings (40–99), skill attributes, and registration pool (`auction_pool` vs `pre_registered`).
- **Single-Turf Sequential Scheduler**: Auto-generates sequential match slots for single-turf venues respecting match duration, break intervals, and tournament start times.
- **Live Match Scorer Console**: Real-time score ticker (+1 / -1), minute clock ticker, goal logger with squad scorer assignment, and **Finalize Result**, which advances knockout winners automatically to the final.

### 4. Captain Dashboard
- **Team Overview**: Token balance, squad size vs limits, upcoming matches, and live auction floor status.
- **My Squad**: Overview of pre-registered players and talent acquired through auction bidding.
- **Token Wallet & Ledger**: Breakdown of allocated budget, spent tokens, and transparent transaction ledger.
- **Club Schedule**: Filtered fixtures and live match updates for the captain's club.

---

## Technology stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router v7, Lucide Icons. TanStack Query.
- **Backend (production)**: one Cloudflare Worker (`worker/`, hand-rolled routing, strict TypeScript) with
  **D1** (SQLite, raw SQL migrations in `migrations/`), **R2** (media), a **Durable Object** per tournament
  (serialised bidding, WebSocket fan-out) and a daily cron.
- **Auth**: hand-rolled engine, no auth library: Google OAuth with PKCE (the only organiser sign-in),
  captain invite links, a command-line recovery link, signed cookie sessions in D1.
- **Storage**: `packages/storage` (`@tourney/storage`): S3 / R2 / Azure drivers on `aws4fetch`, AES-GCM
  credential sealing, SSRF guard, connection test.
- **Backends selected at build time** (`VITE_BACKEND`): `cloudflare` (production), `demo` (offline, public
  demo build) and `supabase` (the original backend, kept for rollback; see "Supabase setup (legacy)").
- **Testing**: Vitest, API tests against a local Worker, Playwright end-to-end suites.

---

## Project structure

```text
├── src/                    React SPA
│   ├── features/           admin, auction, authentication, captain, dashboard, fixtures,
│   │                       matches, platform (console), public, standings, tournament
│   ├── components/         layout (rails, navbar, impersonation banner) and ui
│   ├── lib/                cloudflare/ (API client), supabase/ (legacy + demo store), tournament/, media/
│   ├── types/              tenancy.ts, platform.ts, storage.ts, database.types.ts
│   └── __tests__/          unit tests
├── worker/                 Cloudflare Worker
│   ├── index.ts            route table, cron
│   ├── auth/               the hand-rolled engine (Google), sessions, invite links
│   ├── routes/             auth, google, recovery, platform, tenants, members, storage, media, ...
│   ├── platform/           audit, settings, console queries
│   ├── storage/            bring-your-own-storage resolver, rules, audit
│   ├── auction/, matches/  Durable Object room and pure rules
│   └── __tests__/          unit tests and http/*.api.ts API tests
├── packages/storage/       @tourney/storage (own tests and README)
├── migrations/             0001-0007 D1 migrations
├── scripts/                cf-create-user, cf-invite, cf-platform, Supabase export
├── e2e/                    Playwright suites and the runner
├── docs/                   see "Documentation"
├── supabase/               legacy Supabase migrations
├── wrangler.jsonc          Worker config (vars, bindings, cron)
└── wrangler.demo.jsonc     static public demo Worker
```

---

## Getting started

### Prerequisites
- Node.js 22.18+ (scripts are TypeScript run directly by Node; 24 tested)
- npm 10+

### Offline demo (no backend, no accounts)
```bash
git clone https://github.com/your-username/tourney.git
cd tourney
npm install
printf 'VITE_DEMO_MODE=true\n' > .env.local   # offline demo store with 6 teams and 16 auction players
npm run dev                                   # http://localhost:5173
```

### Full stack locally (Worker + D1 + R2)
```bash
cp .dev.vars.example .dev.vars                # optional secrets; none are needed on localhost
npm run db:migrate:local                      # migrations 0001-0008, an empty "Tourney Cup 2026"
npm run db:seed:local                         # optional: demo tournament instead
npm run cf:user -- --email admin@local.test --name Admin   # first admin = platform admin (no password)
npx wrangler d1 execute tourney --local --command "$(node scripts/cf-platform.ts recovery-link admin@local.test http://localhost:8787)"
npm run cf:build && npm run cf:dev            # then open the printed http://localhost:8787/recover#... link
```
Organisers sign in with Google only. Locally that needs real keys on the registered dev origins
([docs/cloudflare/GOOGLE_OAUTH.md](docs/cloudflare/GOOGLE_OAUTH.md)); without them, sign in with a
recovery link as above (15 minutes, once; mint a new one any time). Sessions use a fixed development
secret and bucket credentials a fixed development key; tests use a fake Google. For hot reload run
`VITE_BACKEND=cloudflare npm run dev` beside `npm run cf:dev`. More: DEPLOY.md "Local development".

### Building for production
```bash
npm run cf:deploy     # = VITE_BACKEND=cloudflare vite build + wrangler deploy (production deploys go
                      #   through Workers Builds; see docs/cloudflare/DEPLOY.md)
npm run build         # the offline demo SPA (not the Cloudflare build)
```

---

## Tests

| Command | What it runs | Needs |
|---|---|---|
| `npm test` | Vitest unit suites for the SPA and the Worker (rules, sessions and cookies, platform guards and settings, storage rules, CSV import, standings, narration, ...). Offline. | nothing |
| `npm run test:api` | `worker/__tests__/http/*.api.ts` against a local `wrangler dev` with a temp D1, a fake Google and a fake S3 (organisers sign in through the fake Google): accounts and sign-up modes, the removed password endpoints, Google flows, the recovery link, authorisation matrix, tenants, members, platform console, storage, concurrency. One file at a time. | wrangler from `node_modules`; free local ports (`API_PORT`, `API_INSPECTOR_PORT`, `API_GOOGLE_PORT` pin them) |
| `npm run e2e` | Playwright browser suites (`e2e/specs`: auth-platform, onboarding, regression, migration, demo) on a production-like local database (0001-0008). Builds the SPA twice. `npm run e2e -- onboarding` runs one spec. | Chrome, and `playwright-core` from `$PLAYWRIGHT_CORE` or a resolvable install (not a project dependency). Ports 4871, 4873, 9371, 4875, 4876 (`E2E_*_PORT` to change). |
| `cd packages/storage && npm install && npm test` | The storage package: SigV4 vectors, SSRF cases, secrets, connection test, driver contract (memory, fake S3, Miniflare R2). Offline, about 5 s. Optional `STORAGE_DOCKER=1` and `STORAGE_LIVE=1` runs. | its own `npm install`; ports 4880-4889 |
| `npm run typecheck` | The SPA, the Worker, the scripts and the e2e project | |
| `npm run cf:check` | The full gate: types, typecheck, tests, both builds, both `wrangler deploy --dry-run` | |

---

## Live auction experiences (redesign)

The whole app is themed by five swappable "experiences". Each one is a full token set for every page plus its own full-screen, no-scroll auction stage, bid overlay and sold ceremony:

| id | Name | Feel |
|---|---|---|
| `deadline-day` (default) | Deadline Day | Transfer-deadline TV broadcast: sheared plates, volt on navy, "DONE DEAL" |
| `solari` | Solari | Split-flap departure board, amber tiles that really flip |
| `matchday-press` | Matchday Press | Light. Risograph programme and sticker album, halftone photos and stamps |
| `knockout` | Knockout | Fighting-game versus screen, health-bar budgets, a "SOLD!" K.O. card |
| `tinker` | TinkerHub × TinkerSpace | Light. Maker's-desk zine on graph paper, stickers, polaroids, pixel digits |

Switch with the theme switcher in the nav or rail, or with `?theme=<id>`.

### Run it locally with sample data (no Supabase needed)
```bash
npm install
printf 'VITE_DEMO_MODE=true\n' > .env.local   # offline demo store with 6 teams and 16 auction players
npm run dev
```
- Projector screen: `/auction` (add `?kiosk=1` to hide chrome, `?motion=reduce` for reduced motion)
- Self-running demo: `/auction?autopilot=1` nominates players, places bids and sells on a loop
- Demo dock: press <kbd>`</kbd> on the auction screen for Bid / Burst / Sell / Unsold / Next / Pause / Reset / Autopilot and the theme switcher
- Roles: sign in from `/login` with the demo role switcher (Admin console at `/admin/auction`, captain bidding at `/captain/auction`). Open several tabs; they stay in sync.

Design spec: `docs/design/DIRECTIONS.md`. Experience plug-in contract: `src/features/auction/experiences/README.md`.

---

## Cloudflare backend

One Worker serves the JSON API, media from R2 and the built SPA. Build with `VITE_BACKEND=cloudflare`
(`npm run cf:build`). The Supabase path stays available for rollback.

## Documentation

| Doc | Read it for |
|---|---|
| [docs/cloudflare/DEPLOY.md](docs/cloudflare/DEPLOY.md) | **Runbook**: config reference (vars and secrets), the Google-only rollout (0008), the earlier rollout of 0005-0007, first-time setup, local development |
| [docs/cloudflare/FREE_TIER.md](docs/cloudflare/FREE_TIER.md) | Free-plan limits, the shared 100,000 requests a day, per-tenant limits, serving images from buckets, CPU numbers and Google-only sign-in |
| [docs/cloudflare/MIGRATION.md](docs/cloudflare/MIGRATION.md) | Supabase to Cloudflare mapping, and the 0005-0007 schema and backfills |
| [docs/cloudflare/GOOGLE_OAUTH.md](docs/cloudflare/GOOGLE_OAUTH.md) | Google Cloud Console steps, testing vs published, the `workers.dev` branding limit, where the values go, what to do if the OAuth app is suspended |
| [docs/cloudflare/BYO_STORAGE.md](docs/cloudflare/BYO_STORAGE.md) | Bring-your-own storage: providers and tiers, security model, serving modes, migration, rotating `CRED_KEK` |
| [docs/cloudflare/BULK_IMPORT.md](docs/cloudflare/BULK_IMPORT.md) | CSV import of teams, players and photos |
| [docs/PLATFORM_ADMIN.md](docs/PLATFORM_ADMIN.md) | Using the `/platform` console and `scripts/cf-platform.ts`, lockout recovery (break-glass) |
| [docs/design/MULTI_TENANT.md](docs/design/MULTI_TENANT.md) | Phase 1 plan: tenancy model, permissions, API, limits, test matrix |
| [docs/design/AUTH_PLATFORM.md](docs/design/AUTH_PLATFORM.md) | Phase 2 as built (hand-rolled auth, Google only, the recovery link, console), CPU gate, differences from the plan |
| [docs/design/AUTH_PLATFORM_PLAN.md](docs/design/AUTH_PLATFORM_PLAN.md) | The phase 2 plan as written (decision record, unchanged) |
| [packages/storage/README.md](packages/storage/README.md) | The storage package API, tests and what is and is not verified |
| `docs/design/DIRECTIONS.md` | Auction experience design spec; plug-in contract in `src/features/auction/experiences/README.md` |

---

## Supabase setup (legacy backend)

### Step 1: Create a Supabase Project
1. Log in to [supabase.com](https://supabase.com) and create a new project.
2. Note your **Project URL** and **anon public key** from `Project Settings` ➔ `API`.

### Step 2: Run Database Migrations
In the Supabase **SQL Editor**, run the SQL migration files in sequence:
1. `supabase/migrations/20260101000000_initial_schema.sql`: Creates `tournaments`, `tournament_settings`, `profiles`, `teams`, `team_wallets`, `token_transactions`, `players`, `team_members`, `auctions`, `auction_players`, `bids`, `matches`, `match_events`, and the `tournament_standings_view`.
2. `supabase/migrations/20260101000001_rpc_functions.sql`: Installs transactional stored procedures (`place_bid`, `sell_player`, `mark_player_unsold`, `nominate_player`, `finalize_match`).
3. `supabase/migrations/20260101000002_rls_policies.sql`: Enables Row Level Security (RLS) on all tables and publishes them to `supabase_realtime`.
4. `supabase/migrations/20260101000003_seed_data.sql`: Seeds the initial Super 7s tournament, 6 teams, wallets, auction pool, and sequential fixtures.
5. `supabase/storage_setup.sql`: Creates storage buckets (`tournament-assets`, `team-logos`, `player-photos`) and security policies.

### Step 3: Setting Up Initial Administrator Account
1. In the Supabase Dashboard, go to **Authentication** ➔ **Users** and invite or create your administrator email (e.g. `admin@example.com`).
2. In the **SQL Editor**, assign the admin role to your newly created user:
```sql
UPDATE public.profiles
SET role = 'admin'
WHERE email = 'admin@example.com';
```

---

## Security and concurrency architecture

- **Roles are per tournament.** Access is a row in `tournament_members` (owner or co-admin), a captain's
  binding to one tournament, or `is_public`. Every route checks it (`worker/context.ts`); a platform
  admin acts as owner everywhere. Cross-tenant requests answer 404 or 403.
- **Atomic bidding.** Each tournament has one Durable Object that serialises auction commands; writes are
  one D1 batch (a transaction) guarded by a bid counter, so there is never a double leader or a negative
  balance. (The Supabase path does the same with `FOR UPDATE` row locks in `place_bid` and `sell_player`.)
- **Sessions.** Signed, HttpOnly cookies; organiser sessions and captain invite sessions are separate
  tables; a disabled account is refused at session load. State-changing requests from other origins are
  refused, and the API sends no CORS headers.
- **Sign-in.** No passwords: organisers use Google (PKCE, nonce, one-time state), captains private
  invite links; the only other way in is a single-use, 15-minute recovery link minted with database
  access, rate limited with no off switch.
- **Abuse limits.** D1 rate limits on Google sign-in and sign-up (per IP and platform-wide), per-account and
  per-tournament caps, a live-auction cap, an audit log of every platform action.
- **Storage.** Bucket keys are AES-GCM sealed and write-only, endpoints are SSRF-checked, uploads are
  magic-byte checked and fail closed ([docs/cloudflare/BYO_STORAGE.md](docs/cloudflare/BYO_STORAGE.md)).
- **Row Level Security (Supabase path)**: public visitors read published data, captains their team,
  administrators everything; role checks live in the database (`public.is_admin()`), never only in the UI.

---

## License
MIT License. Built for organizing configurable football tournaments and live player auctions.
