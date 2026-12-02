# Supabase → Cloudflare migration

TinkerFootball's backend moves from Supabase (Postgres, RPCs, RLS, Realtime, Storage, Auth, an
edge function) to one Cloudflare Worker with D1, R2 and a Durable Object, following the DOSA
conventions (hand-rolled routing, raw SQL migrations, strict TypeScript, Durable Objects for
realtime). The React SPA and its UI are unchanged: only the data, auth and realtime plumbing
behind `dataService` and `AuthContext` changed.

The Supabase path is still in the code. `VITE_BACKEND` picks the backend at build time:

| `VITE_BACKEND` | Data / auth / realtime |
|---|---|
| `cloudflare` | Worker API (`/api/*`), D1, R2 (`/media/*`), AuctionRoom Durable Object WebSocket |
| `supabase` | Supabase, exactly as before |
| `demo` | offline localStorage demo store |
| unset | the old behaviour: Supabase when `VITE_SUPABASE_*` is set, otherwise the demo |

Deployment steps are in [DEPLOY.md](./DEPLOY.md).

## Architecture

```
browser (React SPA)
   │  fetch /api/*  (HttpOnly session cookie)        WebSocket /api/realtime/:tournament
   ▼                                                        │
Worker  worker/index.ts ──────── auth, validation, RLS-equivalent checks
   │  reads/writes                    │ auction commands (RPC)     │ upgrade
   ▼                                  ▼                            ▼
  D1 (tourney)  ◄──── AuctionRoom DO, one per tournament: serial command queue,
   ▲                   D1 batch writes, pushes a live snapshot ("auction") / "matches" updates
   │
  R2 (tourney-media) ◄── /api/media/:bucket uploads, /media/* reads (immutable, edge cached)
Static assets (dist/) served before the Worker runs; index.html is the SPA fallback.
```

## Inventory of Supabase touchpoints

| Supabase piece | Where it was used |
|---|---|
| `src/lib/supabase/client.ts` | client creation, `isSupabaseConfigured()` |
| `src/lib/supabase/dataService.ts` | every table read/write, 5 RPCs, Storage upload, 2 Realtime channels |
| `src/features/authentication/AuthContext.tsx` | `auth.getSession`, `onAuthStateChange`, `signInWithPassword`, `signOut`, profile + captain team lookups |
| `src/features/admin/CaptainProvisioningPage.tsx` | `supabase.functions.invoke('provision-captain')` |
| `src/lib/demo/auctionSimulator.ts` | "is demo mode" = Supabase not configured |
| `supabase/migrations/*_initial_schema.sql` | 15 tables, indexes, `tournament_standings_view` |
| `supabase/migrations/*_rpc_functions.sql`, `*_security_hardening.sql` | `place_bid`, `sell_player`, `mark_player_unsold`, `nominate_player`, `finalize_match` (hardening re-defines them; that version is what runs) |
| `supabase/migrations/*_rls_policies.sql`, `*_security_hardening.sql` | RLS, `is_admin()`, `is_captain_of()`, Realtime publication, `public_profiles` view |
| `supabase/storage_setup.sql` | buckets `player-photos`, `team-logos`, `tournament-assets` (public read, admin write, 5 MB, image types) |
| `supabase/functions/provision-captain` | admin-only captain account creation |
| `supabase/migrations/*_seed_data.sql`, `supabase/import_real_tournament.sql` | seed and the real tournament import (data lives in the Supabase project; the migration script copies it) |

## Mapping

### Tables → D1

`migrations/0001_schema.sql` recreates every table with the same names, columns, defaults,
CHECK constraints, unique constraints, foreign keys (with the same ON DELETE actions) and
indexes, as STRICT SQLite tables:

