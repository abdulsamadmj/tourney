# Link previews: page metadata and Open Graph images (plan + contract)

Owner brief (2026-12-06): "proper metadata with OG images that works for every platform, for each page
in the system, dynamic (changes with context / tournament)."

## Why the server must do it
Link crawlers (WhatsApp, Facebook/Messenger/Instagram DMs, X, LinkedIn, Slack, Discord, Telegram,
iMessage, Google) do not run JavaScript. Today only `/api/*` and `/media/*` reach the Worker; every page
is the static `index.html` with one generic description. So the Worker must serve page HTML with the
right tags already in it.

## Constraints
- Workers Free: ~10 ms CPU per request. HTMLRewriter (streaming) + one cached D1 read is fine; drawing
  PNGs on the server (satori/resvg, canvas) is not.
- Private tournaments must not leak names, logos or players to crawlers: generic tags + `noindex`.
- Every platform: absolute https URLs, PNG/JPEG, 1200x630 (1.91:1), <= 300 KB (WhatsApp), with
  `og:image:width/height/type/alt`; `twitter:card=summary_large_image`.

## URL contract (shared by every work package)
| URL | Served by | What |
|---|---|---|
| `/og/site/<page>.png` | static file in `public/og/site/` (WP3) | site pages: `home`, `login`, `signup`, `dashboard`, `platform`, `legal`, `default` |
| `/og/t/<slug>/<kind>.png` | Worker (WP2) | per-tournament image; `kind` = `tournament` (public page and its sub-pages), `auction` (big screen / auction pages), `wrapped`, `replay`. Serves the stored R2 PNG if present, else falls back to `/og/site/default.png` content (200, short cache). |
| `/og/t/<slug>/<kind>.png?v=<hash>` | same | cache-busting: the meta tag always carries `?v=` = the stored image's content hash (or `0`), so platforms refetch after a change |

Stored images: R2 `og/<tournamentId>/<kind>.png`; their hashes in
`tournament_settings.extra_settings.og = { [kind]: { hash, inputs, at, type, summary? } }` (no migration).

### `extra_settings.og` entries (WP2 writes, WP1 reads; shared code: `src/lib/og/contract.ts`)
| field | what |
|---|---|
| `hash` | sha1 hex (40 chars) of the stored image bytes. The `?v=` of the image URL (the full hash; the server also accepts a prefix of 8+ chars). |
| `inputs` | a short hex **string**: the hash of what the card was drawn from (`src/lib/og/inputs.ts`). Opaque; only the admin's browser compares it. Not an object. |
| `at` | ISO time of the upload. |
| `type` | `png` or `jpeg` (the client falls back to JPEG q0.88 when the PNG is over 300 KB). Use it for `og:image:type` (`image/png` / `image/jpeg`); the URL keeps `.png`. |
| `summary` | `wrapped` only, optional: one line (<= 160 chars) for the page description, e.g. `Rahul Raj K to Switch FC for 540 · Switch FC spent 940`. Read it as `extra_settings.og.wrapped.summary`. |

The settings PATCH ignores any `og` key a client sends (server-owned); only the upload below writes it.

### Upload and serving (WP2)
- `PUT /api/tournaments/:id/og/:kind?inputs=<hex 8-64>[&summary=<text>]`: owner / co-admin; raw body
  `image/png` or `image/jpeg`, <= 400 KB, type sniffed from the bytes, dimensions read from the PNG
  IHDR / JPEG SOF and required to be exactly 1200x630. Stores R2 `og/<id>/<kind>.png`, merges the
  entry into `extra_settings.og` and answers `{ kind, entry, og }`. Rate: 30 new images per
  tournament per hour (an upload of the same bytes again only refreshes `inputs` / `at`).
- `GET /og/t/<slug>/<kind>.png[?v=]`: public tournament with a stored image: that image
  (`x-og-source: stored`); `Cache-Control: public, max-age=31536000, immutable` when `v` matches the
  stored hash, else `public, max-age=300`. Otherwise (no image, unknown slug, private or disabled
  tournament): the content of `/og/site/default.png` (`x-og-source: fallback`, `public, max-age=120`;
  a built-in plain 1200x630 PNG if that asset is missing). The edge keeps any copy at most 5 minutes,
  so a tournament made private stops serving its image from this Worker within minutes.

### Drawing and refreshing (WP2, client)
- Cards: `src/features/og/OgCard.tsx` + `og.css`, one template themed by the tournament theme's
  tokens (`data-theme` on the card), light per-theme accents; logos shown bare (max box, natural
  aspect), monograms only without a logo; important content inside the central ~1000x520.
  Preview: `/dev/og?kind=&theme=[&auction=before|live|after&logo=0&long=1&export=1]` (dev / demo builds).
- Render: `src/features/og/render.ts` mounts the card offscreen and reuses the Wrapped exporter
  (`slideToPng(node, 1200, 630)`, unchanged); PNG, JPEG q0.88 (then lower) above 300 KB.
