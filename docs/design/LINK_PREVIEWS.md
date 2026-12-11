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
  PNGs in the Worker itself (satori/resvg, canvas) is not. The images are drawn by Cloudflare Browser
  Run instead (a headless Chrome the Worker drives; waiting on it is wall time, not CPU): see
  "Server rendering" below.
- Private tournaments must not leak names, logos or players to crawlers: generic tags + `noindex`.
- Every platform: absolute https URLs, PNG/JPEG, 1200x630 (1.91:1), <= 300 KB (WhatsApp), with
  `og:image:width/height/type/alt`; `twitter:card=summary_large_image`.

## URL contract (shared by every work package)
| URL | Served by | What |
|---|---|---|
| `/og/site/<page>.png` | static file in `public/og/site/` (WP3) | site pages: `home`, `login`, `signup`, `dashboard`, `platform`, `legal`, `default` |
| `/og/t/<slug>/<kind>.png` | Worker | per-tournament image; `kind` = `tournament` (public page and its sub-pages), `auction` (big screen / auction pages), `wrapped`, `replay`. The stored image when it shows the current data, else drawn now (Browser Run) and stored; the fallback `/og/site/default.png` content when that fails or the tournament is private (200, short cache). |
| `/og/t/<slug>/<kind>.png?v=<hash>` | same | cache-busting: the meta tag always carries `?v=` = the **input hash** the server computes from what the card shows (`src/lib/og/inputs.ts`), so platforms refetch whenever the content changes |
| `/og/card/<slug>/<kind>` | Worker | the card page itself (HTML, noindex, public tournaments only): what Browser Run screenshots |

Stored images: R2 `og/<tournamentId>/<kind>.png` (custom metadata `inputs` = the input hash it was drawn
from); a copy of the metadata in `tournament_settings.extra_settings.og = { [kind]: { hash, inputs, at, type,
summary? } }` (no migration).

### `extra_settings.og` entries (WP2 writes, WP1 reads; shared code: `src/lib/og/contract.ts`)
| field | what |
|---|---|
| `hash` | sha1 hex (40 chars) of the stored image bytes (the ETag). |
| `inputs` | 16 hex chars: the input hash the image was drawn from (`src/lib/og/inputs.ts`), i.e. the `?v=` it answers immutably (the server also accepts a prefix of 8+ chars). |
| `at` | ISO time of the render (or of an upload). |
| `type` | `png` or `jpeg` (JPEG q88, then 80 / 70, when the PNG is over 300 KB). The pages use it for `og:image:type` when `inputs` is the current hash; the URL keeps `.png`. |
| `summary` | `wrapped` only: the description line at render time. The pages compute the line from the data instead. |

The settings PATCH ignores any `og` key a client sends (server-owned); only the renderer (and the old
upload) write it.

### Upload and serving (WP2, before server rendering; serving is replaced below, the upload is kept)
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

### Drawing and refreshing (WP2, client; replaced by "Server rendering")
The in-browser drawing below never produced an image on production (no admin visit drew one) and was
removed: `render.ts`, `useOgAutoRefresh.ts` and the upload calls are gone; `OgCard.tsx` stays as the
in-app preview. Kept for the record:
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
| `/t/:slug/draws|stats|players/:id` | `Draws` / `Stats` / `Player · <Tournament>` | | t/<slug>/tournament |
| `/t/:slug/me`, `/t/:slug/referee/*` | `Your player page` / `Referee · <Tournament>` | | t/<slug>/tournament, noindex |
| `/t/:slug/wrapped` | `Auction Wrapped · <Tournament>` | top signing + biggest spender line (computed from the auction by the server, worker/og/facts.ts) | t/<slug>/wrapped |
| `/t/:slug/replay` | `Auction replay · <Tournament>` | | t/<slug>/replay |
| `/t/:slug/admin/*`, `/t/:slug/captain/*` | `<Section> · <Tournament>` | | t/<slug>/tournament, noindex |
| unknown / private tournament | Tourney | generic | site/default, noindex |

Plus on every page: `og:site_name=Tourney`, `og:type` (website), `og:url` (canonical, no query except
`?slide=` / `?t=` deep links stay off canonical), `link rel=canonical`, `twitter:*`, `theme-color` from the
tournament's theme, and on public tournament pages JSON-LD `SportsEvent`. The SPA also keeps
`document.title` and the tags in step on client-side navigation (`useDocumentMeta`).