| Postgres | D1 / SQLite | Notes |
|---|---|---|
| `UUID` | `TEXT` | the Worker generates ids with `crypto.randomUUID()`; a UUID v4 SQL default remains for hand-written inserts |
| `TIMESTAMPTZ` | `TEXT` ISO-8601 UTC with ms | `strftime('%Y-%m-%dT%H:%M:%fZ','now')` default |
| `DATE` / `TIME` | `TEXT` `YYYY-MM-DD` / `HH:MM:SS` | |
| `BOOLEAN` | `INTEGER` 0/1 with CHECK | decoded to `true`/`false` by the Worker (`worker/schema.ts`) |
| `JSONB` | `TEXT` with `CHECK (json_valid(...))` | parsed by the Worker |
| enum CHECKs | same CHECKs | |
| `auth.users` | `auth_users` | email, PBKDF2 hash, `must_change_password`, `disabled` |
| `tournament_standings_view` | same view (SQLite CTE + UNION ALL) | identical rules: completed group matches, points from settings |
| `public_profiles` view | not needed | the bids endpoint returns only `id, display_name, avatar_url` of the bidder |

`0002_sessions.sql` adds `sessions` (SHA-256 of the cookie token, never the token) and
`login_attempts`. API payloads keep the Supabase shapes (`teams[].wallet`, `teams[].members[].player`,
`auction.current_player`, `matches[].events[].player`, `bids[].captain`, ...), so
`src/types/database.types.ts` is unchanged and still describes them.

### RPCs → Worker / Durable Object

| RPC | Replacement |
|---|---|
| `place_bid` | `POST /api/tournaments/:id/auction/bid` → AuctionRoom `command('bid')` |
| `sell_player` | `POST .../auction/sell` → AuctionRoom |
| `mark_player_unsold` | `POST .../auction/unsold` → AuctionRoom |
| `nominate_player` | `POST .../auction/nominate` → AuctionRoom |
| `auctions.status` update | `POST .../auction/status` → AuctionRoom (also serialised) |
| `finalize_match` | `POST /api/matches/:id/finalize` (D1 batch: result + knockout advancement) |

**Replacing `SELECT ... FOR UPDATE`.** Each tournament has one AuctionRoom Durable Object
(`AUCTION_ROOM.getByName(tournamentId)`). A Durable Object is single-threaded, but it does
interleave requests while one awaits D1, so the room keeps an explicit promise queue: a command
reads the state, validates it, and writes it before the next command starts. The write is one
`db.batch()`, which D1 runs as a single transaction. A bid's `UPDATE auctions` is additionally
guarded by `bid_count` (optimistic check) and the bid row is only inserted if that update
landed, so even an out-of-band writer cannot produce a double leader. CHECK constraints
(`spent_tokens <= allocated_tokens`, ...) still apply and roll the batch back.

The rules are pure functions in `worker/auction/rules.ts` and `worker/matches/rules.ts`, with
unit tests in `worker/__tests__/`.

#### Auction rules

The original `place_bid` (migration 001) and the hardened one (004) differ. The Worker uses
this union, which matches what the bidding consoles already enforce client-side:

- captain must captain the team; **admins may bid for any team** (the admin console's
  proxy-bid panel; allowed by 001, refused by 004; see open decisions);
- team in the tournament; settings and auction exist; auction `active`;
- player is the auction's current player and its `auction_players.status` is `in_ring` (001);
- the leading team cannot outbid itself;
- first bid ≥ max(starting price, `min_starting_bid`), later bids ≥ current + `bid_increment`
  (same formula as `minNextBid` in the console);
- wallet `allocated - spent ≥ amount`; squad size `< max_squad_size`;
- not enforced, as in 004: `max_players_per_team_auction` (001 had it; the UI never did).

`sell_player`: admin only, player in the ring, a leading bid, and the winner can still pay;
deducts tokens, writes the ledger row, upserts the squad member (`ON CONFLICT ... DO UPDATE`),
marks the catalogue row sold and clears the ring, in one batch.
`mark_player_unsold`: admin only; now also requires the player to be in the ring.
`nominate_player`: admin only; the player must be in the catalogue and not sold; starting bid
defaults to `min_starting_bid`, then 50. A different player left `in_ring` is put back to
`upcoming` (the RPC left it stuck).

