# Deploying TinkerFootball to Cloudflare

Exact runbook for the Cloudflare backend (design and mapping: [MIGRATION.md](./MIGRATION.md)).
Nothing below has been run against a Cloudflare account yet: everything remote starts after
step 1. All commands run from the repository root on the `feat/cloudflare-backend` branch.

Resource names used throughout (change them in `wrangler.jsonc` and the npm scripts together
if you pick others): Worker `tinkerfootball`, D1 `tinkerfootball`, R2 `tinkerfootball-media`.

## 0. Prerequisites

```sh
node --version          # 22.18+ (scripts are TypeScript run directly by Node; 24 tested)
npm ci
cp .dev.vars.example .dev.vars   # local Worker vars; also stops wrangler reading .env.local
npm run cf:check        # types, typecheck, tests, Cloudflare build, wrangler deploy --dry-run
```

## 1. Log in

```sh
npx wrangler login      # opens the browser; pick the account that will own the app
npx wrangler whoami     # note the account id
```

For CI instead: create an API token (My Profile → API Tokens → "Edit Cloudflare Workers"
template, plus D1 Edit and R2 Edit) and export `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`. (The Cloudflare API MCP can create the same resources if you prefer.)

## 2. Create D1 and R2

```sh
# Put the primary near the venue: apac for India, weur for Europe, enam/wnam for North America.
npx wrangler d1 create tinkerfootball --location apac
npx wrangler r2 bucket create tinkerfootball-media --location apac
```

Copy the `database_id` printed by `d1 create` into `wrangler.jsonc`
(`d1_databases[0].database_id`, replacing `00000000-0000-0000-0000-000000000000`), then:

```sh
npm run cf:types        # regenerates worker-configuration.d.ts (commit it)
```

## 3. Apply the schema remotely

```sh
npm run db:migrate      # = wrangler d1 migrations apply tinkerfootball --remote
npx wrangler d1 execute tinkerfootball --remote --command "SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name"
```

Do **not** apply `seed/demo.sql` to production; it wipes and replaces the tournament tables.

## 4. Secrets and settings

The Worker needs **no secrets**: sessions are random tokens stored hashed in D1 and passwords
are PBKDF2 hashes. Non-secret settings are `vars` in `wrangler.jsonc`:

| var | default | meaning |
|---|---|---|
| `MEDIA_PUBLIC_BASE` | `/media` | prefix for new media URLs (step 9) |
| `SESSION_TTL_DAYS` | `14` | session lifetime |
| `PASSWORD_HASH_ITERATIONS` | `100000` | PBKDF2 cost for new passwords (see Limits) |

The migration credentials (`SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`) are only exported in
your shell for step 6; never `wrangler secret put` them and never commit them. If a secret is
ever added later: `npx wrangler secret put NAME`, and add it to `.dev.vars` (gitignored) for
local dev (`.dev.vars.example` lists the names).

## 5. Build and deploy

```sh
npm run cf:deploy       # = VITE_BACKEND=cloudflare vite build && wrangler deploy
```

Always deploy with `cf:deploy`: `wrangler deploy` alone uploads whatever is in `dist/`, and a
plain `npm run build` there is the Supabase/demo SPA. The first deploy also creates the
`AuctionRoom` Durable Object class (migration tag `v1`) and the daily cleanup cron. Wrangler
prints the URL, `https://tinkerfootball.<your-subdomain>.workers.dev`.

Smoke test (empty database until step 6 or 7):

```sh
curl -s https://tinkerfootball.<sub>.workers.dev/api/auth/me      # {"user":null,...}
curl -s https://tinkerfootball.<sub>.workers.dev/api/tournament    # 404 until data exists
```

## 6. Migrate the data from Supabase

Freeze writes first: no auction, scoring or admin edits in the Supabase app from now until the
Cloudflare app is live (anything written to Supabase after the export is not copied).

Option A, Supabase API (recommended):

```sh
export SUPABASE_URL=https://<project-ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=<service_role key: Project Settings → API>   # secret

npm run cf:migrate -- --dry-run          # export + transform only
# read .migration/supabase/report.json (counts, rewritten URLs, warnings)
# and skim .migration/supabase/data.sql

npm run cf:migrate -- --apply --remote   # downloads storage, writes D1, uploads to R2
```

Option B, Postgres connection string (needs `psql`; Storage objects are still downloaded over
`SUPABASE_URL`):