### WP1 as built (worker/pages.ts, src/lib/seo/)
- Since server rendering: the `?v=` of each image is the input hash computed from D1 on the request
  (`worker/og/facts.ts`), `og:image:type` comes from `extra_settings.og[kind].type` when its `inputs`
  is that hash (else `image/png`), and the Wrapped description is computed from the auction.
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
- Per sport (`tournaments.sport`, src/lib/sport/sport.ts): the words and sections come from
  `wordsOf` / `featuresOf` (badminton: "N entries", the JSON-LD `sport`, no squads or auction in the
  copy). Without the player auction feature `/live` uses the tournament card, and the auction,
  wrapped and replay images serve the tournament card (`ogKindApplies`). The tournament card's kicker
  and chips follow the sport ("Badminton tournament", "Fixtures · Draws · Live courts"). The sport is
  in the input hash only when it is not football, so football hashes did not change and badminton
  cards first drawn as football are redrawn.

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

## Server rendering (as built, 2026-12-06)

Owner: "you added meta images but they are not dynamic; they should be." On production no image had
ever been drawn (`extra_settings.og` empty everywhere, every `/og/t/...` answered `x-og-source:
fallback`): drawing in an admin's browser was too fragile. Now the server draws them, automatically.

### Pieces
| Piece | File | What |
|---|---|---|
| Facts | `worker/og/facts.ts` | One D1 batch per tournament (row, theme, auction, counts, teams) plus, for the auction / wrapped / replay kinds once the auction has a bid or sale, the Wrapped batch (`loadWrappedStats`, `src/lib/auction/wrapped.ts`). Gives `OgCardData` and per kind the effective kind and the input hash. |
| Input hash | `src/lib/og/inputs.ts` | `ogInputsHash(kind, data)`: name, logo, date, venue, theme, `OG_TEMPLATE_VERSION` (2), and per kind: team count; team names / badges / colours + auction state (+ sold count and spend once over); top signing (name, photo, price, club) + biggest spender + totals; replay totals. Nothing else (a description edit or an inactive team does not redraw). `ogEffectiveKind`: wrapped / replay show the tournament card until the auction has data (no separate image). |
| Card page | `src/lib/og/cardHtml.ts`, `worker/og/card.ts` | The card as a standalone HTML page: same markup and class names as `OgCard.tsx`, styled by the same `og.css` (bundled as a Text module, `wrangler.jsonc` `rules`) and the theme tokens copied in `src/lib/og/themeTokens.ts` (a unit test keeps them equal to each `theme.css` and the fonts to each experience's meta). Logos bare with a hidden monogram for load errors; long names fitted by an inline FitText; the page sets `window.__ogReady` once the web fonts and images have loaded (6 s cap). Served at `/og/card/<slug>/<kind>` (noindex, CSP). |
| Renderer | `worker/og/renderer.ts` (Durable Object `OgRenderer`, one instance) | Draws with `@cloudflare/puppeteer` 2.0.1 over the `BROWSER` binding: `page.setContent(html, { waitUntil: 'load' })`, wait for `__ogReady`, screenshot 1200x630 PNG (JPEG 88/80/70 when over 300 KB), check the size with the sniffer, store R2 + `extra_settings.og`. Being one object it is the lock: identical renders (tournament, kind, hash) share one promise; every render uses one browser at a time (one tab per card). |
| Rules | `worker/og/policy.ts` | Budget shares, launch interval, de-duplication, cron bound, failure classes (unit-tested). |
| Routes | `worker/routes/og.ts`, `worker/og/prewarm.ts`, `worker/pages.ts` | Serving, card page, status / refresh, pre-warm; the page tags' `?v=` is the input hash. |

### Browser use (Workers Free: 10 min/day, 3 concurrent, 1 new browser per 20 s, 60 s idle)
- One browser at a time. Before launching, an open session of ours without a client
  (`puppeteer.sessions()`) is connected to instead; else `puppeteer.limits()` / our own clock says when
  a launch is allowed (20 s interval): a background render waits for it, a crawler's request does not
  wait past its deadline. After the last tab the browser stays open 1.5 s (crawlers fetch several
  images at once), then `browser.close()`; an alarm batch closes it as soon as it is done.
- Daily budget kept in the Durable Object (session open to close, per UTC day). Each purpose may
  start a render only below its share of the 10 minutes: crawler requests 90 %, manual refresh 80 %,
  pre-warm 70 %, cron 50 %. A 429 "time limit exceeded" stops launches until 00:00 UTC or for an
  hour, whichever is first.
- Measured with the local Browser Run (miniflare's Chrome): a card takes 1.4-1.6 s in a warm browser,
  plus 2-2.5 s to start a browser. Expect on Browser Run about 2 s per card plus about 2 s per
  session start: one image about 4-5 s of browser time with the linger, a tournament's four kinds
  (three distinct images before any sale, since wrapped / replay reuse the tournament card) about
  8-10 s in one session.
- Per day: a typical day (a few edits, a few shares, an auction) is 20-60 renders, about 1-3 minutes.
  The worst case is capped by the shares: the cron can never spend more than 5 minutes, background
  work never more than 7, and crawlers stop at 9.

### When images are drawn
1. **On request.** `GET /og/t/<slug>/<kind>.png?v=` with no stored image for the current hash: the
   Worker builds the card page and asks the renderer, waiting up to 8 s. Drawn in time: stored and
   served (`x-og-source: rendered`, immutable when `v` matches). Later than 8 s: the crawler gets the
   fallback, the render goes on (up to 25 s, within the Worker's waitUntil) and is stored for the next
   fetch. Failed, over the budget or the quota: the previous image of that kind if there is one
   (`x-og-source: stale`), else the default image (`fallback`), both `max-age=60`, `x-og-render:
   <reason>`, nothing stored.
2. **Pre-warm** (`prewarmOg`, waitUntil) after: the tournament PATCH (name, logo, dates, venue,
   visibility), a settings PATCH touching `extra_settings` (the theme), team create / update / delete
   and the CSV team import, a player update (the Wrapped photo / name, wrapped only), the auction
   status changing (live, paused, completed) and the squad reveal ending (auction, wrapped, replay),
   a nomination (the auction card only: a pending auction may go live), the platform enabling a
   tournament or making it public. The tournament is queued in the Durable Object; an alarm 5 s
   later draws whatever is stale then (a burst of edits is drawn once). Each write also drops the page
   meta this location cached, so the `?v=` follows at once. Sales during a live auction are not
   pre-warmed (the wrapped "so far" card would redraw per lot): it is drawn on request and by the cron.
3. **Cron** `*/30 * * * *`: public tournaments, most recently changed first (40 looked at), stale kinds
   drawn until 8 images per run, only while the cron's 50 % share is not used.

### Privacy
Private, disabled and unknown tournaments are never drawn (the renderer re-checks visibility from D1
before every batch) and always get the fallback; their card page is 404; the refresh answers 409
`og_private`.

### Organisers
- `GET /api/tournaments/:id/og` (owner / co-admin): per kind `{ kind, effective, hash, upToDate, at,
  type, path }`, plus today's renderer usage.
- `POST /api/tournaments/:id/og/refresh {force}` (owner / co-admin, public only, 6 an hour): draws the
  stale kinds (all with `force`) now, waits up to 30 s, answers the new state. Settings > Link previews
  shows the served images (the live in-app card for private tournaments) and this button.
- The client no longer draws or uploads: `useOgAutoRefresh` and `render.ts` were removed (they would
  fight the server). `PUT /api/tournaments/:id/og/:kind` stays (harmless: an uploaded image's
  `inputs` never equal the server hash, so the server draws over it on the next request).

### Tests
- Unit: `src/__tests__/ogServer.test.ts` (the hash moves with each shown field and only those; the
  card page; theme tokens in step with the CSS), `worker/__tests__/ogPolicy.test.ts` (budget, launch
  interval, lock, pre-warm merge, cron bound, failure classes), `worker/__tests__/pages.test.ts`.
- API (`wrangler dev` with `OG_RENDER_MOCK` = `worker/__tests__/http/fakeRenderer.ts`, a fake Browser
  Run): request-time render -> stored -> immutable; concurrent requests -> one render; failure and
  quota -> fallback, nothing stored; private -> fallback, never drawn; pre-warm after a settings edit
  and a new team (the `?v=` moves); the auction completing pre-warms auction / wrapped / replay; the
  cron; status / refresh.
- e2e `e2e/specs/og.e2e.ts`: real renders with wrangler dev's local Browser Run.

### Deploy
- `wrangler.jsonc`: `browser` binding `BROWSER`, Durable Object `OG_RENDERER` (migration `v2`,
  `new_sqlite_classes: ["OgRenderer"]`), cron `*/30 * * * *` next to the daily cleanup, `rules` for
  `*.css` as Text. Dependency `@cloudflare/puppeteer` 2.0.1 (exact).
- Cloudflare documents no dashboard step for the binding (Workers Free includes 10 browser minutes a
  day); check Browser Run in the dashboard after the first deploy, and watch `og_rendered` /
  `og_render_failed` / `og_cron` / `og_browser_closed` in the Worker logs. If renders fail with an
  entitlement error, enable Browser Run for the account in the dashboard.
- Local development: `wrangler dev` starts a local Chrome for the binding (downloaded once into the
  wrangler cache, about 180 MB). `"remote": true` on the binding would use the real Browser Run instead
  (it spends the account's daily minutes).