Error messages keep the demo store's wording where the UI shows them
("Insufficient tokens. Available: X, Bid: Y", "Your team already holds the highest bid").
Status codes: 401 signed out, 403 not allowed, 404 missing, 409 state conflict (outbid, not in
ring, paused), 422 business rule (tokens, squad full).

### Other writes

| dataService method | Endpoint | Behaviour notes |
|---|---|---|
| `updateTournament` / `updateTournamentSettings` | `PATCH /api/tournaments/:id[/settings]` | admin; whitelisted, type-checked columns; read-only keys in the payload (id, timestamps) are ignored |
| `createTeam` / `updateTeam` / `deleteTeam` | `/api/teams` | create also makes the wallet (budget from settings) and an `initial_allocation` ledger row |
| `createPlayer` / `updatePlayer` / `deletePlayer` | `/api/players` | auction-pool players join the catalogue at the end; deleting the player in the ring is refused |
| `uploadPlayerPhoto` | `POST /api/media/player-photos` | see R2 |
| `createMatch` | `POST /api/matches` | |
| `generateSequentialFixtures` | `POST /api/tournaments/:id/fixtures/generate` | **now persisted** (the Supabase path only wrote to the local demo store); also writes Group A/B rows so standings show groups; refused while any match is live or completed |
| `updateMatchStatus` | `PATCH /api/matches/:id/status` | going live stamps `started_at` (as the demo did) |
| `updateMatchScore` | `PATCH /api/matches/:id/score` | |
| `addMatchEvent` | `POST /api/matches/:id/events` | inserts the event **and updates the score** in one batch (goal / penalty goal for the team, own goal for the other side), as the scorer UI promises; the Supabase path never updated the score |
| `finalizeMatch` | `POST /api/matches/:id/finalize` | |
| captain provisioning | `POST /api/admin/captains` | see Auth |

### RLS → handler checks

| Policy (after hardening) | Worker |
|---|---|
| tournaments readable if `is_public` or admin | `visibleTournament()` guards every per-tournament read |
| teams, players, members, auction, catalogue, matches, events, groups, standings: public read | public GET endpoints |
| admins write everything | `requireAdmin()` on every write |
| captains update their own team, not `captain_user_id` / `tournament_id` | `PATCH /api/teams/:id` lets a captain change name, colours and logo of their own team only |
| profiles: self or admin; public sees name and avatar | `/api/auth/me` returns your own profile; `/api/captains` is admin only; bids expose only `id, display_name, avatar_url` |
| token_transactions: own captain or admin | no read endpoint (the UI never read them) |
| **team_wallets: own captain or admin** | **public read** (see below) |
| **bids: own team, admin, or sold players** | **public read** (see below) |
| bids insert by captain or admin | AuctionRoom rules |

Wallets and live bids are public in the Cloudflare backend on purpose: the public `/auction`
stage renders every team's purse and the bid ladder, and under the hardened RLS those rendered
empty for spectators. Purses are derivable from public sale prices anyway, and bids are called
out loud in the room. If you want the hardened behaviour back, it is a filter in
`worker/db/queries.ts` (`listTeams`, `listBids`); see open decisions in DEPLOY.md.

### Realtime → Durable Object WebSockets

Supabase channels (`postgres_changes` on auctions, bids, auction_players; matches,
match_events) only triggered a refetch. The Cloudflare backend keeps that contract, and for
the auction it also ships the data so the refetch is free:

- `GET /api/realtime/:tournamentId?topics=auction,matches` upgrades to a WebSocket on the
  tournament's AuctionRoom (hibernation API, so idle sockets cost nothing; `ping`/`pong`
  heartbeats are auto-answered without waking the object).
