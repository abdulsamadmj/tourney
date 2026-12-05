# Malayalam commentary on the offline demo

The offline demo (`VITE_BACKEND=demo`, no API) plays the commentary from a static clip bundle served
by the SPA: `public/narration-demo/manifest.json` plus `public/narration-demo/ml/<key>.opus`, the
folder `sync.ts --bundle` writes. When the folder exists at Vite startup:

- the big screen (`/t/<slug>/auction`) loads that manifest and its clips instead of
  `/api/tournaments/:id/narration` (the bundle counts as switched on);
- Malayalam is the default language (a stored choice still wins; `?commentary=en` or `?commentary=ml`
  forces one for the page load, and the `tinker_commentary` localStorage key keeps the choice);
- the stage credit is the bundle's `--credit`, or "Malayalam commentary · demo";
- the commentary speaks only the clips the bundle has (a small inventory: see `--demo` below).

Without the folder the demo behaves exactly as before: no request, English narrator. Another location
can be set with `VITE_NARRATION_DEMO_BASE=/some/path/` (or `off` to ignore the folder). The Cloudflare
backend never uses any of this.

## (a) Build the demo bundle

```sh
# 1. The demo seed as a roster file (6 teams, 24 players, 16 in the auction pool).
node scripts/narration/demo-roster.ts --out .narration/roster.demo.json

# 2. Check the size (no rendering): 120 clips.
node scripts/narration/inventory.ts --roster .narration/roster.demo.json \
  --spoken scripts/narration/spoken.demo.json --demo --stats

# 3. Render what is missing and write the bundle. RENDERER is fake | space | local | none.
RENDERER=fake VOICE=demo-fake-v1
node scripts/narration/sync.ts --tournament demo --demo \
  --roster .narration/roster.demo.json --spoken scripts/narration/spoken.demo.json \
  --renderer "$RENDERER" --voice "$VOICE" --out ".narration/demo-$VOICE" \
  --credit 'Placeholder voice (fake renderer) · demo' \
  --bundle public/narration-demo
```

- `fake` makes placeholder clips (macOS `say` reading the energy level and the first words, then the
  same ffmpeg / Opus path). About 4 s a clip here, so about 8 minutes for 120.
- The real voice: `--renderer local` (or `space`) with `--refs .narration/refs.calm.json`,
  `--voice shaiju-indicf5-calm-v1` and
  `--credit 'Commentary voice: Shaiju Damodaran · AI-generated with permission'`. Clip keys are
  `voice|ref|text`, so the generic and price lines (86 of the 120) are the same clips as the real
  tournament's render for that voice. Copy that render's `--out` folder first (for example
  `cp -R .narration/calm-<tournament id> .narration/demo-shaiju-indicf5-calm-v1`) and only the 34
  demo name lines are left to render. Don't point `--out` at a folder another render is still writing to.
- `none` renders nothing and bundles the clips already in `--out`. Re-running any renderer
  renders only what is missing.
- Delete the old bundle first (`rm -rf public/narration-demo`) when switching voices: the folder keeps
  clips the new manifest no longer lists.
- `public/narration-demo/` is git-ignored. `npm run build:demo` copies it into `dist-demo/` like any
  public file (the build warns when the voice id contains "fake"), so delete it before a real demo deploy
  unless you mean to ship it.

### What `--demo` renders

`src/lib/commentary/demoInventory.ts` lists it: a subset of the full inventory, never new text.

| part | clips |
|---|---|
| price calls: "{price}!" 50-250, "{price}..." 50-120 (openings, quiet countdown), peak "{price}!" 150-250 | 21 + 8 + 11 = 40 |
| "{player}!" for each of the 16 players in the auction pool | 16 |
| "ടീം {team}!" and "ടീം {team}..." for the 6 teams, one "ടീം {team} സ്വന്തമാക്കി" sale line per team | 18 |
| core lines: the first 1-2 variants of nomination, bids, countdown, sale, unsold, start, lull, first sale, between lots (calm and building mostly, one heated variant) | 46 |
| **total** | **120** (the full inventory for the same roster is 823) |

Trade-off: a 5-10 minute demo hears every lot named and priced and every moment covered, but variants
repeat (the same one or two lines for "first bid", "sold") and the colour layer is thin: no
storylines (purses, needs, rivalries, streaks), no rare callouts (late bids, all-in, duels), no
organisation or position sentences per player, no squad-member names, and no price above 250 (the
autopilot rarely goes past it; a higher bid is called without its price). In the demo the director
picks only rendered variants and leaves out a part with no clip (`CommentaryRuntime` `onlyRendered`),
so nothing is skipped for a missing variant. More variants cost about one clip each; `--max-price`
caps the price ladder further.

## (b) Start the local demo with the voice

```sh
# Pick a free port (never 8000, 8081, 4321 or 5432).
lsof -nP -iTCP:5391 -sTCP:LISTEN || echo free
VITE_BACKEND=demo VITE_PUBLIC_DEMO=true npx vite --host 127.0.0.1 --port 5391 --strictPort
```

Open http://127.0.0.1:5391/t/super-7s-champions-cup-2026/auction and click once anywhere (browsers
play audio only after a gesture). The public-demo autopilot runs the auction by itself and the
commentary speaks it. Restart Vite after creating or deleting `public/narration-demo/` (it is detected at
startup).

- `?narrlog=1` (always on in `vite` dev): `window.__tinkerNarration` lists every line with
  `provider: 'library'` for the clips played, `window.__tinkerClipLibrary.stats` the clips fetched and
  decoded.
- `?commentary=en`: the English narrator for this page load.
- The built demo: `npm run build:demo && npx vite preview --outDir dist-demo --host 127.0.0.1 --port 5391 --strictPort`.
