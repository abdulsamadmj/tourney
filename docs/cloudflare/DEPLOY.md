# Deploying to Cloudflare (fresh start, free plan)

Exact runbook for a **fresh** production launch: an empty tournament, no data copied from
Supabase. Design: [MIGRATION.md](./MIGRATION.md). Free-plan limits and expected usage:
[FREE_TIER.md](./FREE_TIER.md). CSV column rules: [BULK_IMPORT.md](./BULK_IMPORT.md).

| Resource | Name | Notes |
|---|---|---|
| Worker (app + API) | `tourney` | `wrangler.jsonc` → https://tourney.samadmj4.workers.dev |
| D1 database | `tourney` | id `aff6a331-9515-423e-803f-fc2e2d332c77`, APAC (already created) |
| R2 bucket | `tourney-media` | APAC (already created) |
| Durable Object | `AuctionRoom` | SQLite-backed (`new_sqlite_classes`), created by the first deploy |
| Worker (public demo) | `tourney-demo` | `wrangler.demo.jsonc`, static assets only → https://tourney-demo.samadmj4.workers.dev |

Account id `41a4ec479abec7959c5e7004ef851e5e` is set in both wrangler configs. Everything runs
from the repository root.

## 0. Prerequisites and local check

```sh
node --version          # 22.18+ (scripts are TypeScript run directly by Node; 24 tested)
npm ci
cp .dev.vars.example .dev.vars   # stops wrangler reading the Vite .env.local into the Worker
npm run cf:check        # types, typecheck, tests, both builds, both `wrangler deploy --dry-run`
```

## 1. Log in

```sh
npx wrangler login
npx wrangler whoami     # must show account 41a4ec479abec7959c5e7004ef851e5e
```

(CI: an API token with Workers Scripts Edit, D1 Edit and R2 Edit, exported as
`CLOUDFLARE_API_TOKEN`; the account id comes from the config.)

## 2. D1 and R2 (already done)

The database and bucket exist. For the record, they were created with:

```sh
npx wrangler d1 create tourney --location apac
npx wrangler r2 bucket create tourney-media --location apac
```

and the database id is in `wrangler.jsonc`. Check:

```sh
npx wrangler d1 info tourney
npx wrangler r2 bucket info tourney-media
```

## 3. Apply the schema (creates the empty tournament)

```sh
npm run db:migrate      # = wrangler d1 migrations apply tourney --remote
```

Applies, in order: `0001_schema.sql` (tables), `0002_sessions.sql` (sessions, sign-in
throttle), `0003_invites.sql` (captain invite links), `0004_fresh_start.sql` (one tournament
"Tourney Cup 2026", default settings, a pending auction; no teams, players or matches).
Verify:

```sh
npx wrangler d1 execute tourney --remote --command "SELECT t.name, t.slug, t.status, s.token_budget_per_team, a.status AS auction FROM tournaments t JOIN tournament_settings s ON s.tournament_id = t.id JOIN auctions a ON a.tournament_id = t.id"
```

One row: `Tourney Cup 2026 | tourney-cup-2026 | registration | 1000 | pending`.
**Never** apply `seed/demo.sql` remotely: it replaces the tournament with demo data.

## 4. Deploy the app Worker

```sh
npm run cf:deploy       # = VITE_BACKEND=cloudflare vite build && wrangler deploy
```

Always use `cf:deploy` (a plain `npm run build` produces the offline demo SPA). The first
deploy creates the `AuctionRoom` class (migration tag `v1`) and the daily cleanup cron.
No secrets are needed: sessions and invite links are random tokens stored as SHA-256 hashes,
passwords are PBKDF2 hashes. Settings are `vars` in `wrangler.jsonc`:

| var | value | meaning |
|---|---|---|
| `MEDIA_PUBLIC_BASE` | `/media` | prefix for new media URLs |
| `SESSION_TTL_DAYS` | `14` | admin session lifetime (invite-link sessions: 30 days) |
| `PASSWORD_HASH_ITERATIONS` | `20000` | PBKDF2 cost for admin passwords, ~4 ms CPU (Free plan limit is 10 ms). Stored in each hash; a changed value re-hashes on the next sign-in |

Smoke test:

```sh
curl -s https://tourney.samadmj4.workers.dev/api/auth/me        # {"user":null,"profile":null,"captainTeam":null}
curl -s https://tourney.samadmj4.workers.dev/api/tournament     # {"tournament":{"name":"Tourney Cup 2026",...},"settings":{...}}
curl -sI https://tourney.samadmj4.workers.dev/samples/teams.csv # 200
```

## 5. First admin

```sh
TF_PASSWORD='choose-a-long-password' npm run cf:user -- --email you@example.com --name "Your Name" --role admin --remote
```

The password is hashed locally (20,000 PBKDF2 iterations) and only the hash goes to D1.
Without `TF_PASSWORD` a random password is generated and printed once. Forgotten password:
`TF_PASSWORD='new-one' npm run cf:user -- --email you@example.com --reset-password --remote`.

## 6. Set up the tournament (in the app)

1. https://tourney.samadmj4.workers.dev/login → sign in → `/admin`.
2. **Settings**: name, venue, date, budget, squad sizes, bid increment.
3. **Teams → Import CSV** with `teams.csv` (sample: "Download sample CSV"). Rows with
   `captain_name` create the captain and an invite link: press **Download invite links CSV**
   right after the import (links are shown once).
4. **Players → Import CSV** with `players.csv`; then **Upload photos** (files named after the
   player or their number).
