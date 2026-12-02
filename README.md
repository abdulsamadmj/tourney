# Tourney

Tourney is a configurable football tournament and live player auction platform. Set up a tournament, auction players to captains in real time, then run fixtures, live scoring and standings from the same app.

## Overview

A complete, production-ready full-stack web application for organizing and managing single-day, single-turf 7s football tournaments with an interactive live player auction, captain token budgets, atomic bidding validation, real-time match scoring, sequential fixture scheduling, and automated tournament standings and knockout brackets.

---

## 🌟 Key Product Features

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
  - **Atomic Player Sale**: Invokes PostgreSQL `sell_player` RPC to confirm winner, deduct tokens from team wallet, append to immutable audit ledger, assign player to squad, and celebrate with confetti.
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
- **Live Match Scorer Console**: Real-time score ticker (+1 / -1), minute clock ticker, goal logger with squad scorer assignment, and **Finalize Result** RPC that advances knockout winners automatically to the final.

### 4. Captain Dashboard
- **Team Overview**: Token balance, squad size vs limits, upcoming matches, and live auction floor status.
- **My Squad**: Overview of pre-registered players and talent acquired through auction bidding.
- **Token Wallet & Ledger**: Breakdown of allocated budget, spent tokens, and transparent transaction ledger.
- **Club Schedule**: Filtered fixtures and live match updates for the captain's club.

---

## 🛠️ Technology Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router v7, Lucide Icons.
- **State & Data**: TanStack Query & Supabase Client.
- **Backend / Database**: Supabase (PostgreSQL 15+, Supabase Auth, Supabase Realtime, Supabase Storage).
- **Transactional Logic**: PostgreSQL Functions (Stored Procedures / RPCs) with `FOR UPDATE` row locking to prevent race conditions during concurrent bidding and player sales.
- **Testing**: Vitest automated test suite for auction validation, budget constraints, standings, and knockout progression.

---

## 📂 Project Structure

```text
├── src/
│   ├── __tests__/                     # Vitest automated test suite
│   │   ├── auctionValidation.test.ts  # Atomic bid validation & sale tests
│   │   ├── knockoutAdvancement.test.ts# Knockout winner bracket progression tests
│   │   └── standingsCalculation.test.ts# Points, GD, GF standings tests
│   ├── components/
│   │   ├── layout/                    # Navbar, Footer, AdminLayout, CaptainLayout
│   │   └── ui/                        # Badge, Button, Modal, PlayerCard, Scoreboard, Toast
│   ├── features/
│   │   ├── admin/                     # Overview, Settings, Teams, Players management
│   │   ├── auction/                   # Admin Controller, Captain Bidding, Public Auction
│   │   ├── authentication/            # AuthContext, ProtectedRoute, LoginPage
│   │   ├── captain/                   # Overview, Squad, Wallet Ledger, Fixtures
│   │   ├── fixtures/                  # Admin Scheduler & Public Fixtures
│   │   ├── matches/                   # Live Scorer Console & Match Details
│   │   ├── public/                    # Homepage, Public Teams, Team Details
│   │   └── standings/                 # Standings Points Table & Knockout Bracket
│   ├── lib/
│   │   └── supabase/                  # Supabase client & Data Service (with offline store)
│   ├── types/
│   │   └── database.types.ts          # Complete TypeScript entity & RPC types
│   ├── App.tsx                        # Client-side router configuration
│   ├── index.css                      # Tailwind CSS v4 & custom sports design tokens
│   └── main.tsx                       # React application entry point
├── supabase/
│   ├── migrations/
│   │   ├── 20260101000000_initial_schema.sql  # Normalized PostgreSQL tables & constraints
│   │   ├── 20260101000001_rpc_functions.sql   # Atomic stored procedures (bidding, sale, scoring)
│   │   ├── 20260101000002_rls_policies.sql    # Row Level Security policies & Realtime pub
│   │   └── 20260101000003_seed_data.sql       # Initial Super 7s Champions Cup 2026 data
│   └── storage_setup.sql                      # Storage buckets & access policies
├── .env.example
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 🚀 Getting Started

### 1. Prerequisites
- Node.js `v18+` or `v22+`
- npm `v9+` or `v10+`

### 2. Installation
```bash
git clone https://github.com/your-username/tourney.git
cd tourney
npm install
```

### 3. Environment Configuration
Copy the example environment file:
```bash
cp .env.example .env
```
Fill in your Supabase project credentials in `.env`:
```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
VITE_DEFAULT_TOURNAMENT_SLUG=super-7s-champions-cup-2026
```
*(Note: If no Supabase credentials are provided, the application runs seamlessly in local interactive preview mode with the embedded store and full realtime simulation.)*

### 4. Running the Development Server
```bash
npm run dev
```
Open your browser at `http://localhost:5173`.

### 5. Running the Automated Tests
```bash
npx vitest run
```

### 6. Building for Production
```bash
npm run build
```

---

## 🎬 Live Auction Experiences (redesign)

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

## ☁️ Cloudflare Backend (Worker + D1 + R2 + Durable Objects)

The app can also run on a single Cloudflare Worker: JSON API, D1 database, R2 media,
an `AuctionRoom` Durable Object per tournament for atomic bidding and realtime, and the
built SPA as static assets. Build with `VITE_BACKEND=cloudflare` (`npm run cf:build`);
the Supabase path below stays available for rollback.

- Local: `npm run db:migrate:local && npm run db:seed:local`, create an admin with
  `TF_PASSWORD=... npm run cf:user -- --email you@example.com --name You`, then
  `npm run cf:build && npm run cf:dev` (http://localhost:8787).
- Design and Supabase mapping: [docs/cloudflare/MIGRATION.md](docs/cloudflare/MIGRATION.md)
- Deploy runbook, data migration, rollback: [docs/cloudflare/DEPLOY.md](docs/cloudflare/DEPLOY.md)

## 🗄️ Supabase Setup & Database Deployment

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

## 🔒 Security & Concurrency Architecture

- **Row Level Security (RLS)**: Public visitors can view published tournament data, captains can access their team dashboard, and only administrators can alter configurations, nominate players, finalize sales, or score matches.
- **Atomic Operations (`FOR UPDATE`)**: The `place_bid` and `sell_player` stored procedures lock the auction session and team wallet rows during execution, preventing race conditions, negative token balances, duplicate player assignments, or stale bids.
- **Client Privilege Isolation**: Role checking is enforced in the database via `public.is_admin()` and RLS checks, never relying solely on frontend state.

---

## 📜 License
MIT License. Built for organizing configurable football tournaments and live player auctions.