- Every successful auction command broadcasts `{type:"update", topic:"auction", epoch, seq,
  snapshot}`: the room builds the live snapshot (tournament, settings, auction, catalogue,
  teams, last 30 bids; the REST shapes) once and sends it to every socket. The browser serves
  its reload from it (`src/lib/cloudflare/liveCache.ts`) instead of five requests per viewer,
  which keeps a 100-viewer auction inside the Workers Free limits (FREE_TIER.md). Public
  tournaments only; otherwise, or if the build fails, a plain notification. Match, team,
  player and settings writes call the room's `notify()` with the right topic.
- `src/lib/cloudflare/realtime.ts` shares one socket per tournament per tab, reconnects with
  1 s → 30 s jittered backoff, reconnects on `online`/tab focus, and after a reconnect fires
  every subscriber once so missed updates resync. Bursts are coalesced (40 ms).
- The socket upgrade is authorised like the REST reads (`visibleTournament`), and snapshots
  contain only what the public auction endpoints return.

### Storage → R2

| Supabase Storage | R2 |
|---|---|
| buckets `player-photos`, `team-logos`, `tournament-assets` | one bucket `tourney-media`, keys prefixed `<bucket>/` |
| public read | `GET /media/<key>`: `Cache-Control: public, max-age=31536000, immutable`, ETag/304, edge cache (Cache API, custom domains only), `nosniff`, a sandboxing CSP (so a migrated SVG cannot run script) |
| admin write, 5 MB, jpeg/png/webp (+svg) | `POST /api/media/:bucket?tournament_id=`: admin only, 5 MB, jpeg/png/webp checked by declared type **and magic bytes**; SVG uploads are no longer accepted |
| `getPublicUrl()` | returns `${MEDIA_PUBLIC_BASE}/<key>` (default `/media/...`, a same-origin, domain-independent URL) |

The browser still resizes and re-encodes to WebP/JPEG (600 px, q 0.82) before upload
(`src/lib/media/compress.ts`, shared by both backends). Keys are
`<bucket>/<tournament>/<timestamp>-<random>.<ext>` and never reused, so URLs are stable and
cache forever. To serve media from an R2 custom domain instead, set `MEDIA_PUBLIC_BASE` (see
DEPLOY.md); existing `/media/...` values keep working through the Worker.

### Auth → Worker auth

| Supabase Auth | Worker |
|---|---|
| email + password (admins) | `POST /api/auth/login`; PBKDF2-HMAC-SHA256, 20,000 iterations by default (~4 ms CPU, inside the Workers Free 10 ms; `PASSWORD_HASH_ITERATIONS`, max 100,000), 16-byte salt, stored as `pbkdf2_sha256$iter$salt$hash`; a hash at another cost is re-hashed on the next sign-in |
| — (captains) | **invite links** `https://<host>/invite#<token>`: 32-byte base64url token in the URL fragment, SHA-256 stored in `invites` (0003), reusable until revoked or expired (30 days); the SPA posts it to `POST /api/auth/invite`, which sets a 30-day session tied to the invite (`sessions.invite_id`), so revoking or regenerating the link signs those devices out. Admin: `/api/admin/captains` (list, create, regenerate, revoke), `/api/admin/invites/regenerate`; CLI `npm run cf:invite` |
| JWT in localStorage, auto refresh | random 256-bit token in a `tf_session` cookie: `HttpOnly; Secure; SameSite=Strict; Path=/`, 14-day lifetime (`SESSION_TTL_DAYS`); D1 stores only its SHA-256 |
| `getSession` / `onAuthStateChange` | `GET /api/auth/me` on load (200 with nulls when signed out) |
| `signOut` | `POST /api/auth/logout` deletes the session row |
| — | `POST /api/auth/password` (change password; signs out other sessions). No UI yet. |
| roles from `profiles.role` | same; loaded with the session |
| edge function `provision-captain` | `POST /api/admin/captains {team_id, display_name, email?}`: captain account without a password, assigned to a team that has no captain, returns the invite link (once) |
| first admin via dashboard / SQL | `scripts/cf-create-user.ts` (see DEPLOY.md) |

