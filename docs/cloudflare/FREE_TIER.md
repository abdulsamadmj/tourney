# Running on the Cloudflare free plan

The app (Worker `tourney`, D1 `tourney`, R2 `tourney-media`, Durable Object `AuctionRoom`)
and the public demo (`tourney-demo`, static assets only) are built to run on **Workers Free**
with no paid feature. Limits below are Cloudflare's published free-plan limits (December 2026).

## What we rely on

| Product | Free limit | How the app stays inside it |
|---|---|---|
| Workers requests | 100,000 / day (then error 1027 until midnight UTC) | Static assets (the SPA, 3D models, `/samples/*.csv`) are served before the Worker and are free and unmetered. Only `/api/*` and `/media/*` run the Worker. Auction screens get each change **pushed** over the WebSocket (below) instead of refetching. |
| Workers CPU | **10 ms per request** | Admin sign-in is the only PBKDF2: 20,000 iterations ≈ 4 ms (measured; test in `worker/__tests__/platform.test.ts`). Captains sign in with invite links: one SHA-256. Every other request is a D1 query or two. CSV imports validate ≤ 500 rows in JS (< 2 ms) and write with a handful of statements. |
| Workers subrequests | 50 / request | No request makes more than a few (D1 batches, one DO call, one R2 call). |
| Worker size | far below the limit | ~30 KB gzipped (`wrangler deploy --dry-run`). |
| Static assets | 20,000 files per version, 25 MiB per file | 69 files; largest 2.2 MB. The narrator's 21.6 MB onnxruntime wasm is not deployed: it loads from jsDelivr, pinned to the installed `@huggingface/transformers` version. |
| Cron Triggers | 5 per account | 1 (daily cleanup: expired sessions, old sign-in attempts, invites expired/revoked > 90 days). |
| D1 | 10 databases, 500 MB each, 5 GB total; **5 M rows read / day, 100 k rows written / day**; 50 queries per invocation (a `db.batch()` counts as one); 100 bound parameters per statement | One database, a few MB. Imports insert through `json_each(?)` (one parameter per table) in one batch. Live snapshots are built once per change, not once per viewer. |
| Durable Objects | **SQLite-backed classes only**; 100,000 requests / day; 13,000 GB-s duration / day; incoming WebSocket messages billed 20:1, outgoing free | `AuctionRoom` is declared with `new_sqlite_classes` (migration `v1`). It keeps no storage and sets **no alarms**: with no traffic it hibernates and costs nothing. Sockets use the hibernation API and `setWebSocketAutoResponse` for heartbeats, so idle viewers do not wake it. |
| R2 | 10 GB-month storage, 1 M Class A (writes) and 10 M Class B (reads) per month, free egress | Photos are ~30–60 KB WebP (compressed in the browser). Media URLs are immutable, so each browser fetches a photo once. |
| Workers Logs | 200,000 log events / day, 3-day retention | `observability.enabled` with 100% sampling: about one event per API request plus one line per auction command. |

Not used (paid-only or unnecessary): Queues, Logpush, Workers Paid CPU limits, Smart Placement,
Analytics Engine, KV, Images, Email. Nothing in `wrangler.jsonc` requires a paid plan;
`wrangler deploy --dry-run` lists only D1, R2, the Durable Object and one var block.

## Live updates: push, not poll

Every auction change (bid, sale, nomination, status, and team/player edits) makes the
`AuctionRoom` build one **live snapshot** (tournament, settings, auction, catalogue, teams with
wallets and squads, last 30 bids: the same shapes as the REST endpoints) and send it to every
connected auction screen. Browsers answer their reload from that snapshot
(`src/lib/cloudflare/liveCache.ts`), so a change costs one D1 read of ~400 rows in total
instead of five requests and ~400 rows **per viewer**. Snapshots are only pushed for public
tournaments; a tab that writes, or whose socket drops, goes back to the API until the next push.

Without this, 110 viewers × ~420 changes × 5 requests ≈ 230,000 requests and ~18 M D1 rows
read for one auction: over the daily free limits in the middle of the auction.

## Expected usage: one auction, 9 captains + admin, ~100 spectators

Assumptions: 9 teams, ~60 players in the pool, ~5 bids per player, so ~420 auction commands
over 3–4 hours; 110 browsers on `/auction` or the captain console, each reloading 2–3 times;
the admin works the console and a few admin pages.

| Meter | Estimate for the day | Free limit | Share |
|---|---|---|---|
| Worker requests | page loads 110 × 3 × ~7 API calls ≈ 2,300; photos ≈ 60 × 110 ≈ 6,600 (once per browser); auction commands 420; bidders' own refreshes ≈ 2,000; admin ≈ 2,000 → **≈ 13,000** | 100,000 | 13% |
| CPU per request | ≤ 4 ms (admin sign-in), typically < 1 ms | 10 ms | — |
| Durable Object requests | 420 commands + ~100 notifies + ~330 socket connects + heartbeats (110 × 1 per 25 s × 4 h ÷ 20 ≈ 3,200) → **≈ 4,000** | 100,000 | 4% |
| DO duration | awake only while handling a command or push (≈ 420 × < 0.5 s × 128 MB) → **< 30 GB-s** | 13,000 GB-s | < 1% |
| D1 rows read | snapshots 420 × ~400 ≈ 170,000; initial loads 330 × ~400 ≈ 130,000; sessions and admin ≈ 20,000 → **≈ 320,000** | 5,000,000 | 6% |
| D1 rows written | ~4 per bid/sale + imports (≈ 100) → **≈ 2,000** | 100,000 | 2% |
| R2 | ~100 photo uploads (Class A), ~6,600 reads (Class B), ~5 MB stored | 1 M / 10 M per month, 10 GB | < 1% |
| Workers Logs events | ≈ 15,000 | 200,000 | 8% |

Head room is roughly 7× on the tightest meter (Worker requests). Things that would eat it:
many more spectators reloading constantly, or a custom domain without the edge cache for
`/media/*` (on a custom domain the Cache API serves repeat photo requests; on workers.dev
each first view of a photo per browser is a Worker request plus an R2 read, as counted above).

## If you outgrow it

Workers Paid ($5/month) raises requests to 10 M/month included, CPU to 30 s, D1 to 25 B rows
read/month. Nothing in the code changes; optionally raise `PASSWORD_HASH_ITERATIONS` to
100000 (existing admin hashes are upgraded on their next sign-in).
