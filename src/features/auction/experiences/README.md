# Auction experiences: contract for authors

An **experience** is a theme (semantic tokens) plus a full-screen auction **Stage** and its
**overlays** (bid flash, sold ceremony, unsold stamp, optional nominated intro). Experiences are
auto-discovered: drop a folder here and it shows up in the ThemeSwitcher.

Visual direction per experience lives in `docs/design/DIRECTIONS.md` (ids `solari`,
`matchday-press`, `deadline-day` (default), `knockout`). Where that spec says `src/themes/<id>/`,
use **`src/features/auction/experiences/<id>/`** instead. This README describes the actual plumbing.

## Folder layout

```
src/features/auction/experiences/
  types.ts            contract (do not change without coordinating)
  registry.ts         import.meta.glob('./*/index.tsx') auto-discovery
  _baseline/          placeholder (id `baseline`, hidden once real experiences exist)
  <id>/
    index.tsx         REQUIRED: `import './theme.css'` + default-export an AuctionExperience
    theme.css         REQUIRED: [data-theme="<id>"] { …all tokens… }
    Stage.tsx         your stage (any internal file names you like:
    BidFlash.tsx        Idle/Paused/Crest/etc. are your own components)
    SoldCeremony.tsx
    UnsoldStamp.tsx
    NominatedIntro.tsx  (optional)
```

`index.tsx`:

```tsx
import './theme.css';
import type { AuctionExperience } from '../types';
// …
const exp: AuctionExperience = {
  meta: {
    id: 'deadline-day',            // == folder name == data-theme value
    name: 'Deadline Day',
    tagline: 'The window shuts in thirty seconds.',
    swatches: ['#0A0E1F', '#E9F425', '#FF4B1F', '#F4F6FF'],
    order: 1,                      // switcher order
    colorScheme: 'dark',           // sets <html style="color-scheme">
    isDefault: true,               // optional; otherwise `deadline-day`, else lowest order
    fonts: ['https://fonts.googleapis.com/css2?family=…&display=swap'], // optional, see Fonts
  },
  Stage, BidFlash, SoldCeremony, UnsoldStamp, NominatedIntro,
};
export default exp;
```

## The contract (`types.ts`)

```ts
interface ExperienceMeta { id; name; tagline; swatches: string[]; order: number;
  colorScheme: 'light'|'dark'; isDefault?: boolean; hidden?: boolean; fonts?: string[] }

interface StageProps { live: LiveAuctionState; activeEvent: AuctionEvent | null;
  reducedMotion: boolean; kiosk: boolean }

interface OverlayProps<E> { event: E; live: LiveAuctionState; onDone: () => void;
  reducedMotion: boolean; compact?: boolean; burst?: number }

interface AuctionExperience { meta; Stage; BidFlash: FC<OverlayProps<BidEvent>>;
  SoldCeremony: FC<OverlayProps<SoldEvent>>; UnsoldStamp: FC<OverlayProps<UnsoldEvent>>;
  NominatedIntro?: FC<OverlayProps<NominatedEvent>>;
  sfx?: Partial<SfxPack> }          // optional custom sounds: see Sound below
```

### `live: LiveAuctionState` (from `useLiveAuction`, `src/features/auction/live/`)

| field | notes |
|---|---|
| `loading`, `error` | the screen shows a generic loader until the first snapshot; your Stage always gets data |
| `tournament`, `settings`, `auction` | raw rows (`auction.status`: pending / active / paused / completed) |
| `currentPlayer`, `currentAuctionPlayer` | in-ring player + its `auction_players` row; `null` when the ring is empty (draw your Idle state) |
| `currentBidderTeam` | leader, with `wallet` and `members`; `null` before the opening bid |
| `teams`, `teamsById` | all teams with `wallet` + `members` |
| `bids` | recent bids across the auction, **newest first**, `team` filled (≈30). Slice what you need (spec: 15) |
| `currentBids` | bids on the in-ring player only, newest first |
| `auctionPlayers`, `upcoming`, `sold`, `unsold` | rows by `order_index`; `sold`/`unsold` most recent first, `sold[].winning_team` filled |
| `events`, `lastEvent` | bounded event queue (newest last) |
| `timeLeft`, `timerFraction` | bid clock in seconds / 0..1, ticks every 250ms, `null` when no timer |
| `timerEndsAt` | epoch ms. For a smooth rAF timer use `useCountdown(live.timerEndsAt)` in a small leaf component |
| `refresh()` | force reload |