```sh
export DATABASE_URL='postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres'
export SUPABASE_URL=https://<project-ref>.supabase.co
npm run cf:migrate -- --source psql --dry-run
npm run cf:migrate -- --source psql --apply --remote
```

What it does: every table, Auth users with a profile, all objects in `player-photos`,
`team-logos` and `tournament-assets`; Supabase Storage URLs become `/media/<bucket>/<path>`
(`--media-base` to choose another prefix). Re-running into a non-empty database fails on
duplicate ids; add `--wipe` to replace the imported tables (it deletes them first).

Passwords: Supabase does not export password hashes through its API, so **every migrated
account gets a new temporary password**, listed in `.migration/supabase/credentials.csv`
(email, role, password; file mode 600, gitignored). Hand each captain and admin their password
privately, then delete the file. Accounts are flagged `must_change_password`; the API to change
it exists (`POST /api/auth/password`) but there is no screen for it yet, so captains keep the
temporary password until one is added (open decision 4). A forgotten password is reset with
step 7's `--reset-password`.

Verify:

```sh
npx wrangler d1 execute tinkerfootball --remote --command "SELECT (SELECT COUNT(*) FROM teams) teams, (SELECT COUNT(*) FROM players) players, (SELECT COUNT(*) FROM matches) matches, (SELECT COUNT(*) FROM auth_users) users"
npx wrangler r2 object get tinkerfootball-media/<a key from report.json> --remote --file /tmp/check.webp
```

Rehearse locally first (no credentials, no account): the mock serves the demo seed through
the same endpoints.

```sh
node scripts/rehearsal/mock-supabase.ts 8799 &
npx wrangler d1 migrations apply tinkerfootball --local --persist-to .wrangler/rehearsal
SUPABASE_URL=http://localhost:8799 SUPABASE_SERVICE_ROLE_KEY=mock \
  npm run cf:migrate -- --out .migration/rehearsal --apply --local --persist-to .wrangler/rehearsal
npx wrangler dev --port 8788 --persist-to .wrangler/rehearsal   # sign in with a credentials.csv password
```

## 7. First admin (and other accounts)

Migrated admins are in `credentials.csv`. To create the first admin on a fresh database, or an
extra one:

```sh
TF_PASSWORD='choose-a-long-password' npm run cf:user -- --email you@example.com --name "Your Name" --role admin --remote
```

Without `TF_PASSWORD` a random password is generated and printed once. Other uses:

```sh
npm run cf:user -- --email cap@example.com --name "Cap" --role captain --team <team-id> --remote
TF_PASSWORD='new-password' npm run cf:user -- --email you@example.com --reset-password --remote
```

The script hashes locally and sends only the hash to D1. Captains are normally created from the
app instead: Admin → Captains (temporary password shown once).

## 8. Check the live app

1. Open `/login`, sign in as admin, open `/admin`.
2. Open `/auction` in another window, `/captain/auction` as a captain on a phone.
3. Nominate, bid from two captains, sell: the stage and consoles update without reloads.
4. Upload a player photo (Admin → Players → Edit): the URL is `/media/player-photos/...`.
5. `npx wrangler tail` shows structured logs (`auction_command`, errors); the dashboard has the
   same under Workers → tinkerfootball → Logs (observability is on, 100% sampling).

## 9. Custom domain

Workers → tinkerfootball → Settings → Domains & Routes → Add → Custom domain (the zone must be
on Cloudflare), or in `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "auction.example.com", "custom_domain": true }]
```

then `npm run cf:deploy`. Cookies are host-only, so sessions do not carry over between the
workers.dev URL and the custom domain (sign in again). The edge cache for `/media/*` (Cache API)
only works on a custom domain; on workers.dev every image is read from R2 (still fine).

Optional, media on its own domain: R2 → tinkerfootball-media → Settings → Custom domains →
`media.example.com`, then set `"MEDIA_PUBLIC_BASE": "https://media.example.com"` and deploy.
New uploads get absolute URLs on that domain; existing `/media/...` URLs keep working through
the Worker. (The r2.dev public URL is rate-limited and meant for development only.)

## 10. Rollback

The Supabase path is untouched and selected at build time.

