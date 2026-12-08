# Tourney: agent instructions

Football tournament app: live player auction, randomiser and squad reveal, then the tournament
itself (live group and knockout draws, fixtures, referee-run live matches, lineups, players,
standings, Road to the Final). React + Vite + Tailwind frontend; Cloudflare Worker backend with
D1 (database), R2 (media), Durable Objects (`AuctionRoom` live room, `OgRenderer`) and Browser
Run (link-preview images). A "demo" backend runs the whole app in the browser
(`src/lib/supabase/dataService.ts`).

Design docs live in `docs/design/` (start with `TOURNAMENT_FORMAT.md`, `MATCHDAY.md`,
`ROUNDS_AND_REVEAL.md`, `MALAYALAM_COMMENTARY.md`).

## Deploying: pushes to `main` go to production

- Production deploys through **Cloudflare Workers Builds**. The trigger "Deploy tourney (main)"
  builds every push to `main` on Cloudflare (`npm run cf:build`, then `npx wrangler deploy`).
  Nothing is built or deployed from a laptop. Pushes to any other branch do not deploy.
- Never push to `main` (or deploy any other way) without the owner's explicit go-ahead in the
  current conversation ("push", "push and deploy").
- **Before pushing to `main`**, run everything on the exact commit and only push when all green:
  - `npm run typecheck`
  - `npm test`
  - `npm run test:api` (set free ports: `API_PORT`, `API_INSPECTOR_PORT`, `API_GOOGLE_PORT`)
  - the FULL end-to-end suite: `npm run -s e2e` with free ports
    (`E2E_WORKER_PORT`, `E2E_INSPECTOR_PORT`, `E2E_DEMO_PORT`, `E2E_GOOGLE_PORT`, `E2E_S3_PORT`).
    It needs `playwright-core` installed outside the repo; point `PLAYWRIGHT_CORE` at it.
    Chrome itself comes from the machine.
- Pushes are fast-forwards; no force-pushes to `main`.
- After a deploy, check the live site (`https://tourney.samadmj4.workers.dev`): home, a public
  tournament page, `/t/<slug>/live`, and any API the change touched.

## Database migrations are NOT automatic

- Migrations are `migrations/NNNN_name.sql`, numbered in order. Before adding one, check the
  latest number on `main` and in production (`SELECT name FROM d1_migrations ORDER BY id`). Other
  branches may have taken numbers: renumber yours to come after them.
- Keep migrations additive and safe on a live database with data.
- Production migrations need the owner's explicit approval. Then, **before** pushing the code that
  needs them:
  1. take a D1 Time Travel bookmark (`GET .../d1/database/<id>/time_travel/bookmark`),
  2. apply each migration (comment lines stripped) and insert its name into `d1_migrations`,
  3. verify: the new tables and columns exist, `PRAGMA foreign_key_check` is empty.
- Applied in production so far: 0001–0019 (2026-12-09).

## Owner rules for screens

- Team logos are shown bare: never inside a circle, box or ring; max width/height only, with a
  monogram fallback when there is no logo.
- No player ratings or stats on the auction screens (match stats in the player module are fine).
- Uncluttered, mobile friendly. The admin-selected theme applies on every screen and device; all
  8 themes (deadline-day, matchday-press, hammer, kit-launch, solari, pit-wall, tinker,
  home-colours) need their version of a new big-screen visual or a good shared fallback.

## Safety

- Never print or commit secrets, phone numbers, or sign-in / invite links.
- Ports 8000, 8081, 4321 and 5432 belong to the owner: never bind or kill them. Stop only
  processes you started, by PID.
- Malayalam commentary in Shaiju Damodaran's voice: only lines from the reviewed phrasebook are
  ever rendered in his voice; the reference recordings are never committed to git. See
  `docs/design/MALAYALAM_COMMENTARY.md`.

## Repository

GitHub: `abdulsamadmj/tourney` (renamed from `tinkerspaceFootball`; the old URL redirects).

## This branch: `feat/ml-matchday`

Malayalam commentary for the tournament dashboard (draws, fixtures, match day, champions), rendered
on the owner's Windows laptop GPU. Start with `docs/handoff/MALAYALAM_MATCHDAY.md`: the goal, the
owner's decisions, the work list, the render kit and the estimates. Merge into `main` only when the
owner says so (a push to `main` deploys).