Paused: `live.auction?.status === 'paused'`. Empty ring: `!live.currentPlayer`. Both are the Stage's job.

### Events (`AuctionEvent`, all carry `id`, `seq`, `at`)

| type | payload | when |
|---|---|---|
| `nominated` | `player, startingBid, auctionPlayer` | in-ring player id changes to a new non-null id |
| `bid` | `bid, team, amount, previousAmount, previousTeam, delta, player` | each new bid row (deduped by id, oldest first) |
| `sold` | `player, team, price, bidCount` | in-ring player leaves the ring and its row is `sold` |
| `unsold` | `player` | … and its row is `unsold` / `passed` |
| `status` | `from, to` | `auction.status` changes (pause = `to:'paused'`, resume = `from:'paused'`) |

Nothing is emitted on the first load. Order within one update: status → bids → sold/unsold → nominated.

## Overlay host behaviour (`AuctionOverlayHost` + `useOverlayQueue`)

Exactly one overlay is mounted at a time, keyed by event id, inside one `AnimatePresence`
(so `exit` props on your `motion` elements play).

- **Bids interrupt, never queue.** A new bid unmounts the current BidFlash (its `exit` plays; keep it
  ≈80ms) and mounts a fresh one. Bids arriving during a sold/unsold ceremony are dropped (the Stage
  still updates).
- **Burst.** `burst` = bids within the last 2000ms including this one. `burst >= 3` → burst mode
  (spec 0.3: skip the entry beat, plate + value only, ≈600ms).
- **Sold beats everything.** `sold`/`unsold` replace a BidFlash or intro immediately.
- **Waiting.** `nominated` (or a second ceremony) arriving during a ceremony waits for it to finish
  or be skipped, **at most 6000ms**, then takes over.
- **Skip.** Ceremonies and intros are skippable by click/tap, `Esc`, `Space`; the host handles this
  and unmounts you. Don't add your own skip handlers.
- **`onDone`**: call it when your overlay has finished (usually a `setTimeout` for your reading time).
  Safety net: the host auto-dismisses after 4s (bid), 8s (nominated), 10s (unsold), 15s (sold).
- `NominatedIntro` is optional; without it, nominate events are ignored by the host.
- The host layer is `position: fixed; inset: 0; z-index: 60` with `pointer-events: none` for bid flashes
  (so the stage stays clickable). Position your overlay content absolutely inside it.
- `compact` is true when the host runs inside captain/admin consoles (`contained` mode): render a
  smaller, panel-sized version.
- `reducedMotion` (OS setting, or `?motion=reduce` for testing): make every overlay a 150ms opacity
  fade of its final frame, held for the same reading time. No shake, confetti, flaps or marquees.
- `activeEvent` is passed to your Stage so it can react (e.g. hide the big value while the SOLD
  ceremony is up).

## Sound

Every experience gets sound for free: `AuctionOverlayHost` runs `useAuctionSfx`, which plays the
**default pack** (`src/lib/sfx/defaultPack.ts`) for `bid` (burst-aware), `sold`, `unsold`,
`nominated`, pause / resume, and one `tick` per second in the last 5s of the bid clock. Sound is
Web Audio synthesis (no files), unlocks on the first click / key, persists in localStorage
`tinker_sfx`, and `?sfx=0` mutes a page load. Never play sounds from your components: the host
handles dedupe (StrictMode, remounts), burst throttling and muting.

UI: `/auction` shows a 26px `<SoundToggle />` in the top-right corner (8px inset) for ~3s after
pointer or key activity (hidden otherwise, and replaced by a "click anywhere for sound" hint in
`?kiosk=1`); the DemoDock and the captain console header have one too. It may briefly cover your
top-right corner while the mouse moves.

To give your experience its own voice, add `sfx` to the export and override only the cues you want
(everything else falls back to the default pack):

