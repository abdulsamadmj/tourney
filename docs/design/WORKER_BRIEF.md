# Shared brief for all redesign workers

Repo: /Users/mac/Desktop/samad/tinkerspaceFootball (branch `redesign/arena-experience`, do NOT commit, do NOT run git commands that change state).
Several agents edit this repo **at the same time**. Only edit the files you own (listed in your task). If you think a file you don't own needs a change, say so in your final report instead of editing it.

## Read first
- `docs/design/DIRECTIONS.md`: design spec. Section 0 is global. Sections 2-5 are the four directions: `solari`, `matchday-press` (light), `deadline-day` (default), `knockout`. Section 6 is the critic rubric.
- `src/features/auction/experiences/README.md`: experience plug-in contract (folder = `src/features/auction/experiences/<id>/`, NOT `src/themes/<id>`).
- `src/features/auction/live/*`: live auction hook, events, overlay host, `teamIdentity.ts` helpers (`monogram`, `readableInk`, `teamFill`, `walletLeft`, `memberCount`), `useCountdown`, `useReducedMotion`, `useKiosk`.
- `src/index.css`: semantic token contract (`--bg --surface --surface-2 --ink --muted --line --accent --accent-ink --accent-2 --good --bad --warn --font-display --font-body --font-mono --radius --radius-sm --shadow --ease-snap`) and Tailwind utilities: `bg-bg bg-surface bg-surface-2 text-ink text-muted border-line bg-accent text-accent-ink text-accent bg-accent-2 text-good text-bad text-warn font-display font-body font-mono rounded-card rounded-card-sm shadow-card ease-snap`.

## Hard rules
- Do not change data schemas: `src/types/database.types.ts` and `supabase/**` are read-only. Do not change `dataService` method signatures. Do not remove features or behaviour from pages (forms, actions, validation, routes): this is a visual and UX redesign.
- Shared pages and components use only semantic tokens and the `tf-*` hook classes below. No raw slate/emerald/white Tailwind colours, no raw hex except team colours from data. Every page must look right in all 4 themes (3 dark, 1 light).
- Animations: use `motion` (`import { motion, AnimatePresence } from 'motion/react'`), CSS, SVG, Canvas2D, and `canvas-confetti`. Animate only transform, opacity and clip-path. Respect reduced motion. Do not install new npm packages.
- Remove AI tells: no emerald glows, no rounded-2xl white card grids, no tinted pill badges, no gradient text, no emoji, no "page title card" atop each page.

## Shell hook classes (cross-agent contract)
The shell agent writes default styles for these in `src/styles/components.css` (imported from index.css). Each experience agent may restyle them under `[data-theme="<id>"]` in its own `theme.css` to apply its "Shell notes". Page agents use them.
`tf-shell` (app background and texture on the layout root), `tf-nav` (public top nav), `tf-rail` (admin/captain left rail), `tf-rail-link` (+ `aria-current="page"` when active), `tf-wordmark`, `tf-topbar` (admin/captain top bar), `tf-page-title`, `tf-panel` (replaces cards), `tf-panel-head`, `tf-btn`, `tf-btn-primary`, `tf-btn-quiet`, `tf-btn-danger`, `tf-tag` (text tag that replaces pills), `tf-input` (inputs, selects, textareas), `tf-table` (on `<table>`), `tf-stat` (number + label), `tf-live` (live indicator), `tf-crest` (team monogram crest).

## Running and checking
- Dev server is already running at http://127.0.0.1:5291 with HMR. Don't start another one, don't kill it, don't run `npm run build`.
- Demo mode: no Supabase. Roles: set localStorage `tinker_demo_role` to `admin` or `captain` (spectator = `spectator`). Theme: `?theme=<id>`. Auction: `/auction?theme=<id>&autopilot=1&dock=1` (backtick toggles the dock).
- Screenshots: `cd /private/tmp/claude-501/-Users-mac-Desktop-samad/3d9440a4-3102-49b5-87a5-a0f3f6a29876/scratchpad/shot && node shot.mjs <url> <out.png> [w] [h] [waitMs] '[actions]'`. Actions: `{"localStorage":{"k":"v"}}` (applied before load), `{"eval":"js"}`, `{"wait":ms}`, `{"click":"selector"}`, `{"shot":"/abs/path.png"}`. It prints scroll dimensions and console errors. Save shots under `scratchpad/<your-task-name>/`. Look at your screenshots with the Read tool and fix what looks wrong. Be memory-light (8 GB Mac): one Chrome at a time and no parallel shot loops.
- Typecheck: `npx tsc --noEmit -p .`. Errors in files you don't own are another agent's work in progress; ignore them, but your own files must be clean.
