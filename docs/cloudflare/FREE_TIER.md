# Running on the Cloudflare free plan

The app (Worker `tourney`, D1 `tourney`, R2 `tourney-media`, Durable Object `AuctionRoom`)
and the public demo (`tourney-demo`, static assets only) are built to run on **Workers Free**
with no paid feature, as a **multi-tenant platform**: many organisers, each with their own
tournaments, sharing one free account. Limits below are Cloudflare's published free-plan limits
(December 2026).

Contents: [What we rely on](#what-we-rely-on) · [The shared account budget](#the-shared-account-budget-100000-requests-a-day) ·
[Per-tenant limits](#per-tenant-limits) · [Serving images](#serving-images-direct-from-buckets) ·
[CPU and the better-auth decision](#cpu-numbers-and-the-better-auth-decision) ·
[Live updates](#live-updates-push-not-poll) · [Expected usage](#expected-usage-one-auction-9-captains--admin-100-spectators) ·
[If you outgrow it](#if-you-outgrow-it)

## What we rely on

| Product | Free limit | How the app stays inside it |
|---|---|---|
| Workers requests | 100,000 / day **per account, shared by every tenant** (then error 1027 until midnight UTC) | Static assets (the SPA, 3D models, `/samples/*.csv`) are served before the Worker and are free and unmetered. Only `/api/*` and `/media/*` run the Worker. Auction screens get each change **pushed** over the WebSocket (below) instead of refetching. Images in a tenant's own bucket are served from the bucket, not through the Worker (below). At most 4 auctions may be live at once. |
| Workers CPU | **10 ms per request** | Password sign-in and sign-up each do one PBKDF2 at 20,000 iterations. **Production cpuTime (2026-12-03): sign-in 8–11 ms, sign-up 12 ms**, right at the limit with no 1102 errors seen so far; Google sign-in callback 3–5 ms. The auth engine is hand-rolled because better-auth measured 44-57 ms on first use (below). Captains sign in with invite links: one SHA-256. Sessions are read with one SQL query, no auth code. Google sign-in costs one outbound fetch. Every other request is a D1 query or two. CSV imports validate ≤ 500 rows in JS (< 2 ms) and write with a handful of statements. |
| Workers subrequests | 50 / request | No request makes more than a few (D1 batches, one DO call, one R2 call). |
| Worker size | far below the limit | 217 KiB, 52.7 KiB gzipped at the auth-platform gate (`wrangler deploy --dry-run`; re-run it, bring-your-own storage added `aws4fetch`, about 2.5 kB). better-auth is not bundled while the hand-rolled engine is in use. |
| Static assets | 20,000 files per version, 25 MiB per file | 69 files; largest 2.2 MB. The narrator's 21.6 MB onnxruntime wasm is not deployed: it loads from jsDelivr, pinned to the installed `@huggingface/transformers` version. |
| Cron Triggers | 5 per account | 1 (daily at 03:17 UTC: expired sessions of both kinds, old sign-in attempts, rate events older than 2 days, expired invites, used or expired email tokens, expired OAuth state, platform audit rows older than 365 days; then logs platform totals). |
| D1 | 10 databases, 500 MB each, 5 GB total; **5 M rows read / day, 100 k rows written / day**; 50 queries per invocation (a `db.batch()` counts as one); 100 bound parameters per statement | One database, a few MB. Imports insert through `json_each(?)` (one parameter per table) in one batch. Live snapshots are built once per change, not once per viewer. Memberships and platform settings come with the session in one query. Rate limits are D1 counters (`rate_events`): one COUNT and one INSERT per guarded request, so a sign-up writes about 6 rows. The audit log adds one row per platform action. |
| Durable Objects | **SQLite-backed classes only**; 100,000 requests / day; 13,000 GB-s duration / day; incoming WebSocket messages billed 20:1, outgoing free | `AuctionRoom` is declared with `new_sqlite_classes` (migration `v1`). It keeps no storage and sets **no alarms**: with no traffic it hibernates and costs nothing. Sockets use the hibernation API and `setWebSocketAutoResponse` for heartbeats, so idle viewers do not wake it. |
| R2 | 10 GB-month storage, 1 M Class A (writes) and 10 M Class B (reads) per month, free egress | Photos are ~30–60 KB WebP (compressed in the browser). Media URLs are immutable, so each browser fetches a photo once. Per tournament: 100 MB and 600 files; platform-wide: 8 GB (`GLOBAL_MEDIA_CAP_BYTES`, headroom under 10 GB). Tournaments that bring their own bucket use none of it. |
| Turnstile | Free: unlimited challenges, 20 widgets, 10 hostnames each | One widget for sign-up. Verifying a token is one `fetch`, no CPU to speak of. |
| Workers Logs | 200,000 log events / day, 3-day retention | `observability.enabled` with 100% sampling: about one event per API request plus one line per auction command. |

Not used (paid-only or unnecessary): Queues, Logpush, Workers Paid CPU limits, Smart Placement,
Analytics Engine, KV, Images, Email (no sending domain, so no verification or reset emails: the
platform admin resets passwords), the Workers Rate Limiting binding (windows of 10 or 60 s only,
counted per location: the D1 counters are exact and global). Nothing in `wrangler.jsonc` requires a paid plan;
`wrangler deploy --dry-run` lists only D1, R2, the Durable Object and one var block.

## The shared account budget: 100,000 requests a day

Every tenant shares **one** account, so one meter limits the whole platform: 100,000 Worker
requests a day. Past it the Worker answers error 1027 to **everyone** until midnight UTC.

| Fact | Number |
|---|---|
| One full auction day (9 captains, ~100 spectators) | ≈ 13,000 requests (13%), 6% of D1 reads, 4% of Durable Object requests (estimate below) |
| Full-size auctions the account fits in one day | about 5 (7 on paper) |
| `max_live_auctions` (console setting, default **4**, range 1-8) | Caps auctions `active` and updated in the last 6 hours, platform-wide, so the ceiling cannot be reached by accident. 409 `platform_busy` when full. |
| Private tournaments | Get no pushed snapshot, so each viewer costs more requests. The tournament wizard defaults to public. |
| What else spends requests | Every page load of every tenant (about 7 API calls each), sign-ins and sign-ups, uploads, and `/media/*` reads that are not served from a bucket (next section). |

Levers when the budget is tight, cheapest first (all in [PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md)):
lower **Live auctions at once**, **Pause sign-ups**, disable an abusive tournament, push tenants to
bring their own storage ([BYO_STORAGE.md](./BYO_STORAGE.md)), or move to Workers Paid.

## Per-tenant limits

Constants in `worker/limits.ts` and `src/lib/tournament/limits.ts`. The three marked **console**
can be changed at `/platform/settings` without a deploy; the rest need a code change.

| Limit | Value | Enforced when |
|---|---|---|
| Owned tournaments per account | 3 (**console**, 1-20) | Create tournament, accept a transfer |
| Tournaments created per user per day | 5 | Create tournament |
| Teams per tournament | 32 | Settings, create team, team import |
| Players per tournament | 400 | Create player, player import |
| Co-admins per tournament (besides the owner) | 5 | Create and accept an invite |
| Open co-admin invites; invites created per user per day | 5; 20 | Create invite (links are single use, 7 days) |
| Memberships per account | 20 | Accept an invite |
| Platform media per tournament | 100 MB and 600 files | Upload to platform R2 (403 `quota_media`) |
| Platform media, all tenants | 8 GB | Upload (R2 free is 10 GB) |
| One upload | 1 MB, JPEG/PNG/WebP, magic bytes checked, `Content-Length` required, streamed (never buffered) | Upload (the browser has already resized: photos 1600 px at most 450 KB, logos 1024 px at most 300 KB) |
| Files tracked in an own bucket | 5,000 per tournament | Upload to an own bucket |
| Capped fallback while an own bucket is down | 1-100 MB, default 25 MB | Opt-in, per tournament |
| Live auctions at once, platform-wide | 4 (**console**, 1-8) | Auction `status: active` |
| Sign-ups per IP | 3 per hour, 10 per day | Sign-up, and Google sign-up |
| Sign-ups platform-wide | 200 per day (**console**, 0-1000; 0 pauses) | Sign-up, and Google sign-up |
| Google sign-in starts per IP | 20 per hour | `POST /api/auth/google/start` |
| Failed password sign-ins | 8 per email and 30 per IP per 15 minutes | Login |
| Storage settings | 20 saves, 10 tests (5 for "Other S3-compatible"), 200 copy calls per tournament per hour | Storage routes (always on) |

Rate limits are always on in production; `RATE_LIMITS=off` is honoured only on localhost.

## Serving images direct from buckets

The 100,000 requests are the scarce resource, **not** storage (R2 gives 10 GB free, photos are
tens of KB). A page with 30 thumbnails costs 31 requests if every image runs through the Worker, so
about 3,200 such views a day would use the whole account across all tenants. Measured on production
(2026-12-03): `/media/*` responses on `workers.dev` **are** edge-cached (`cf-cache-status: HIT`,
`immutable`), so repeat views from the same region do not reach the Worker. The flip side: a deleted
file can stay reachable from the edge cache, and `workers.dev` has no purge. So:

| Where the file lives | What the browser requests | Worker requests |
|---|---|---|
| Tenant bucket, **public** (connection test step 5 passed) | New uploads: the bucket's own URL, straight from the provider | **0** |
| Same bucket, file copied from platform R2 | Its old `/media/<key>` URL, which the Worker answers with a 302 to the bucket (cached 1 day) | 1 per browser per day, no bytes |
| Tenant bucket, **private** | `/media/<key>` → 302 to a presigned URL signed at the start of the hour and valid 3 hours (identical for everyone in that hour, so browsers cache it) | 1 per image per browser per hour, no bytes |
| Provider that can do neither | Worker streams the object | 1 per view, plus the bytes |
| Platform R2 (default) | `/media/<key>`, immutable for a year | 1 per image per browser (the first view), then the browser cache; custom domains add an edge cache |

Uploads are rare (a 32-squad tournament has about 640 photos) and always go through the Worker, which
checks the bytes first: one request per photo, and no CORS setup for the organiser. Details and the
security model: [BYO_STORAGE.md](./BYO_STORAGE.md). The CPU cost of a proxied upload to a bucket
(SigV4 signing, AES-GCM open of the credentials, magic-byte check) is **not measured** on a real Free
isolate yet: check `cpuTime` after the first real connection.

### Upload CPU (streamed bodies, 1 MB cap)

Uploads are streamed, never buffered (`worker/routes/media.ts`): everything that can be refused
from the headers (Content-Length missing or over 1 MB, type, quota, the bucket's credentials) is
refused before the body is read; then only the first chunk is read for the magic bytes and the
rest is piped natively (`FixedLengthStream`) into R2 or the bucket's `fetch`. G0 method (V8
profiler on the isolate, `wrangler dev --local`, medians in ms, 20 warm runs, 10 cold isolates):

| Upload | Platform R2, warm | Platform R2, cold | Own bucket (fake S3), warm | Own bucket, cold |
|---|---|---|---|---|
| 100 KB | 6.7 | n/a | 8.1 | n/a |
| 450 KB | 13.5 | 12.4 | 17.2 | 21.8 |
| 1 MB | 27.4 | 9.6 (28.1 with "(program)") | 33.7 | 14.2 (39.4 with "(program)") |

Calibration in the same isolate (1 MB, no auth or D1): a Worker that does nothing but
`MEDIA.put(key, request.body)` measures 3.7 ms median, the streamed peek-and-pipe 3.0 ms, reading
the body with `arrayBuffer()` first 26.9 ms. The upload route adds a block of about 27 ms per MB
that the profiler files under random JavaScript frames (13.7 ms in a two-line getter) or under
"(program)", and that also shows in the bare `put(request.body)` route's p90 (35 ms). A 30 ms
`setTimeout` before the put reads as about 31 ms of CPU. This method therefore counts local
body ingestion and some waits, and over-states CPU for uploads. **Not confirmed:** `cpuTime` of a
real upload on a Free isolate; check Workers Logs after the first production uploads, and lower
`DEFAULT_MAX_UPLOAD_BYTES` (packages/storage/src/upload.ts) if 1102 errors appear.

## CPU numbers and the better-auth decision

Workers Free gives **10 ms of CPU per request** (waiting on D1 or fetch does not count). Plan
phase 2 wanted `better-auth` for Google sign-in, linking and impersonation, so the CPU was measured
before building on it (gate G0, workerd via `wrangler dev --local`, V8 CPU profiler, 20 runs per cell,
medians in ms; profiler overhead is included, so compare columns rather than reading them against the
limit). "Cold" = first auth request in a fresh isolate.

| Request | Before phase 2 | better-auth 1.7.29 (lazy) | better-auth (module scope) | **Hand-rolled (live)** |
|---|---|---|---|---|
| Sign-in, cold | 8.4 | 49.4 | 17.8 | **8.8** |
| Sign-up, cold | 8.0 | 52.1 | 19.6 | **9.1** |
| `/me` refresh, cold | n/a | 43.9 | 12.3 | **5.6** |
| Google callback, cold | n/a | 56.8 | 25.4 | **8.6** |
| Sign-in, warm | 6.6 | 8.2 | n/a | **6.4** |
| Google callback, warm | n/a | 9.8 | n/a | **5.0** |
| Plain authorised read, warm | 2.4 | 2.6 | n/a | **2.3** |

**Decision.** better-auth **failed** the gate: 44-57 ms on first use in an isolate (18-25 ms even with
module-scope construction) against 10 ms. The live engine is hand-rolled
(`worker/auth/handRolled.ts`, same tables and cookie format, no dependency) and sits within about
1 ms of the old code, cold and warm. better-auth is kept **dormant** in `worker/auth/betterAuth.ts`
behind a one-line `ENGINE` switch in `worker/auth/engine.ts`: on the **Workers Paid** plan (CPU
limit 30 s) change that line to use it; schema, routes and SPA do not change. It is not in the Worker
bundle while the switch points at the hand-rolled engine (the package stays in `package.json`).
Design: [AUTH_PLATFORM.md](../design/AUTH_PLATFORM.md) section 7.

**Not confirmed:** `cpuTime` and error 1102 on a real Free isolate (read Workers Logs after the first
production sign-ins), and Cloudflare's CPU speed against the measuring Mac.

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
| CPU per request | sign-in 8–11 ms, sign-up 12 ms (production); everything else median 2 ms, p90 4 ms | 10 ms | Watch Workers Logs for error 1102 on auth routes |
| Durable Object requests | 420 commands + ~100 notifies + ~330 socket connects + heartbeats (110 × 1 per 25 s × 4 h ÷ 20 ≈ 3,200) → **≈ 4,000** | 100,000 | 4% |
| DO duration | awake only while handling a command or push (≈ 420 × < 0.5 s × 128 MB) → **< 30 GB-s** | 13,000 GB-s | < 1% |
| D1 rows read | snapshots 420 × ~400 ≈ 170,000; initial loads 330 × ~400 ≈ 130,000; sessions and admin ≈ 20,000 → **≈ 320,000** | 5,000,000 | 6% |
| D1 rows written | ~4 per bid/sale + imports (≈ 100) → **≈ 2,000** | 100,000 | 2% |
| R2 | ~100 photo uploads (Class A), ~6,600 reads (Class B), ~5 MB stored | 1 M / 10 M per month, 10 GB | < 1% |
| Workers Logs events | ≈ 15,000 | 200,000 | 8% |

Head room is roughly 7× on the tightest meter (Worker requests), for **one** auction; several tenants
share it (see "The shared account budget"). Things that would eat it:
many more spectators reloading constantly, or a custom domain without the edge cache for
`/media/*` (on a custom domain the Cache API serves repeat photo requests; on workers.dev
each first view of a photo per browser is a Worker request plus an R2 read, as counted above).

## If you outgrow it

Workers Paid ($5/month) raises requests to 10 M/month included, CPU to 30 s, D1 to 25 B rows
read/month. Nothing in the code has to change; optionally raise `PASSWORD_HASH_ITERATIONS` to
100000 (existing hashes are upgraded on their next sign-in) and `max_live_auctions` in the console,
or switch the auth engine to better-auth (one line, see above).