```tsx
import { tone, noise, chord, mtof, semi, defaultSfxPack, type SfxPack } from '@/lib/sfx';

const sfx: Partial<SfxPack> = {
  // ctx: { amount, delta, burst, isFirst }
  bid: ({ amount }) => {
    noise({ gain: 0.4, d: 0.03, filter: { type: 'bandpass', f: 2200, q: 1.5 } });          // flap clack
    tone({ at: 0.01, f: mtof(64 + Math.min(20, amount / 50)), type: 'square', gain: 0.06, d: 0.08 });
  },
  sold: ctx => {
    defaultSfxPack.sold(ctx);                                                                 // layer on the default
    chord([0, 4, 7].map(n => semi(mtof(72), n)), { at: 0.3, type: 'triangle', gain: 0.2, d: 0.6, verb: 0.5 });
  },
  tick: s => tone({ f: s <= 3 ? 1760 : 1320, type: 'square', gain: 0.05, d: 0.02 }),
};

const exp: AuctionExperience = { meta, Stage, BidFlash, SoldCeremony, UnsoldStamp, sfx };
```

`SfxPack` (all return `void`): `bid({amount, delta, burst, isFirst})`, `burst?(n)` (bursts of 3+,
throttled to ~1 per 110ms; falls back to `bid`), `outbid?()` (captain console), `sold({price})`,
`unsold()`, `nominate()`, `tick(secondsLeft)` (5..1), `timerEnd?()`, `pause?()`, `resume?()`, `uiTap?()`.

Toolkit (`@/lib/sfx`; every call no-ops when muted or locked; `at` = start offset in seconds):

| fn | what |
|---|---|
| `tone({ f, to?, glide?, type?, gain?, a?, d?, s?, hold?, r?, detune?, filter?, pan?, verb?, at? })` | oscillator with ADSR, optional pitch sweep `f → to` |
| `noise({ gain?, rate?, a?, d?, s?, hold?, r?, filter?: { type, f, to?, q? }, pan?, verb?, at? })` | filtered white-noise burst (knocks, whooshes, crowd) |
| `fm({ f, ratio?, index?, indexTo?, ...tone opts })` | 2-operator FM (bells, chimes, metallic plucks) |
| `chord(freqs, { strum?, spread?, ...tone opts })` | stacked tones with strum and detune width |
| `mtof(midi)`, `semi(f, n)` | pitch helpers |

`verb` (0..1) sends to a shared feedback-delay room; everything goes through a compressor, so
keep peaks under ~0.8 and layer 2-4 short voices rather than one loud one. Aim for premium and
punchy, not 8-bit (unless that is your direction). Haptics (`@/lib/haptics`, `haptic('bid')`)
are wired by the screens; experiences don't call them.

## Responsive rules

The live screen must fit **every** viewport without scrolling, from 360x640 phones and 844x390
landscape phones to 2560x1440 projectors. Use `useStageSize()` (from `../live`) to drop secondary
elements instead of shrinking everything:

```tsx
import { useStageSize, atLeast } from '../../live';
const { size, short, orientation, width, height } = useStageSize(); // or useStageSize(ref) for an element
// size = min(width class, height class)
//   width:  xs < 420 ≤ sm < 700 ≤ md < 1000 ≤ lg < 1600 ≤ xl
//   height: xs < 420 ≤ sm < 560 ≤ md < 700  ≤ lg < 1000 ≤ xl
// short: height < 560 (landscape phones)
{atLeast(size, 'md') && !short && <Purses />}
```

| viewport | size | short |
|---|---|---|
| 360x640, 390x844 | xs | no |
| 430x932 | sm | no |
| 844x390 (landscape phone) | xs | yes |
| 768x1024 | md | no |
| 1024x768, 1280x720, 1366x768, 1440x900 | lg | no |
| 1920x1080, 2560x1440 | xl | no |

**Priority** (keep the left ones longest): **bid > leader > timer > player name/photo > last bids >
purses > next-up > lot**. Drop from the right as space runs out:

| size | keep | drop / compact |
|---|---|---|
| `xl`, `lg` | everything | nothing (lot, next-up, purses, 10-15 last bids) |
| `md` | bid, leader, timer, name + photo, last bids (≤ 5), purses (compact: crest + tokens) | lot, next-up |
| `sm` | bid, leader, timer, name + small photo, last bids (≤ 3) | purses, next-up, lot |
| `xs` | bid, leader, timer, name (photo only as a small thumb) | last bids (keep ≤ 2 or none), purses, next-up, lot |
| `short` (any size) | bid, leader, timer, name, side by side | photo (or a tiny thumb), stats, last bids, everything below |