Hardening: failed sign-ins are throttled (8 per email, 30 per IP, per 15 min); unknown emails
take as long as wrong passwords (a dummy hash is verified); state-changing requests from
another origin are refused (`Origin` / `Sec-Fetch-Site` check, on top of SameSite=Strict); the
API sends no CORS headers (same-origin only); a daily cron deletes expired sessions.

## Data migration

`scripts/migrate-supabase-to-cloudflare.ts` (runbook in DEPLOY.md):

1. exports every public table (PostgREST with the service-role key, paginated; or `psql` with a
   connection string) plus Auth users and the Storage object list;
2. **passwords cannot be exported** through the Auth API, so every user with a profile gets a
   new 20-character temporary password, hashed with PBKDF2 and flagged `must_change_password`;
   the passwords go to `credentials.csv` (mode 600) for the admin to hand out;
3. drops or nulls dangling foreign keys (reported), encodes values for SQLite;
4. rewrites Supabase Storage URLs in `photo_url`, `logo_url`, `banner_url`, `avatar_url`
   (`…/storage/v1/object/public/<bucket>/<path>` → `/media/<bucket>/<path>`);
5. downloads every object of the three buckets and anything a URL references;
6. writes `data.sql` (no BEGIN/COMMIT, `PRAGMA defer_foreign_keys`), `report.json`, and with
   `--apply` runs `wrangler d1 execute` and `wrangler r2 object put` for you.

`--source demo` runs the same pipeline on the offline demo seed; that is how `seed/demo.sql`
is built. `scripts/rehearsal/mock-supabase.ts` imitates the Supabase endpoints so the
`--source supabase` path can be rehearsed end to end without credentials.

## Decisions

- **One Durable Object per tournament** for auction writes and fan-out; D1 stays the source of
  truth (the DO keeps no auction state of its own, so it can be evicted or moved freely).
- **Snapshots over the socket for the auction**, notifications for matches: the existing
  `useLiveAuction` diffing works unchanged (it reads through dataService, which answers from
  the pushed snapshot), and request volume no longer grows with viewers × changes.
- **Hand-rolled email + password auth** instead of better-auth: the app needs two roles,
  admin-created accounts, no sign-up and no email verification: a few hundred lines on WebCrypto and D1, no dependency.
- **Media through the Worker** (`/media/*`) by default: same origin, no extra DNS, and the
  stored URLs do not depend on a domain. An R2 custom domain is an option.
- **React SPA kept** (DOSA prefers vanilla TS): rewriting the UI was out of scope.
- **Supabase path kept** behind `VITE_BACKEND` for rollback.

## Risks

- **CPU on Workers Free.** Resolved: PBKDF2 defaults to 20,000 iterations (~4 ms) and only
  admins use passwords; captains use invite links (one SHA-256).
- **Region.** D1 has one primary; every auction command does D1 round trips from the DO. Create
  D1 near the venue (`--location apac` for India) so the DO, which starts near its first user,
  and D1 are close. Locally a burst of 30 simultaneous bids completed in < 100 ms each.
- **Behaviour differences** listed above (public wallets and bids, admin proxy bids, persisted
  fixture generation, score updates on goal events, nominate resetting a stranded player).
- **Fresh start**: production starts empty (0004_fresh_start.sql); the Supabase data copy
  below is not part of the launch.
- **Writes during cutover** to Supabase after the export are lost; freeze writes (see DEPLOY.md).
- **Static asset limit** of 25 MiB per file: resolved, the narrator's 21.6 MB ONNX runtime
  wasm loads from jsDelivr (pinned) and is not deployed.
