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
  sfx?: Partial<SfxPack>;           // optional custom sounds: see Sound below
  announcer?: Partial<AnnouncerScript & { rate?; pitch?; soldDelayMs? }> }  // optional narrator flavour: see Narrator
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

## Narrator (auctioneer voice)

Every experience also gets an **energetic auctioneer voice** for free (`src/lib/announcer/`).
`useAnnouncer(live, experience, { context })` is mounted once per page: `/auction`
(`context: 'screen'`, **on** by default) and the captain console (`'console'`, **off** by default,
toggle in the team strip). The admin console never narrates. It reads the same event stream as
the sound.

**Voice.** A neural voice, Kokoro-82M (default voice `am_fenrir`), runs **in the browser**
(`kokoro-js` in a Web Worker: WebGPU fp32 when available, else WASM q8). No server and no API key,
so it works on the static Cloudflare Pages deploy. The worker and model are lazy chunks: they load
only while the narrator is on in a visible tab (not in hidden tabs, not in the admin console).
The model (~90MB q8 / ~330MB fp32) comes from the Hugging Face CDN once; the browser's Cache API
keeps it (later loads ~1.3s). Until it is ready, and if it fails, the browser voice (Web Speech,
best male English voice) speaks, unless the **Fallback voice** switch is off: then
`speechSynthesis` is never used, the narrator stays silent while the model loads (the button
shows the loading ring, the tooltip says "Waiting for neural voice") and if the neural voice is
off, unsupported or failed (the popover says why), and nominate / sold lines that aren't
rendered within 1.5s are skipped (a rendered short form like "Sold! One-ten!" still plays).

Lines are built from **clip parts** (`|` in the script): the price ("Seventy!") and price-free
team phrases ("Blue Thunder in!", "To Red Titans!") are rendered once and reused every lot. In idle
time the narrator renders, most likely first: the next prices, the hammer and countdown at the
current price, the next lot's nomination, the whole price ladder, the next team calls, then every
team's phrases (an LRU of ~480 AudioBuffers). A bid whose team phrase isn't ready is called by its
price alone ("One-twenty!"); a bid whose price isn't ready within 700ms is skipped (never a stale
bid). Nominate / sold wait up to 1.5s, then sold uses its short form ("Sold! One-twenty!") or the
browser voice. On a slow device (WASM slower than 1.5x realtime, or any device slower than 0.6x)
bids are planned as prices only. Clips play through the sfx AudioContext with an "auction hall"
chain (presence EQ, light compression, short room) and duck the SFX to ~45%.

| moment | default line (one of 2-4 variants, never the same twice in a row) |
|---|---|
| nominate (calm) | "Lot three. Lucas Silva, midfielder. We start at sixty." |
| first bid | "Sixty! Red Titans get us going!" |
| bid | "Seventy! Blue Thunder in!" / "Eighty! Shadow Wolves take the lead!" |
| bidding war (4th+ bid) | "Ninety! Shadow Wolves, the bidding's alive!" |
| jump (≥ 3 increments) | "One-twenty! What a jump from Apex Predators!" |
| burst (3+ bids in 2s) | "One-sixty! Golden Hawks!" (latest only) |
| ~6s left, bid stands, no bid since | "Going once…" (no bid yet: "Any bid at fifty? Last call!") |
| ~3s left, same rules | "Going twice! Last chance!" |
| sold (450ms after the event, on the impact) | "Sold! Red Titans! One-fifty! What a signing!" |
| unsold | "No takers! Lucas Silva passes." |
| pause / resume | "We'll take a short pause." / "And we're back!" |
| no players left | "That's the end of the auction! Thank you, all!" |

Delivery: a calm nomination, brisk bid calls and hammer (`MOMENT_SPEED`), urgency in the words.
Rules (in `narrator.ts`, unit-tested): never a backlog; a new bid cuts the bid line speaking
(at most one bid line per 900ms, always the latest); sold / unsold / nominate cut bid lines;
countdown calls never speak over a ceremony; only the visible tab (the last one focused) speaks.
Don't speak from your components.

Controls: the mic button next to the speaker (`<NarratorToggle />`, same size as the
SoundToggle, on the `/auction` chrome, the DemoDock and the captain console). Click toggles the
narrator (persisted; off stops speech and pre-rendering at once); a ring shows the model download;
hover / long-press opens the popover: status ("Neural · Kokoro · WebGPU", "Narrator voice
loading… 42%", browser fallback, or why it is silent), neural voice picker, neural on/off,
Fallback voice on/off (default on) with the browser voice picker, "Test voice". Prefs persist in
localStorage `tinker_announcer` (`{ screen, console, neural, neuralVoice, fallback, voice, rate,
pitch, volume }`); `?narrate=0|1` forces the narrator and `?narrator-fallback=0|1` the fallback
voice for a page load. Audio starts after the first click / key on the page. Debug (dev, or `?narrlog=1`):
`window.__tinkerNarration` logs every line (provider, cached, waitMs, cut / skipped / partial /
silent / dropped), `window.__tinkerKokoro.stats` has the model load time and per-clip synthesis times.

**Flavour per track** (optional): add `announcer` to your export. Override any moment (each
returns an array of variants; every context carries the number and its spoken words as `price`),
nudge the voice, and time the sold line to your ceremony's impact:

```tsx
import type { AuctionExperience } from '../types';

// e.g. tinker: warmer, community copy
const announcer: AuctionExperience['announcer'] = {
  rate: 0.97,                     // a touch slower (pitch only affects the browser fallback voice)
  soldDelayMs: 1000,              // lands with the SOLD word reveal (~1.0s)
  // Keep the price as its own "|" part and team phrases price-free: those clips are shared
  // and rendered ahead, so the neural voice is instant.
  firstBid: ({ team, price }) => [`${price}!|${team} kick us off!`, `${price}!|Here we go, ${team}!`],
  sold: ({ team, name, price }) => [`Sold!|${name} joins ${team}!|${price}!`, `Sold!|${team} get their player!|${price}!`],
  unsold: ({ name }) => [`No takers for ${name}…|for now.`],
};
// floodlit: soldDelayMs: 700 so "Sold!" follows the full-time whistle instead of covering it.
// deadline-day: the default 450ms lands on the DONE DEAL slam (380ms).
```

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