5. **Captains**: create captains one by one instead (name, optional email, team) with Copy /
   Share / QR code; Regenerate or Revoke a link; Export invite links CSV.
6. Send each captain their link `https://tourney.samadmj4.workers.dev/invite#<token>`. It signs
   them in for 30 days on each device they open it on and lands on `/captain/auction`.

From a terminal instead of the app:

```sh
npm run cf:invite -- --team <short-code-or-id> --name "Captain Name" [--email cap@example.com] --remote
npm run cf:invite -- --team <short-code-or-id> --regenerate --remote   # new link, old one stops working
npm run cf:invite -- --team <short-code-or-id> --revoke --remote
```

## 7. Deploy the public demo

```sh
npm run demo:deploy     # = npm run build:demo && wrangler deploy -c wrangler.demo.jsonc
```

`build:demo` builds with `VITE_BACKEND=demo VITE_PUBLIC_DEMO=true` into `dist-demo/`. The demo
has no backend and no bindings: every visitor gets their own simulated tournament in their
browser. Role switching works there (`/login` role buttons, `?as=admin|captain|spectator`,
`/captain/auction?as=captain&team=<slug>`), `/auction` starts the autopilot by itself (until
someone switches it off in the dock, or `?autopilot=0`) and shows a small "Demo" badge.
Share https://tourney-demo.samadmj4.workers.dev/auction.

## 8. Check the live app

1. Sign in as admin, open `/admin/auction`; `/auction` on a big screen; a captain opens their
   invite link on a phone.
2. Nominate, bid from two captains, sell: stage and consoles update without reloads (the room
   pushes a snapshot to every screen).
3. Revoke a test captain's link on Captains: their phone is signed out and the link shows
   "This invite link was turned off".
4. `npx wrangler tail tourney` shows structured logs (`auction_command`, `cleanup`, errors);
   the dashboard has them under Workers → tourney → Logs.

## 9. Custom domain (optional)

Workers → tourney → Settings → Domains & Routes → Add → Custom domain (zone on Cloudflare), or
in `wrangler.jsonc`: `"routes": [{ "pattern": "auction.example.com", "custom_domain": true }]`,
then `npm run cf:deploy`. Invite links use the host the admin creates them on, so create (or
regenerate) them on the final domain; sessions do not carry over between hosts. On a custom
domain the edge cache also serves repeat `/media/*` requests.

## 10. Rollback

- **Bad Worker deploy**: `npx wrangler rollback` (or Deployments → pick a version → Rollback);
  the same for the demo with `-c wrangler.demo.jsonc`.
- **Bad data change**: D1 Time Travel (7 days on Free):
  `npx wrangler d1 time-travel info tourney`, then
  `npx wrangler d1 time-travel restore tourney --timestamp <ISO time>`.
- **Backup before the auction**: `npx wrangler d1 export tourney --remote --output tourney-backup.sql`.
- The Supabase app (Vercel, `vercel.json`) is untouched and can be redeployed with
  `VITE_BACKEND=supabase` if needed; it does not have the Cloudflare data.

## Limits

See [FREE_TIER.md](./FREE_TIER.md). Short version: one auction with 9 captains and ~100
spectators uses ~13% of the daily Workers Free requests and ~6% of the D1 read allowance;
the largest static file is 2.2 MB (the narrator's 21.6 MB onnxruntime wasm loads from
jsDelivr, pinned to the installed `@huggingface/transformers` version); admin sign-in is the
only PBKDF2 (~4 ms CPU).

## Local development

```sh
npm run db:migrate:local                                    # empty "Tourney Cup 2026"
npm run db:seed:local                                       # optional: demo tournament instead
TF_PASSWORD='admin-pass' npm run cf:user -- --email admin@local.test --name Admin
npm run cf:build && npm run cf:dev                          # http://localhost:8787
npm run cf:invite -- --team <slug> --name "Cap"             # prints http://localhost:8787/invite#...
VITE_BACKEND=cloudflare npm run dev                         # hot reload; proxies /api and /media to :8787
npm run build:demo && npx wrangler dev -c wrangler.demo.jsonc   # the public demo locally
npm run db:reset:local                                      # back to migrations + demo seed
```

`--persist-to <dir>` works on `wrangler dev`, `d1 migrations apply`, `cf:user` and `cf:invite`
for an isolated local state.

## Not part of this launch: copying Supabase data

`npm run cf:migrate` (`scripts/migrate-supabase-to-cloudflare.ts`) still exports a Supabase
project into D1/R2 (see MIGRATION.md "Data migration"); it is not used for the fresh start.
If ever used, run it before inviting captains, with `--wipe`, and note that migrated accounts
get temporary passwords rather than invite links.

## Optional: deploy from GitHub Actions

```yaml
name: deploy
on: { push: { branches: [main] }, workflow_dispatch: {} }
jobs:
  deploy:
    runs-on: ubuntu-latest
    env: { CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}' }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npm run typecheck && npm test
      - run: npx wrangler d1 migrations apply tourney --remote
      - run: npm run cf:deploy
      - run: npm run demo:deploy
```

## Open decisions for the owner

1. **Domain**: workers.dev to start, or a custom domain before sending invite links (links
   carry the host they were created on).
2. **Visibility**: wallets and live bids are public (the stage shows them; snapshots are pushed
   to every viewer). Restricting them would also mean dropping the snapshot push.
3. **Admin proxy bids**: allowed (the admin console has the panel).
4. **Plan**: Free is enough for one auction day (FREE_TIER.md). Workers Paid ($5/month) adds
   head room and allows `PASSWORD_HASH_ITERATIONS=100000`.