- **Before cutover / during the freeze**: nothing to undo; keep using the Supabase app.
- **After cutover**: redeploy the previous frontend (Vercel, `vercel.json` is still there) with
  `VITE_BACKEND=supabase` (or unset) and the old `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.
  Data written in D1 after cutover is not in Supabase: export what matters first, for example
  `npx wrangler d1 export tinkerfootball --remote --output d1-backup.sql`, and re-enter the
  auction results in Supabase. Keep the Supabase project (paused writes, not deleted) for at
  least one tournament after cutover.
- **Bad Worker deploy**: `npx wrangler rollback` (or Deployments → pick a version → Rollback).
- **Bad data change**: D1 Time Travel restores to any minute in the last 30 days (7 on Free):
  `npx wrangler d1 time-travel info tinkerfootball` then
  `npx wrangler d1 time-travel restore tinkerfootball --timestamp <ISO time>`.
- **Pointing a domain back**: remove the Worker custom domain and restore the old DNS record.

## Limits and things that could bite

| Limit | Status here |
|---|---|
| **Static asset size: 25 MiB per file** | largest is the narrator's `ort-wasm-simd-threaded.jsep-*.wasm` at 21.6 MB: fits with 3.4 MB to spare. A bigger onnxruntime build would not; then host it in R2 and point onnxruntime's `wasmPaths` at it. |
| Static asset count: 20,000 (Free) / 100,000 (Paid) per version | 68 files |
| Worker bundle: 3 MB (Free) / 10 MB (Paid) gzipped | ~22 KB gzipped |
| **CPU per request: 10 ms on Workers Free** | PBKDF2 at 100k iterations costs ~15–20 ms, so sign-in and password changes can fail on Free (error 1102). Use Workers Paid ($5/month, 30 s CPU), or set `PASSWORD_HASH_ITERATIONS` lower (min 10000; weaker hashes, only for new passwords). Everything else is well under 10 ms. |
| Requests: 100,000/day on Free | a full auction day is far below this; each WebSocket message counts at a 20:1 discount on DOs |
| Durable Objects on Free | SQLite-backed classes only: this app uses `new_sqlite_classes` |
| D1: 500 MB/database and 5M reads/day (Free); 10 GB (Paid) | tiny dataset |
| D1 / DO placement | one D1 primary; create it near the venue (step 2). The AuctionRoom is placed near its first user. |
| R2 Free: 10 GB, 1M writes / 10M reads per month | photos are ~50 KB WebP |
| Upload size | 5 MB per image (the browser compresses to ~600 px first) |
| WebSockets | blocked by some corporate proxies; the app still works, it just stops updating live until reload |
| Narrator model | the voice model itself is downloaded by the browser from Hugging Face at runtime, not from Cloudflare |

## Local development

```sh
npm run db:migrate:local && npm run db:seed:local          # local D1 with the demo tournament
TF_PASSWORD='admin-pass' npm run cf:user -- --email admin@local.test --name Admin   # local admin
npm run cf:build && npm run cf:dev                          # http://localhost:8787 (API + SPA)
# or, for hot reload: npm run cf:dev in one terminal and
VITE_BACKEND=cloudflare npm run dev                         # Vite proxies /api and /media to :8787
npm run db:reset:local                                      # back to a clean seed
```

## Optional: deploy from GitHub Actions

```yaml
name: deploy
on: { push: { branches: [main] }, workflow_dispatch: {} }
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npm run typecheck && npm test
      - run: npx wrangler d1 migrations apply tinkerfootball --remote
        env: { CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}', CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}' }
      - run: npm run cf:deploy
        env: { CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}', CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}' }
```

## Open decisions for the owner

1. **Auth approach**: hand-rolled email + password with cookie sessions (built), or better-auth
   (DOSA's "full accounts" tier: adds email verification and resets via the Send Email
   binding). The built one has no self sign-up, no email reset and no change-password screen.
2. **Domain**: workers.dev to start, or a custom domain now (step 9); media through the Worker
   (default) or an R2 custom domain.
3. **Migration credentials**: service-role key (option A) or a database connection string
   (option B). With option B the bcrypt hashes in `auth.users` are readable, so a later change
   could keep everyone's existing password (verify bcrypt on first sign-in, then rehash with
   PBKDF2) instead of issuing temporary passwords. Not built: bcrypt is slow on Workers.
4. **Password change screen** for captains with temporary passwords (API exists).
5. **Visibility**: wallets and live bids are public (the stage shows them); restore the
   hardened RLS behaviour (own captain + admin only) if purses should be private.
6. **Admin proxy bids**: allowed (the admin console has the panel); the hardened RPC refused them.
7. **Plan**: Workers Paid is recommended because of the PBKDF2 CPU cost.