Also: size type with `clamp(min, Nvh, max)` (prefer `vmin` on short screens), no fixed heights
that sum past 100dvh, `min-height: 0` on grid/flex children, and in `?kiosk=1` drop status
strips and chrome first.

Check with the viewport matrix (11 sizes, 2 bids each; page scroll / viewport overflow = FAIL,
clipped text = warn):
`node <scratchpad>/shot/viewport-matrix.mjs "http://127.0.0.1:5291/auction?theme=<id>" <outdir>`

## Tokens

Defaults are on `:where(:root)` in `src/index.css`; your `theme.css` overrides **all** of them
under `[data-theme="<id>"]` (unlayered, not inside `@layer`):

```
--bg --surface --surface-2 --ink --muted --line --accent --accent-ink --accent-2
--good --bad --warn --font-display --font-body --font-mono --radius --radius-sm --shadow --ease-snap
```

Tailwind utilities wired to them: `bg-bg bg-surface bg-surface-2 text-ink text-muted border-line
bg-accent text-accent-ink text-accent bg-accent-2 text-good text-bad text-warn` (any colour utility
works with these names, including opacity like `bg-bg/80`), `font-display font-body font-mono`,
`rounded-card rounded-card-sm`, `shadow-card`, `ease-snap`.

Extra tokens your direction needs: add them in your `[data-theme]` block with a theme prefix
(e.g. `--dd-plate`) and use them via `var()` / arbitrary values in your own components only.

Team identity helpers (`src/features/auction/live/teamIdentity.ts`): `monogram(name)`,
`readableInk(hex, darkInk?)`, `teamFill(team, bgHex)`, `relativeLuminance`, `walletLeft(team)`,
`memberCount(team)`.

### Fonts

Either `@import url('https://fonts.googleapis.com/css2?…')` as the first line of `theme.css`
(works in dev and build; Vite hoists it, but every theme's fonts then load on every page), or list
the stylesheet URLs in `meta.fonts` (ThemeProvider injects them only while your theme is active;
preferred).

## Testing

```
http://127.0.0.1:5291/auction?theme=<id>&autopilot=1&dock=1
```

- `?theme=<id>` switches and persists the theme (`localStorage.tinker_theme`).
- `?autopilot=1` runs the demo simulator: nominate → 3–8 bids with occasional bursts → sell
  (≈1 in 7 unsold) → ceremony pause → repeat; reseeds when the pool runs out.
- `?dock=1` opens the demo dock (toggle with the `` ` `` key or the tiny bottom-right button):
  Bid, Burst ×3, Sell, Unsold, Next player, Autopilot, Reset demo, theme list.
- `?kiosk=1` projector mode (`useKiosk()` / `StageProps.kiosk`): hide your status strip.
- `?motion=reduce` forces reduced motion.
- Check 1920x1080, 1440x900, 1280x720 and 390x844: the page must never scroll
  (`document.documentElement.scrollHeight === innerHeight`). Better: run the viewport matrix
  (see "Responsive rules").
- `?sfx=0` mutes sound for a page load (sound unlocks on the first click otherwise).
- Open two tabs: the second tab sees every bid live (local mode syncs through `storage` events).

## Rules

1. **No schema changes.** Don't touch `src/types/database.types.ts`, `supabase/`, or dataService's
   public method signatures. Use only `live` (or `dataService` methods) for data.
2. **No data logic in the Stage.** Everything comes from `live`; don't fetch or subscribe yourself.
3. **Shared pages use semantic tokens only.** No raw hex outside team colours from data.
4. **Scope experience CSS** under `[data-theme="<id>"]` or your own component classes; never style
   bare elements globally.
5. Don't edit `_baseline`, `types.ts`, `registry.ts` or the `live/` hooks from an experience folder;
   ask for contract changes instead.
6. Stage root: fill its parent (`h-full w-full`), `overflow: hidden`, grid children
   `min-height: 0; min-width: 0`. Size type with `clamp(min, Nvh, max)`.
7. Animate `transform`, `opacity`, `clip-path` only; import from `motion/react`.