- Input hash and staleness: `src/lib/og/inputs.ts` (`OG_TEMPLATE_VERSION` bump redraws everything).
- Auto-refresh: `src/features/og/refresh.ts` (one image at a time, idle time, visible tab, at most
  once per kind per minute, public tournaments only unless forced); triggers in
  `useOgAutoRefresh.ts`: entering / moving between admin pages (incl. the auction console), the
  name / logo / date / venue / theme / visibility changing, the auction status changing on the
  console (live, completed), the dashboard (public tournaments, once per 10 min), and Settings >
  Link previews > "Refresh link previews" (`OgPreviewsPanel.tsx`). Cloudflare backend only.

## Meta per route (WP1 resolver; tournament data from one D1 read by slug, edge-cached 60 s)
| Route | title | description | image |
|---|---|---|---|
| `/` | Tourney · Football tournaments and live player auctions | product line | site/home |
| `/login`, `/signup`, `/join`, `/invite`, `/recover` | Sign in · Tourney ... | short | site/login (invite: noindex) |
| `/dashboard`, `/new`, `/account` | ... · Tourney | short | site/dashboard, noindex |
| `/platform/*` | Platform · Tourney | | site/platform, noindex |
| `/privacy`, `/terms` | | | site/legal |
| `/t/:slug` | `<Tournament>` · Tourney | venue · date · N teams · status | t/<slug>/tournament |
| `/t/:slug/fixtures|standings|teams|teams/:id|matches/:id` | `<Section> · <Tournament>` (team / match names where cheap) | | t/<slug>/tournament |
| `/t/:slug/auction` | `Live auction · <Tournament>` (or "Auction results" when completed) | | t/<slug>/auction |
| `/t/:slug/wrapped` | `Auction Wrapped · <Tournament>` | top signing + biggest spender line (from the stored og inputs, no heavy query) | t/<slug>/wrapped |
| `/t/:slug/replay` | `Auction replay · <Tournament>` | | t/<slug>/replay |
| `/t/:slug/admin/*`, `/t/:slug/captain/*` | `<Section> · <Tournament>` | | t/<slug>/tournament, noindex |
| unknown / private tournament | Tourney | generic | site/default, noindex |

Plus on every page: `og:site_name=Tourney`, `og:type` (website), `og:url` (canonical, no query except
`?slide=` / `?t=` deep links stay off canonical), `link rel=canonical`, `twitter:*`, `theme-color` from the
tournament's theme, and on public tournament pages JSON-LD `SportsEvent`. The SPA also keeps
`document.title` and the tags in step on client-side navigation (`useDocumentMeta`).

### WP1 as built (worker/pages.ts, src/lib/seo/)
- Reads from `extra_settings.og`: `[kind].hash` (the `?v=`, `0` when missing or malformed),
  `[kind].type` (`jpeg` -> `og:image:type=image/jpeg`, else `image/png`), `wrapped.summary` (the Wrapped
  description; a generic line without it). `inputs` and `at` are not read.
- `run_worker_first`: `/api/*`, `/media/*`, `/og/*` except `!/og/site/*`, `/robots.txt`, `/sitemap.xml`,
  `/`, `/t/*`, `/login`, `/signup`, `/join`, `/invite`, `/recover`, `/dashboard`, `/new`, `/account`,
  `/platform`, `/platform/*`, `/privacy`, `/terms`. Static files (icons, manifest, `/og/site/*.png`,
  `/assets/*`) never run the Worker; a path with a file extension that does reach it is passed to the
  assets.
- noindex (meta robots + `X-Robots-Tag`): `/join`, `/invite`, `/recover`, `/dashboard`, `/new`,
  `/account`, `/platform/*`, admin and captain pages, private / disabled / unknown tournaments, unknown
  sub-pages. robots.txt disallows the same organiser / captain / platform / token paths and `/api/`.
- A public tournament with a logo gets it as favicon; titles and descriptions are clipped (90 / 200
  chars). Team and match pages say "Team" / "Match" (no extra read for their names).

## Work packages (parallel)
- **WP1 server meta:** `wrangler.jsonc` `run_worker_first` adds page routes (all non-asset paths:
  `/`, `/t/*`, `/login`, ... but never `/assets/*` or files with an extension), Worker HTML handler
  (ASSETS index.html + HTMLRewriter), pure resolver `src/lib/seo/meta.ts`, `robots.txt`,
  `sitemap.xml` (public tournaments), client `useDocumentMeta`, tests.
- **WP2 tournament OG images:** `/og/t/...` route, `PUT /api/tournaments/:id/og/:kind` (owner / co-admin,
  PNG <= 400 KB, sniffed, 1200x630), the 1200x630 OG card templates (themed with the tournament's theme:
  name, logo, date/venue; auction: "Live auction" / results; wrapped: top signing + biggest spender;
  replay), rendering in the browser with the Wrapped export pipeline generalised to any size, and the
  automatic refresh (an admin's browser regenerates a kind when its input hash changes: name, logo,
  theme, dates, auction status, wrapped stats), tests.
- **WP3 static site images:** the `public/og/site/*.png` set, made from HTML templates with headless
  Chrome (a script in `scripts/og/` so they can be remade), in the Tourney brand, each <= 300 KB, plus a
  PNG `apple-touch-icon` and web manifest icons if missing.
