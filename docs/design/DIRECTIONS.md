# TinkerFootball redesign: four directions

Design spec for the full reskin and the live auction experience. Four implementers build one direction each, in parallel, from this file. Data schemas do not change. Nothing here requires a new field.

Contents: 0 Global rules · 1 Broad ideas and the pick · 2 `solari` · 3 `matchday-press` · 4 `deadline-day` · 5 `knockout` · 6 Critic rubric · 7 Appendix (seeds)

| id | Name | Tagline | Theme | Swatches |
|---|---|---|---|---|
| `solari` | Solari | The transfer board at the end of the concourse. | Dark, warm | `#0C0B09` `#FFC20A` `#F2EBDD` `#1C1A16` |
| `matchday-press` | Matchday Press | A two-colour programme, printed while you watch. | LIGHT | `#F1EBDD` `#F14122` `#096071` `#16130F` |
| `deadline-day` | Deadline Day | The window shuts in thirty seconds. | Dark, cold | `#0A0E1F` `#E9F425` `#FF4B1F` `#F4F6FF` |
| `knockout` | Knockout | Every bid lands like a hit. | Dark, loud | `#0A0A0C` `#FF2E9D` `#81FF1A` `#FFFFFF` |

**Default: `deadline-day`.** It reads as football within one second, has the highest text contrast at projector distance, and its strap-and-plate system reskins tables, forms and admin screens without strain. If the lounge is brightly lit and the projector is weak, switch to `matchday-press` (light themes survive ambient light better).

---

## 0. Global rules (all four directions)

### 0.1 Theme architecture

- `<html data-theme="<id>">`. Every colour, font, radius, shadow and easing in the app reads a semantic token. No raw hex in components except team colours, which come from data.
- Required tokens per theme: `--bg --surface --surface-2 --ink --muted --line --accent --accent-ink --accent-2 --good --bad --warn --font-display --font-body --font-mono --radius --radius-sm --shadow --ease-snap`. Each direction adds a few extras, listed in its section.
- Fonts: one `@import` per theme in `src/themes/<id>/theme.css`. Always set `font-variant-numeric: tabular-nums` on any number that changes.
- Folder per direction: `src/themes/<id>/` holding `theme.css`, `Stage.tsx`, `BidFlash.tsx`, `SoldCeremony.tsx`, `UnsoldStamp.tsx`, `Idle.tsx`, `Paused.tsx`, `Crest.tsx` (if the direction draws its own crest).
- Remove from the whole app: the emerald glow keyframes, `rounded-2xl` white cards, pill badges with tinted fills, and the "page title card" at the top of every page.

### 0.2 Team identity

`logo_url` is a stock photo and is not used on the stage. Each direction draws a crest from `name`, `primary_color`, `secondary_color`:

- Monogram: first letter of the first two words ("Neon Strikers FC" gives `NS`; drop FC/SC/United). One word gives its first two letters.
- Text on a team colour uses `readableInk(hex)`: relative luminance above 0.42 gives the theme's dark ink, otherwise white. Never put team-colour text on a team-colour fill.
- If a team's primary colour is within 12% luminance of the theme `--bg`, use `secondary_color` for fills and keep primary as a 4px edge.
- Team colours are flat fills. No gradients between primary and secondary.

### 0.3 Shared stage contract

Every `Stage` receives the same props and builds no data logic of its own:

```
auction, settings, teams (with wallet + memberCount), player (in ring | null),
bids (newest first, 15), queue (upcoming), sold (results), secondsLeft, events
```

Events are derived once, in a shared hook, by diffing successive snapshots:

| Event | Trigger | Payload |
|---|---|---|
| `nominate` | in-ring player id changes to a new non-null id | player |
| `bid` | newest bid id changes while the same player is in ring | bid, team, previousTeam, amount, delta |
| `sold` | the in-ring player's status becomes `sold` | player, team, price |
| `unsold` | status becomes `unsold` or `passed` | player |
| `pause` / `resume` | `auction.status` toggles `paused` | none |

Rules that hold in every direction:

- **Bid overlay budget is 1400ms**, and it never covers the player's face or the current bid value for more than 500ms.
- **Interrupt, do not queue.** A new `bid` while a BidFlash is playing cuts the old one at its current frame (80ms exit) and starts the new one from 0. The big value never animates through stale numbers: it always targets the latest amount.
- **Burst mode.** Three or more bids inside 2000ms: skip the overlay's entry beat, show only the team plate and value (600ms total), and show a burst counter in the direction's own idiom.
- **Sold beats everything.** `sold` cancels any BidFlash instantly. The ceremony is skippable by click, tap, `Esc` or `Space`, and auto-dismisses. `nominate` arriving during a ceremony waits for it to finish or be skipped, 6000ms at most.
- **Timer.** Derived from `timer_started_at` + `timer_seconds`, rendered from `requestAnimationFrame`, not from a 1s interval. Each bid visibly refills it. The last 10s and last 5s each get one escalation step, specified per direction.
- **Stream.** Fixed row count, no scrollbar. Rows beyond the count leave by animation and unmount. Row height is `(stream height) / N`.
- **Motion.** Animate `transform`, `opacity`, `clip-path` only. One `AnimatePresence` per overlay. Target 60fps on a 2019 laptop driving a projector: no full-screen `backdrop-filter`, no animated `box-shadow`, no blur larger than 12px on anything that moves.
- **Reduced motion** (`prefers-reduced-motion`): every overlay becomes a 150ms opacity fade of its final frame, held for the same reading time. No shake, no confetti, no flap cycling, no marquee.
- **Confetti** (`canvas-confetti`) is permitted only in the sold ceremony, only in the buying team's two colours plus the theme `--ink`, at most 2 bursts and 220 particles total.

### 0.4 No-scroll layout rules

- Stage root: `height: 100dvh; overflow: hidden; display: grid`. Every grid child has `min-height: 0; min-width: 0`.
- The public `/auction` route hides the footer and collapses the navbar to a 48px strip that belongs to the stage (wordmark left, LIVE state right). A `?kiosk=1` param removes the strip entirely for the projector.
- Stage type sizes are in `vh` so one layout serves 1920x1080, 1440x900 and 1280x720. Sizes below are given as px at 1080p with the `vh` value to use. Clamp with a floor: `clamp(<min>, <n>vh, <max>)`.
- Long names: `full_name` fits on at most two lines. Shrink in steps (100%, 82%, 68%) by character count (over 14, over 20), never by truncating.
- Phone (390x844): one column, fixed order top to bottom: status strip, player hero (about 38% of height), current bid block, timer, last 3 bids, budgets as one horizontally-swipeable row. The queue is dropped. Overlays run full screen.
- Empty `stats`: hide the stats block and give its space to the photo. Never render five zero bars.

### 0.5 App shell IA

- **Public**: top nav, 56px. Wordmark left, five links (Overview, Auction, Fixtures, Standings, Teams), LIVE indicator on Auction when status is `active`, auth control right. Content max width 1280px, 12-column grid, 24px gutter. No hero-card-plus-three-cards home page: the home page leads with the live or next event (match score or auction state) at display scale, then fixtures and table as two dense columns.
- **Admin and captain**: left rail, 64px collapsed with icons and 216px expanded, theme-styled. Top bar carries page title and tournament state only. Pages are dense tables and forms on `--surface`, one primary action per page.
- Components to restyle through tokens: Button (primary, quiet, danger), Badge (becomes a text tag, not a pill, unless the direction says otherwise), Card (becomes a "panel"), Modal, Toast, Scoreboard, PlayerCard, table rows, inputs. Each direction gives style notes.

### 0.6 Captain bidding console (`/captain/auction`)

No scroll, phone-first, because captains bid from their phones in the lounge. Same theme tokens, same BidFlash and SoldCeremony overlays (scaled to the viewport), and the same Stage contract.

```
+--------------------------------------+
| my team crest · wallet left · slots  |  8%
+--------------------------------------+
| player strip: photo, name, pos, OVR  |  22%
+--------------------------------------+
| CURRENT BID  (display size)          |  20%
| leader plate · timer                 |
+--------------------------------------+
|  [ +10 ]      [ +20 ]      [ +50 ]   |  14%   quick raises (multiples of bid_increment)
+--------------------------------------+
|  [        BID  <next amount>       ] |  26%   one giant button, thumb zone
+--------------------------------------+
| last 3 bids                          |  10%
+--------------------------------------+
```

- The giant button shows the exact amount it will submit and is the only `--accent` fill on screen.
- States: *you lead* (button disabled, whole top strip takes your team colour, text "YOU LEAD"), *outbid* (one 300ms `--bad` pulse on the bid block, button re-arms), *cannot afford* (button shows the shortfall, quiet style), *squad full*, *paused*, *no player*.
- Press feedback within 50ms (scale 0.97 and a colour invert) before the network round trip. On rejection, the button shakes 6px twice and shows the reason in one line.
- On laptop width the same blocks sit in two columns: player and stream left, bid block and buttons right.

### 0.7 Admin auction controller (`/admin/auction`)

No scroll, operator console. Function over spectacle: overlays are **off** here. Events show as a one-line log entry instead.

```
+-------------+-------------------------------+------------------+
| QUEUE       | IN RING                       | TEAMS            |
| searchable  | photo 96px, name, pos, OVR    | 6 rows: crest,   |
| list, the   | current bid · leader · timer  | tokens left,     |
| next player | ----------------------------- | slots, max bid   |
| pinned on   | [SOLD] [UNSOLD] [PAUSE]       | they can afford  |
| top         | [NOMINATE NEXT] [UNDO BID]    |                  |
|             | manual bid: team + amount     |                  |
+-------------+-------------------------------+------------------+
| EVENT LOG (monospace, newest first, 6 lines)   | session state |
+------------------------------------------------+---------------+
```

- Columns 24 / 46 / 30. Every destructive control (`SOLD`, `UNSOLD`, `UNDO`) needs a 600ms press-and-hold with a fill animation, not a confirm modal.
- Keyboard: `N` nominate next, `S` hold for sold, `U` hold for unsold, `P` pause, `Z` undo. Show the key on each button in `--font-mono`.
- Uses `--surface`, `--line`, `--font-mono` heavily in every theme. Accent appears only on the single action that is valid next.

---

## 1. Broad ideas, then the pick

1. Split-flap arrivals board in a railway concourse.
2. Risograph matchday programme and sticker album.
3. Transfer deadline day broadcast package.
4. Fighting-game versus screen and hit sparks.
5. Stock exchange trading floor with ticker tape and open outcry.
6. Boxing weigh-in poster in letterpress wood type.
7. Trading card pack rip with foil and holo sweep.
8. Fine-art auction house: paddle numbers, catalogue lots, hush.
9. Pinball backglass and dot-matrix score display.
10. Stadium LED perimeter boards and a jumbotron.
11. Airport customs stamps and passport pages.
12. Brutalist terrace fanzine, photocopied and stapled.

Picked 1, 2, 3 and 4. They separate cleanly on every axis: mechanical and monochrome (1), printed and light (2), televised and slick (3), illustrated and violent (4). Ideas 5 and 10 would have duplicated 1's "data board" feeling; 6 and 12 overlap with 2's print language; 7 depends on player cutouts and image generation we do not have; 8 is too quiet for a turf lounge; 9 and 11 are thinner worlds for a whole app.

| Axis | `solari` | `matchday-press` | `deadline-day` | `knockout` |
|---|---|---|---|---|
| Ground | warm black | cream paper | night blue | flat black |
| Type | condensed sans on tiles | extra-expanded grotesque + serif italic | extra-condensed italic caps | fat display caps, skewed |
| Composition | orthogonal rows, a board | editorial spread, off-centre gutter | lower thirds and plates over a full-bleed photo | diagonal slash, tilted panels |
| Motion | rotate-X flips, stepped, sequential | slides, stamps, misregistration, overprint | sheared wipes, continuous, eased | hit-stop, hard cuts, shake, `steps()` |
| Photo | amber-toned, dot-matrix mask | halftone duotone on paper | full colour, graded, vignette | high-contrast B/W with colour slab |

---

## 2. `solari` — Solari

**Inspiration:** Solari di Udine split-flap boards and the amber signage of a 1970s railway concourse. **Feeling:** the room goes quiet and watches a board decide somebody's fate, one flap at a time.

**Seed-derived:** hue 45 gives the single amber. A doubled letter opens the seed, so the house motif is a double hairline. Digit pairs give 6 flap frames per character, a 36% stream column, a 45ms column stagger and 9 visible board rows.

### Tokens

```
--bg #0C0B09        --surface #151310     --surface-2 #1C1A16
--ink #F2EBDD       --muted #8C8472       --line #2B2822
--accent #FFC20A    --accent-ink #0C0B09  --accent-2 #F2EBDD
--good #9BD15B      --bad #E5553B         --warn #FFC20A
--font-display "Barlow Condensed" (500, 600, 700)
--font-body    "Barlow" (400, 500, 600)
--font-mono    "IBM Plex Mono" (400, 500)
--radius 2px   --radius-sm 1px
--shadow 0 1px 0 #000, inset 0 1px 0 rgba(242,235,221,.04)
--ease-snap cubic-bezier(.3,0,.1,1)
extras: --flap #1C1A16  --flap-seam #050504  --flap-ms 45ms
```

Shell texture: flat `--bg` with a 3px-pitch horizontal line pattern at 2.5% opacity. No gradients anywhere in this theme.

**The flap.** One character per tile. Tile is `--flap`, 2px radius, a 1px `--flap-seam` line across the exact middle, character in `--ink` (amber only for the live bid value and the leader row). A change cycles through 6 intermediate characters at 45ms each using a top-half `rotateX(0 to -90deg)` then bottom-half `rotateX(90 to 0deg)`, `transform-origin` on the seam. Columns stagger 45ms left to right. Build it once as `<Flap value>` and `<FlapRow text length>`; everything in this direction is made of it.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid digits | 216px (20vh) | Barlow Condensed 700, 4 tiles, amber |
| Player name | 92px (8.5vh) | Barlow Condensed 600, caps, flap row |
| Stream rows | 40px (3.7vh) | Barlow Condensed 500, caps |
| Labels, column heads | 15px (1.4vh) | IBM Plex Mono 500, caps, 0.14em tracking, `--muted` |
| Timer digits | 64px (6vh) | IBM Plex Mono 500 |

### Stage layout

```
+----------------------------------------------------------------------------------+
| TINKERFOOTBALL · AUCTION            LOT 07 / 42                    LIVE  20:41:07 |  5%
+==================================================================================+  double hairline
| BIDS                    36% |  PLAYER                                       64%   |
| TIME   TEAM           TKN   | +-----------------+  M A R C U S                    |
| ---------------------------  | |                 |  V A N C E          (flap row)  |
| 20:41 >NEON STRIKERS   180  | |  photo 4:5      |  "THE BULLET"                   |
| 20:40  RED TITANS      170  | |  amber tone,    |  FWD · NO 9 · OVR 88            |
| 20:40  NEON STRIKERS   160  | |  dot mask       |  PAC 91  SHO 86  PAS 74 ...     |
| 20:40  GOLDEN HAWKS    150  | |                 |                                 |
| 20:39  RED TITANS      140  | +-----------------+---------------------------------+
| 20:39  BLUE THUNDER    130  |  CURRENT BID                     LEADER             |
| 20:39  RED TITANS      120  |  [0][1][8][0] TKN                [NS] NEON STRIKERS |
| 20:38  NEON STRIKERS   110  |  |||||||||||||||||||||.........  00:19              |
| 20:38  GOLDEN HAWKS    100  |  (30 segment timer)                                 |
+==================================================================================+
| NS 820 4/10 | RT 760 2/10 | BT 1000 0/10 | GH 910 1/10 | SW 1000 0/10 | AP 1000   |  11%
+----------------------------------------------------------------------------------+
| NEXT  08 D. OKAFOR DEF 81 · 09 L. MARSH GK 77 · 10 ...                  SOLD 06  |  5%
+----------------------------------------------------------------------------------+
```

- Stream: 9 rows. The leader row has a `>` marker, a 6px team-colour bar on its left edge and amber TKN digits. All other rows are `--ink` at 70%.
- Team colour appears as a 6px edge bar and a 28px square crest tile (monogram in Barlow Condensed 700 on primary). It never tints a whole row. The board stays monochrome and the team colours stay precious.
- Photo: `grayscale(1) contrast(1.15)`, an amber `mix-blend-mode: multiply` layer, then a 4px-pitch radial-gradient dot mask so it reads as a dot-matrix panel. 1px `--line` frame.
- Timer: 30 vertical segments, one per second, amber. Last 10s: remaining segments turn `--ink` (white). Last 5s: each second, the remaining segments blink once (off for 90ms).
- Budgets strip: six cells, each a crest tile, tokens left as flap digits, squad `n/10`, and a 2px bar of budget remaining.
- Phone: board header, photo left with flap name right, bid tiles full width, segment timer, three stream rows, budgets as a swipe row of cells.

### Bid choreography (1160ms)

| t (ms) | What happens |
|---|---|
| 0 | Leader row's `>` and team bar switch off (hard cut). Every stream row shifts down one row height in 180ms, `--ease-snap`. The last row flips to blank and unmounts. |
| 0 | A **bid slat** enters across the full stage width at 42% height, 18vh tall: a solid team-primary bar, `clip-path` wipe from left, 160ms. |
| 80 | On the slat: crest tile, then team name in flap tiles (Barlow Condensed 700, 11vh), resolving left to right at 45ms per column. Team name ink is `readableInk(primary)`. |
| 120 | New top stream row flips in: time, team, amount. |
| 200 | Current bid tiles begin cycling. Only the digits that changed flip. Amber. |
| 200 | On the slat's right end: `+10` (the delta) in IBM Plex Mono 5vh, then the new value in tiles at 11vh. |
| 470 | Bid tiles settle. A single 1px amber line sweeps under the bid value, 200ms. This is the value highlight: the amber tiles are the only saturated element on the board. |
| 470 | Timer: all 30 segments relight left to right, 8ms apart. |
| 900 | Slat exits with a `clip-path` wipe to the right, 260ms. |
| 1160 | Leader plate (right of bid) has flipped to the new team: crest tile and name. Done. |

- **Knock-off:** the previous leader's name on the leader plate flips to blank tiles before the new name resolves, and their stream row loses the marker and dims to 70%. Nothing else. The mechanical blanking is the drama.
- **Rapid bids:** the slat stays in place and only its contents re-flip (colour hard-cuts to the new team). Flap targets are replaced mid-cycle and the tiles keep cycling without restarting. Burst mode: slat height drops to 10vh and a mono counter `x3` sits at its left end.

### Sold ceremony (4400ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | Every tile on the board flips to blank in a wave from top-left to bottom-right, 500ms total. The board is dark except the photo. |
| 500 | Hold on a blank board for 200ms. |
| 700 | The board becomes one giant 3-row display, centred. Row 1 resolves to `SOLD` in amber tiles, 26vh, letter by letter with 90ms stagger. |
| 1300 | Row 2 resolves to the player's name in `--ink` tiles, 12vh. |
| 1800 | Row 3: the team name resolves in tiles, and as each tile lands it takes the team's primary colour as its background (the only time a tile is coloured). Crest tile leads the row. |
| 2500 | Price row: four amber tiles spin continuously for 500ms, then lock one at a time, right to left, on the final price. `TKN` label in mono. |
| 3200 | One confetti burst from the top edge in team colours, rectangular particles only, low spread, gravity 1.4, so it reads as falling flaps. |
| 3200 to 4000 | Hold. Budgets strip (still visible at the bottom) updates the buyer's cell: tokens flip down, squad count flips up. |
| 4000 | All tiles flip to blank, 400ms. Stage goes to idle or the next nomination. |

### Other states

- **Nominate:** lot number flips up by one. Photo cross-fades through blank (120ms out, 180ms in). Name, position and stats flap rows resolve top to bottom, 60ms apart. Bid tiles flip to the base price. Stream rows blank out in a wave. About 900ms total.
- **Unsold:** the name row flips to `UNSOLD` in `--ink` (not amber, not red), the bid tiles to `----`, hold 1400ms, then everything blanks. The photo's amber tone layer fades to grey. No overlay, no colour.
- **Idle:** the board shows the wordmark in tiles on row 1, `NEXT LOT` and the next player's name on row 2, and budgets as normal. Every 6s one random tile on the board does a single stray flip.
- **Paused:** the timer segments freeze and dim to 40%. The status cell top-right flips from `LIVE` to `HELD`. A flap row across the stream header reads `AUCTION HELD`. Nothing dims the whole stage.
- **Ambient:** the clock in the header ticks. One stray flip every 6s when idle only. Nothing else moves between events.
- **Reduced motion:** tiles change with a 120ms cross-fade, no rotation or cycling. The slat fades in and out.

### Shell notes

Navbar: a board header, 1px `--line` bottom plus the double hairline, links in Barlow Condensed 600 caps with the active link in amber and a `>` marker. Buttons: rectangular tiles, 2px radius; primary is amber fill with black text; press shifts 1px down. Panels: `--surface`, 1px `--line`, no shadow, column headers in mono caps. Tables are the hero of this theme: fixtures and standings render as departure boards with row hairlines. Badges are mono caps text with a leading 6px square.

### Don'ts

- No second accent. Amber is the only saturated theme colour; team colours appear only as edge bars, crest tiles and the sold row.
- No fake 3D: no drop shadows under tiles, no glossy highlights, no skeuomorphic screws or rivets.
- Never animate a number by counting up. Numbers flip.
- No rounded corners above 2px, no pills.
- Do not flip tiles for decoration. A flip means data changed (the idle stray flip is the single exception).

---

## 3. `matchday-press` — Matchday Press (LIGHT)

**Inspiration:** two-colour risograph matchday programmes, Panini sticker albums and rubber-stamped ticket stubs. **Feeling:** the auction is being printed in front of you, and every sale gets stuck into the album.

**Seed-derived:** hue 9 gives vermilion and hue 190 gives petrol, the two "drums" of the press. Digit pair `01` sets a 1 to 2px misregistration offset; pair `90` gives the 90-degree rotated spine text that runs up the gutter. The seed opens in lowercase, so this is the one direction with a lowercase serif voice.

### Tokens

```
--bg #F1EBDD        --surface #F8F3E8     --surface-2 #E6DECB
--ink #16130F       --muted #6F675A       --line #16130F
--accent #F14122    --accent-ink #16130F  --accent-2 #096071
--good #096071      --bad #F14122         --warn #B8860B
--font-display "Archivo" (800, 900; width axis at 125 for display)
--font-body    "Archivo" (400, 500, 600; width 100)
--font-mono    "DM Mono" (400, 500)
extra font:    "Instrument Serif" (400 italic) for nicknames, captions, the word "to"
--radius 0px   --radius-sm 0px
--shadow 4px 4px 0 #16130F
--ease-snap cubic-bezier(.2,.9,.25,1)
extras: --paper-grain (SVG feTurbulence, 6% opacity, multiply)  --misreg 2px
```

Shell texture: `--bg` with the paper-grain overlay fixed to the viewport. Lines are 1.5px solid `--ink`. Colour layers that overlap use `mix-blend-mode: multiply`, so vermilion over petrol makes a dark overprint, as on a real riso.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 280px (26vh) | Archivo 900 width 125, `--ink`, tracking -0.03em |
| Player name | 104px (9.6vh) | Archivo 900 width 125, caps, two lines, leading 0.88 |
| Nickname | 44px (4vh) | Instrument Serif italic, vermilion |
| Stream amount | 44px (4vh) | Archivo 800 width 125 |
| Stream team, labels | 17px (1.6vh) | DM Mono 500 caps, 0.08em |
| Spine text | 15px (1.4vh) | DM Mono caps, rotated 90deg |

### Stage layout

Off-centre spread. The gutter sits at 33%, and the bid value deliberately crosses it.

```
+----------------------------------------------------------------------------------+
| TINKERFOOTBALL — OFFICIAL AUCTION PROGRAMME   No. 07 of 42    PRICE: 10 TKN A BID |  5%
+---------------------------+-+----------------------------------------------------+
| THE LEDGER            33% |S|                                   +---------------+ |
| ------------------------- |P|  MARCUS                           |   (vermilion  | |
| 180  [NS] Neon Strikers   |I|  VANCE                            |    disc)      | |
| ·························|N|  "the Bullet"                     |  photo 4:5,   | |
| 170  [RT] Red Titans      |E|                                   |  halftone     | |
| 160  [NS] Neon Strikers   | |  FWD   No.9   OVR 88              |  petrol       | |
| 150  [GH] Golden Hawks    |T|  ---------------------------      |  duotone,     | |
| 140  [RT] Red Titans      |I|  pace 91 ======================   |  rotated -2°  | |
| 130  [BT] Blue Thunder    |M|  shoot 86 ===================     |               | |
| 120  [RT] Red Titans      |E|                                   +---------------+ |
+---------------------------+R+                                                     |
| THE KITTY                 | |  CURRENT BID                                        |
| NS 820 ████████░░  4/10   | |  180          tokens — held by [NS] Neon Strikers   |
| RT 760 ███████░░░  2/10   | |  ^ value starts left of the gutter, overprints it   |
| ... 6 rows                | |                                                     |
+---------------------------+-+----------------------------------------------------+
| NEXT UP: 08 D. Okafor (DEF) · 09 L. Marsh (GK) · 10 ...            6 SOLD · 35 TO GO |  5%
+----------------------------------------------------------------------------------+
```

- The gutter is the timer: a vertical 28px ruler with 30 tick marks. A vermilion bar drains downward. Spine text beside it reads `30 SECONDS ON THE CLOCK` rotated 90deg. Last 10s: the bar gains a petrol overprint (multiply). Last 5s: the seconds number prints large (12vh, Archivo 900) at the foot of the gutter and re-stamps each second (scale 1.15 to 1, 120ms).
- Ledger: 7 rows, each a ticket stub: amount large on the left, crest and team name on the right, a dotted perforation line between rows. The top stub has a vermilion left edge and is 1.25x tall.
- Crest: a circle sticker, primary fill, monogram in Archivo 900, 1.5px ink outline, with a thin white sticker border.
- Photo: greyscale, `contrast(1.3)`, a halftone dot mask (radial-gradient, 5px pitch, rotated 15deg), tinted petrol via multiply, sitting on a vermilion disc offset 6% right and up. The photo block is rotated -2deg and has the hard `--shadow`. A second copy of the halftone in vermilion is offset by `--misreg` to give the misregistration fringe.
- The Kitty (budgets): six rows with a solid bar per team in its primary colour, ink outline, tokens left in Archivo 800.
- Phone: masthead, photo with disc at 34% height and name overlapping its lower edge, bid value full width, horizontal timer ruler, three stubs, the Kitty as swipeable chips.

### Bid choreography (1240ms)

| t (ms) | What happens |
|---|---|
| 0 | A **bid ticket** slides in from the left edge: a 44vw by 30vh paper ticket with notched ends, solid team-primary fill, rotated -4deg, travelling to rest at 30% from left, 46% from top. 220ms, `--ease-snap`, 12px overshoot. It lands over the gutter and the left of the info column, clear of the photo. |
| 60 | Ledger stubs shift down one row, 200ms. The bottom stub slides off and unmounts. The old top stub loses its vermilion edge and shrinks to normal height. |
| 140 | On the ticket: crest sticker, team name in Archivo 900 width 125 (6vh), and `BIDS` in Instrument Serif italic. |
| 220 | The value is **stamped** onto the ticket's right half: scale 1.6 to 1 and opacity 0 to 1 in 110ms, rotated 3deg, Archivo 900 at 16vh, in `readableInk`. At impact the whole ticket nudges 4px down and back (80ms). |
| 300 | The main current-bid value reprints: old number slides up and out behind a clip, new number slides up in, 180ms. For 260ms a vermilion ghost of the new number sits offset 6px right and down, then snaps into register. A vermilion highlighter bar (0.5em tall, multiply) draws left to right under the number in 200ms and stays until the next bid. |
| 330 | New top stub drops into the ledger from above with a 2deg settle. |
| 420 | Timer bar snaps to full; the ruler ticks ripple top to bottom (30 ticks, 6ms apart). |
| 940 | Ticket exits: it tears away to the left, 300ms, rotating to -9deg. |
| 1240 | "held by" line has swapped. Done. |

- **Knock-off:** the previous holder's crest and name in the "held by" line get a vermilion strike-through drawn left to right (140ms), then the line slides down and out as the new one slides in from above.
- **Rapid bids:** the ticket does not exit. A new ticket for the new team slaps on top of the stack, offset 14px and rotated a different angle from the set (-4, 3, -2, 5). At most 3 tickets are visible; the oldest is removed. The stack tears away together 700ms after the last bid. Burst mode drops the name animation and stamps only crest plus value.

### Sold ceremony (4600ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | The stage content dims to 35% under a flat `--bg` layer (no blur). An **album page** rises from the bottom, 240ms: a cream page headed with the team name in Archivo 900, a team-primary band across the top, and a grid of 10 sticker slots (`max_squad_size`). Slots already filled show small greyed stickers for the existing squad count. The next empty slot is outlined with a dashed line and numbered. |
| 400 | The player **sticker** (the halftone photo, white sticker border, name strip at its foot, position and OVR in the corners) lifts from the stage photo position, scales up to 34vh tall and travels to centre screen, rotating from -2deg to 4deg, 420ms. |
| 900 | Hold for 250ms. The sticker hangs over the empty slot. |
| 1150 | The sticker is pressed down into the slot: scale to 0.94 then 1, rotation to 1deg, 160ms. The page nudges 6px. |
| 1300 | A rubber **SOLD** stamp hits across the sticker's lower third: Archivo 900 width 125, vermilion, inside a double-ruled rounded rectangle, rotated -11deg, scale 2.2 to 1 in 120ms. Ink texture via an SVG turbulence mask so the edges are uneven. Screen nudge 5px, 90ms. |
| 1700 | Right of the page, the receipt prints line by line (each line clips down in 120ms, 140ms apart): `SOLD` / `Marcus Vance` / *to* (Instrument Serif) / `[NS] Neon Strikers` / `for`. |
| 2400 | The price prints at 22vh in `--ink`, then gains its vermilion highlighter bar. A petrol circle is hand-drawn round it (SVG stroke-dashoffset, 300ms, slightly irregular path). |
| 2900 | Confetti: one burst of paper circles (hole-punch chads) in team primary, team secondary and ink, from behind the stamp. |
| 2900 to 4200 | Hold. A mono line under the receipt shows the team's remaining tokens and squad count after the purchase. |
| 4200 | The page turns: the whole overlay rotates on its left edge (rotateY 0 to -80deg with a darkening multiply layer), 400ms, revealing the stage. |

### Other states

- **Nominate:** the info column wipes with a horizontal "print head" bar travelling left to right (300ms); behind it the new name, position and stats are already in place. The new photo slides in from the right with the disc arriving 80ms earlier, and the photo settles at -2deg. Ledger stubs fall away downward, staggered 40ms. Programme number increments.
- **Unsold:** a petrol stamp `NO SALE`, same construction as the sold stamp but rotated 8deg, hits the photo. The photo slides out to the right with its disc. A stub reading `RETURNED TO POOL` in DM Mono drops into the ledger. 1600ms.
- **Idle:** the right side becomes a contents page: `NEXT IN THE RING` in Archivo 900, the next three players as small halftone stickers with numbers, and the count sold. The left keeps the Kitty at full height.
- **Paused:** a petrol band is taped diagonally across the timer gutter and bid block (two bands, -6deg, multiply) reading `PLAY SUSPENDED · PLAY SUSPENDED`. The timer bar hatches. Nothing else changes.
- **Ambient:** the paper grain shifts by a few pixels every 800ms (stepped, not smooth). The photo's misregistration offset drifts between 1 and 2px over 6s. Nothing else.
- **Reduced motion:** tickets and stamps fade in at final position and angle; no travel, no nudge, no page turn.

### Shell notes

Navbar: a masthead. Wordmark in Archivo 900 width 125, 1.5px ink rule below, links in DM Mono caps, active link carries a vermilion highlighter bar behind the text. Buttons: square, 1.5px ink border, hard 4px ink shadow that collapses to 0 with a 4px translate on press; primary is vermilion fill with ink text. Panels: `--surface`, 1.5px ink border, no radius, a DM Mono caption tab on the top-left edge. Tables: ruled ledgers with a dotted row separator. Badges: rubber-stamp style, 1.5px outline, slight rotation (-2deg) for status only. Player cards across the app are stickers with a white border.

### Don'ts

- No third theme colour. Vermilion, petrol, ink and paper only; overprint for anything darker. Team colours are the only visitors.
- No soft shadows, no blur, no opacity-based greys for text. Use `--muted` or ink.
- Do not rotate everything. Rotation is reserved for the photo, tickets, stamps and status badges, and stays between -11 and 8 degrees.
- No faux-vintage clichés: no coffee stains, no torn edges on panels, no typewriter font.
- Keep the body text large and plain. The theme is loud in display type and quiet everywhere else.

---

## 4. `deadline-day` — Deadline Day (DEFAULT)

**Inspiration:** transfer deadline day on a sports news channel: the yellow strap, the countdown clock, "DONE DEAL". **Feeling:** breaking news, every ten seconds, about someone in this room.

**Seed-derived:** hue 63 gives the volt yellow. The seed's first hue window was violet, which was rejected as the accent (an AI tell) and kept only as a cold lean in the night-blue ground at hue 229. Hue 14 gives the urgent orange-red. Digit pairs give a 39% stream column, a 7-degree shear on every plate, and a 260ms base duration.

### Tokens

```
--bg #0A0E1F        --surface #121833     --surface-2 #1B2347
--ink #F4F6FF       --muted #8A93B8       --line #283158
--accent #E9F425    --accent-ink #0A0E1F  --accent-2 #FF4B1F
--good #3DDC84      --bad #FF4B1F         --warn #E9F425
--font-display "Sofia Sans Extra Condensed" (700, 800, 900; italic 800, 900)
--font-body    "Sofia Sans" (400, 500, 700)
--font-mono    "Azeret Mono" (500, 700)
--radius 0px   --radius-sm 0px
--shadow 0 12px 32px rgba(3,5,14,.55)
--ease-snap cubic-bezier(.16,1,.3,1)
extras: --shear -7deg   --plate #F4F6FF   --plate-ink #0A0E1F   --dur 260ms
```

Shell texture: `--bg` with a field of 7-degree diagonal hairlines (1px every 14px, 3% opacity) and one large radial lift of `--surface-2` behind the hero area (static, not animated). The **plate** is the atom: a parallelogram (`transform: skewX(var(--shear))` on the container, counter-skew on the content) in one of three fills: white `--plate` with dark ink, volt with dark ink, or `--surface` with light ink.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 248px (23vh) | Sofia Sans Extra Condensed 900 italic, on a volt plate |
| Player name | 128px (11.8vh) | 900 italic caps, surname; first name at 44% size, weight 700, above |
| Leader team name | 60px (5.5vh) | 800 caps on a white plate |
| Stream row | 38px (3.5vh) | 800 caps; amount in Azeret Mono 700 |
| Clock | 96px (9vh) | Azeret Mono 700, in a volt box |
| Labels | 16px (1.5vh) | Sofia Sans 700 caps, 0.12em |

### Stage layout

The photo is full-bleed on the right; graphics sit over it like a broadcast.

```
+----------------------------------------------------------------------------------+
| [TF] AUCTION LIVE /// LOT 07 OF 42 /// 6 SOLD /// 35 REMAINING       | 00:19 |    |  7%  volt clock box top-right
+-------------------------------+--------------------------------------------------+
| LATEST BIDS               39% |                                                  |
| /NS NEON STRIKERS      180/   |                  full-bleed photo, right 61%,    |
|  /RT RED TITANS       170/    |                  face in upper-right third,      |
|  /NS NEON STRIKERS    160/    |                  graded cool, left edge fades    |
|  /GH GOLDEN HAWKS     150/    |                  into --bg                       |
|  /RT RED TITANS       140/    |                                                  |
|  /BT BLUE THUNDER     130/    |   FWD · 9 · OVR 88   (three small plates)        |
|                               |   Marcus                                         |
| UP NEXT                       |   VANCE                                          |
|  08 OKAFOR DEF 81             |   "THE BULLET"                                   |
|  09 MARSH  GK 77              | /------------------------------------------------/
|                               | / CURRENT BID / 180 TKN / [NS] NEON STRIKERS    /   16%  lower third
+-------------------------------+--------------------------------------------------+
| /NS 820 ▮▮▮▮▮▮▮▮ 4/ /RT 760 ▮▮▮▮▮▮▮ 2/ /BT 1000 ▮▮▮▮▮▮▮▮▮▮ 0/ /GH 910/ /SW/ /AP/  |  9%
+----------------------------------------------------------------------------------+
```

- Lower third: three joined plates. Label plate (`--surface`), value plate (volt, 23vh digits, overflowing the bar's top edge by 30%), leader plate (white, with a 12px team-primary slab on its left and the crest).
- Stream: 6 straps, each a sheared plate: crest chip in team primary, team name, amount right-aligned in mono. The top strap is white, the rest `--surface` with a 6px team-primary left slab. Each strap is indented 10px more than the one above, following the shear.
- Crest: a shield (SVG path) split diagonally at 7 degrees, primary above, secondary below, monogram in 900 italic.
- Photo: full colour, `contrast(1.08) saturate(0.9)`, a `--bg` gradient from the left covering 35% of its width, a bottom gradient under the lower third, and a 4% noise layer. A 14vw team-colour bar in the leader's primary sits behind the photo's left edge and changes with the leader.
- Clock: volt box with dark mono digits, top right. Last 10s: box turns `--accent-2` with white digits. Last 5s: the box scales 1 to 1.08 to 1 on each second (120ms) and a thin `--accent-2` line drains across the full top edge of the stage.
- Budgets: six plates in a row, each with crest, tokens left (mono), a 10-cell squad meter, and a hairline budget bar.
- Phone: clock strip, photo top 40% with name over its lower edge, lower third stacked as two rows (value plate full width, leader plate below), three straps, budgets as a swipe row.

### Bid choreography (1180ms)

| t (ms) | What happens |
|---|---|
| 0 | **Colour wipe:** a full-height sheared slab of team primary enters from the left edge and crosses the stream column and 12% into the photo side (to 51% of width), 180ms, `--ease-snap`. A 3vw white slab trails it by 40ms. It never reaches the face. |
| 100 | On the slab: shield crest scales 0.6 to 1 (160ms, overshoot), team name in 900 italic caps at 13vh, tracking animating from 0.06em to 0, and the label `NEW BID` in a white plate above. |
| 180 | **Value slam:** on the lower third, the volt value plate scales 1 to 1.14 to 1 (220ms), the old number exits upward with 8px of motion blur faked by a 2-copy ghost, and the new number drops in from above with a 10% overshoot. A white flash layer on the plate goes from 70% to 0 over 240ms. |
| 180 | A `+10` chip (white plate, mono) pops at the value plate's top-right corner and holds for 700ms. |
| 260 | Stream: the new white strap wipes in at the top from the left (200ms). Existing straps shift down. The former top strap turns from white to `--surface` as it moves. The bottom strap wipes out to the left. |
| 300 | Leader plate: the old team is knocked off (see below) and the new crest and name wipe in from the left. The team-colour bar behind the photo wipes to the new colour bottom to top. |
| 340 | Clock: digits snap to 30, the box flashes white for 80ms, and the top-edge line (if showing) retracts. |
| 780 | Slab exits: it continues its travel rightward as a thin 4vw sliver that crosses the rest of the stage in 240ms and leaves at the right edge. The team name clips out with it. |
| 1180 | Done. |

- **Knock-off:** the previous leader's name plate shears a further 10 degrees and slides right and out behind the lower third's edge in 160ms, while a small `OUTBID` tag in `--accent-2` flashes on their stream strap and on their budget plate for 600ms.
- **Rapid bids:** a new bid's slab enters over the current one from the left, covering it (layered, like stacked wipes); the old slab is removed once covered. The value plate retargets instantly. Burst mode: slab width drops to the stream column only, the name is replaced by crest plus team monogram at 16vh, and a `BIDDING WAR` plate in `--accent-2` holds at the top of the stream until 2s pass without a bid.

### Sold ceremony (4500ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | Three sheared slabs wipe across the full screen from left to right, 70ms apart, 380ms total: volt, white, then `--bg`. The stage is now covered by `--bg`. |
| 380 | `DONE DEAL` in 900 italic, volt, 30vh, enters from the right with its tracking collapsing from 0.2em to -0.01em, and comes to rest top-left. 280ms. A white hairline draws beneath it. |
| 800 | The player panel wipes in on the left-centre: the photo in a sheared frame (34vw by 50vh), name in white 900 italic over its lower edge, position and OVR plates. |
| 1200 | A volt arrow (three chevrons) fires from the photo toward the right, 200ms. The chevrons then loop a subtle 3-step shimmer. |
| 1400 | The team panel wipes in on the right: a full-height slab of team primary, the shield crest at 30vh scaling 0.7 to 1 with overshoot, team name in 900 italic caps at 11vh, `readableInk`. |
| 2000 | The fee plate (volt) wipes in across the bottom, 20vh tall: `FEE` label, then the price counts from 0 to the final value in 600ms with an ease-out, landing with a 1.1 scale snap and a white flash. Counting is acceptable here and only here: it is a broadcast totaliser. |
| 2650 | Confetti: two cannons from the bottom corners, angled inward, in team primary, team secondary and white. |
| 2650 to 4000 | Hold. A ticker line at the very bottom scrolls one sentence: `NEON STRIKERS NOW HAVE 5 OF 10 PLAYERS AND 640 TKN REMAINING`. |
| 4000 | The same three slabs wipe across in reverse order and direction, revealing the stage. 500ms. |

### Other states

- **Nominate:** an `--accent-2` strap `NEXT LOT` wipes across the top of the photo area (600ms hold). The photo slides in from the right, 10% oversize, settling over 500ms. The first name wipes in, then the surname with its tracking collapsing. Position plates stagger in at 60ms. The lower third's value plate flips to the base price and the leader plate reads `AWAITING FIRST BID` in `--muted`. Straps wipe out to the left, staggered 30ms. About 1000ms.
- **Unsold:** the photo desaturates to greyscale over 300ms. A white plate with dark text `NO DEAL` wipes across the lower third in place of the value. The name dims to `--muted`. Hold 1300ms, then the photo slides out right. No red, no cross.
- **Idle:** the photo area shows the diagonal hairline field and a large `STAND BY` in 900 italic outlined text (1.5px stroke, no fill), with a `NEXT: <name>` plate beneath. The header ticker keeps running. The stream column shows the last 6 sales as straps (`OKAFOR to RED TITANS 240`).
- **Paused:** the clock box turns white with dark `HOLD` text. A white strap `AUCTION PAUSED` sits on the lower third's top edge. The photo dims to 70%.
- **Ambient:** the header ticker scrolls at 40px/s. The photo drifts with a 1.00 to 1.03 scale over 20s, alternating. The live dot pulses at 1Hz. Nothing else.
- **Reduced motion:** wipes become 150ms fades. The ticker is static and shows the lot line only. No photo drift, no counting (the fee appears at its final value).

### Shell notes

Navbar: `--bg`, a 3px volt line along the top edge of the page, wordmark in 900 italic, links in Sofia Sans 700 caps; the active link sits on a volt sheared plate with dark text. Buttons: sheared plates with counter-skewed labels; primary is volt, quiet is `--surface-2` with a 1px `--line`; hover shifts 3px right, press flashes white for 80ms. Panels: `--surface`, no radius, no border, a 4px volt or team-primary slab on the left edge and a caps header. Tables: straps with alternating `--surface` and `--surface-2`, the leader row on a white plate. Scoreboard: two team plates meeting a volt score box. Shear only containers that hold one line of text; forms, inputs and multi-line panels stay rectangular.

### Don'ts

- No glow, no neon bloom, no glass panels. Plates are opaque and flat.
- Volt is for one thing per screen: the current value, the primary action or the active nav item.
- Do not shear body text, inputs, or anything taller than one line. Counter-skew every label.
- Do not let any wipe cross the player's face during a bid; only the sold ceremony may cover it.
- No fake channel branding, real broadcaster logos or "BREAKING NEWS" in red-and-white.

---

## 5. `knockout` — Knockout

**Inspiration:** arcade fighting-game versus screens, hit sparks and K.O. cards, drawn with the flat, jagged graphic language of a manga splash page. **Feeling:** every bid is a punch thrown across the room, and the crowd shouts at each one.

**Seed-derived:** hue 93 gives the lime, and hue 300 nudged by 28 (4 x 7, the seed's trailing digit, to keep clear of purple) gives hot pink at 328. The leading digit 9 sets a -9 degree slash that organises the whole layout. The `00` pair means zero easing on impacts: `steps()` timing and hit-stop. The seed's four z's give the zigzag edge.

### Tokens

```
--bg #0A0A0C        --surface #17171B     --surface-2 #222228
--ink #FFFFFF       --muted #9A9AA6       --line #FFFFFF
--accent #FF2E9D    --accent-ink #0A0A0C  --accent-2 #81FF1A
--good #81FF1A      --bad #FF2E9D         --warn #FFE600
--font-display "Bowlby One" (400)
--font-body    "Schibsted Grotesk" (400, 600, 800)
--font-mono    "Space Mono" (700)
--radius 0px   --radius-sm 0px
--shadow 6px 6px 0 #FFFFFF
--ease-snap cubic-bezier(.2,1.4,.3,1)
extras: --slash -9deg   --hitstop 70ms   --halftone (radial-gradient dots, 6px pitch)
        --zig (clip-path polygon, sawtooth, 14px teeth)
```

Shell texture: flat `--bg` with a large halftone dot field fading in from the bottom-right corner (white dots at 6% opacity, dot size shrinking toward the centre). Panels are flat fills with 3px white outlines and hard offset shadows. Pink is the house colour for chrome; lime is reserved for money and "hit" confirmations.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 260px (24vh) | Bowlby One, lime, 4px `--bg` stroke, hard 8px white shadow, rotated -9deg |
| Player name | 110px (10.2vh) | Bowlby One caps, white on a pink zigzag slab, rotated -9deg |
| Round timer | 120px (11vh) | Bowlby One, white, in a black box with 3px white outline |
| Stream row | 34px (3.1vh) | Schibsted Grotesk 800 caps; amount in Space Mono 700 |
| Combo counter | 72px (6.7vh) | Bowlby One, pink |
| Labels | 16px (1.5vh) | Space Mono 700 caps |

### Stage layout

A -9 degree slash divides the screen. Bids live on the dark side, the player on the bright side.

```
+----------------------------------------------------------------------------------+
| NS ████████░░ 820 | RT ███████░░░ 760 | BT ██████████ |[ 19 ]| GH █████████░ | SW ██████████ | AP ██████████ |  9%
|      (six team "health bars" = budget left; round timer centred)                  |
+-----------------------------------+----------------------------------------------+
| BID LOG                      38% /                                               |
|  NS  NEON STRIKERS    180  << /        (bright side: team colour of the leader,  |
|  RT  RED TITANS       170    /          halftone fading across it)               |
|  NS  NEON STRIKERS    160   /                                                    |
|  GH  GOLDEN HAWKS     150  /               photo, B/W high contrast,             |
|  RT  RED TITANS       140 /                clipped to a slashed quadrilateral,   |
|                          /                 3px white outline, 6px hard shadow    |
|  9 HIT COMBO            /                                                        |
|                        /        FWD  #9  OVR 88                                  |
|   1 8 0  TKN          /       /MARCUS VANCE/   (pink zig slab, -9°)             |
|   (lime, -9°)        /         "THE BULLET"                                      |
|   LEADER: [NS] NEON STRIKERS                                                     |
+----------------------------------------------------------------------------------+
| NEXT: 08 OKAFOR · 09 MARSH · 10 ...                         ROUND 07/42 · 6 K.O. |  6%
+----------------------------------------------------------------------------------+
```

- The slash runs from 44% at the top to 32% at the bottom. The dark side is `--bg`. The bright side is filled with the **current leader's primary colour** (or `--surface-2` before the first bid), with the halftone field over it. This is the largest team signal of any direction: the room knows who leads from the colour of half the screen.
- Budget health bars: one per team across the top, three each side of the timer. Fill is team primary, white 3px outline, sheared -9deg. On a purchase the bar drains with a white "damage" segment that lingers 400ms, then collapses. The current leader's bar is 1.2x tall.
- Round timer: two digits in a box, centre top. Last 10s: digits turn pink. Last 5s: each second the box jolts 4px (one frame) and the digits scale 1.25 to 1 in `steps(3)`.
- Stream: 5 rows on the dark side, each a sheared white-outlined slab; the top row is filled white with dark text and a lime `<<` marker.
- Combo counter: `bid_count` rendered as `N HIT COMBO`, pink, rotated -9deg. It punches (scale 1.4 to 1, `steps(4)`, 160ms) on every bid.
- Crest: a hexagon badge, primary fill, 3px white outline, monogram in Bowlby One.
- Photo: `grayscale(1) contrast(1.5) brightness(1.05)`, clipped to a quadrilateral whose left edge follows the slash, sitting on the team-colour ground. A halftone overlay darkens its lower third so the name slab reads.
- Phone: health bars become a 3x2 grid with the timer between rows, photo on a short slashed panel, bid value and leader below, combo counter beside the value, three stream rows.

### Bid choreography (1100ms)

| t (ms) | What happens |
|---|---|
| 0 | **Hit-stop:** everything freezes for 70ms (ambient animation paused). A white full-screen flash at 85% opacity for exactly 1 frame, then 0. |
| 70 | **Slash panel:** a jagged-edged band of the bidding team's primary cuts diagonally across the screen along the slash line, from bottom-left to top-right, 22vh thick, with zigzag edges and a 3px white outline. It arrives in `steps(3)` over 90ms. The bright side's fill switches to the new team's colour underneath it at the same moment (hard cut). |
| 70 | Screen shake on the stage root: 8px, 3 jolts, 150ms, `steps(6)`. |
| 120 | On the band: hexagon crest (scale 2 to 1, `steps(3)`), team name in Bowlby One at 12vh in `readableInk`, and four speed lines trailing left. |
| 160 | **Value hit:** the lime bid number is replaced by hard cut, at scale 1.5, then drops to 1 in `steps(4)` over 140ms. Behind it a 12-point starburst (SVG polygon, white fill, lime outline) scales 0 to 1.2 to 0 over 300ms and rotates 20deg. A `+10` in Space Mono pops off to the upper right and falls with gravity for 500ms. |
| 160 | Combo counter punches and increments. |
| 200 | Stream: the new row slams in from the left with 14px overshoot (`--ease-snap`, 160ms); others drop one slot by hard cut plus a 2-frame settle. |
| 260 | Timer snaps to 30 with a 1-frame white invert of its box. |
| 300 | The previous leader's health bar shakes horizontally (6px, 200ms) and gets a small pink `OUT!` tag for 600ms. The new leader's bar grows to 1.2x. |
| 760 | The band retracts along its own axis toward the top-right in `steps(4)`, 120ms, leaving 3 lingering speed lines that fade over 200ms. |
| 1100 | Done. |

- **Knock-off:** besides the health-bar shake, the leader line on the dark side has the old team's name hit by a pink strike slab that wipes across it (100ms) and takes the name off-screen with it to the left, as the new name punches in.
- **Rapid bids:** hit-stop is skipped when the previous bid was under 700ms ago (stacked freezes feel like lag). The band stays and hard-cuts its colour and name. Shake amplitude halves on each successive bid in a burst, floor 2px. Burst mode: the combo counter moves to screen centre at 14vh for the duration of the burst and a lime `RUSH!` tag sits under it; the band shows crest only.

### Sold ceremony (4300ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | Hit-stop 120ms. White flash, 2 frames. The stage inverts to black-on-white for 2 frames, then back. |
| 120 | Heavy shake, 14px, 240ms. Two black letterbox bars slam in from top and bottom (each 12vh), `steps(3)`. |
| 300 | `SOLD!` in Bowlby One, 38vh, white with a 6px black stroke and a pink hard shadow offset 12px, slams to centre from scale 3 to 1 in `steps(5)` over 180ms, rotated -9deg. A 16-point starburst in pink sits behind it. Radial speed lines (a conic-gradient mask, white on black) fill the background and rotate slowly. |
| 1100 | `SOLD!` shrinks and moves to the top-left in 200ms. The screen splits along the slash line with a 6px white seam. |
| 1300 | Left of the seam: the player portrait, B/W, punches in from the left (overshoot 24px), name on a pink zigzag slab beneath it. Right of the seam: a full block of team primary punches in from the right, hexagon crest at 28vh, team name in Bowlby One at 10vh. The two halves collide at the seam: on contact, a 1-frame white flash along the seam, a 6px shake and a ring of hit sparks (8 small white quads flying outward, 300ms). |
| 2000 | The price slams down across the seam at the bottom: lime, 26vh, rotated -9deg, digits arriving one at a time left to right, 70ms apart, each with a 1-frame scale pop. `TKN` in Space Mono. Then a white slab underline wipes in beneath it. |
| 2500 | Confetti: one wide burst from the seam's midpoint, mixed squares and stars (canvas-confetti shapes), in team primary, team secondary and white. |
| 2500 to 3900 | Hold. `<TEAM> WINS THE ROUND` in Space Mono caps on the lower letterbox bar. The team's health bar (still visible at the top) drains by the price with the white damage segment. |
| 3900 | The letterbox bars close to meet in the middle (`steps(4)`, 200ms), hold black for 80ms, then open on the stage. |

### Other states

- **Nominate:** letterbox bars pinch in 6vh for 300ms. `ROUND 08` in Bowlby One punches in at centre (scale 2 to 1, `steps(4)`), holds 500ms and cuts out. The photo slides in along the slash axis from the top-right with 20px overshoot. The name slab wipes in with its zigzag edge leading. The bright side resets to `--surface-2`. The combo counter resets to 0 with a 1-frame flicker. Then `BID!` in lime flashes once at centre for 300ms. About 1300ms.
- **Unsold:** `NO CONTEST` in Bowlby One, white with a black stroke, on a `--surface-2` zigzag slab across the centre at -9deg. The photo drops to 40% brightness and slides down out of its frame in `steps(5)`. No shake, no flash. 1500ms.
- **Idle:** an attract screen. `INSERT NEXT PLAYER` in Bowlby One, blinking on a 1s `steps(2)` cycle, over the halftone field; the next player's name beneath in Space Mono; health bars remain. The six team crests cycle one at a time on the bright side, 2s each, hard cuts.
- **Paused:** `PAUSE` in Bowlby One at 20vh, white, centred, over a 60% `--bg` layer on the stage with the halftone field visible through it. The timer box shows two dashes. No blinking here: a paused screen that blinks looks broken.
- **Ambient:** the halftone field on the bright side drifts diagonally at 6px/s. The leader's health bar has a slow 2-step shimmer. The slash seam has no animation. Shake and flashes never occur outside events.
- **Reduced motion:** no shake, no flash, no hit-stop, no invert. Bands and slams become 150ms fades at final position. The idle blink becomes a static label.

### Shell notes

Navbar: black, 3px white rule beneath, wordmark in Bowlby One, links in Space Mono caps; the active link is on a pink sheared slab. Buttons: flat fill, 3px white outline, 6px hard white shadow that collapses on press (translate 6px, shadow 0, 60ms, no easing); primary is pink with dark text; the confirm or pay action is lime. Panels: `--surface`, 3px white outline, no radius, with a Space Mono label tab offset above the top-left corner; one corner may be clipped at 9 degrees. Tables: plain rows with 1px white-at-20% separators; the leader row gets a lime left slab. Apply the -9deg rotation to headings and tags only. Body text, tables, forms and inputs stay level, in Schibsted Grotesk, at comfortable sizes: the admin screens must remain a calm tool inside a loud frame.

### Don'ts

- No pink-to-purple gradients and no neon glow. Every fill is flat; depth comes from hard offset shadows and outlines only.
- No pixel fonts, CRT scanlines, or game-controller iconography. The reference is the graphic design of versus screens, not retro nostalgia.
- Do not ease impacts. Slams use `steps()` or a single overshoot; anything floaty breaks the direction.
- Never shake outside a bid or sold event, and never above 14px. Halve it in bursts.
- Do not rotate body copy or anything interactive except single-word buttons.

---

## 6. Critic rubric

A fresh-context critic sees screenshots only (stage at 1920x1080, 1440x900, 1280x720 and 390x844; mid-BidFlash; three frames of the SoldCeremony; idle; paused; plus the home page, standings, admin controller and captain console). It scores each criterion 1 to 10 against "what a top broadcast or motion design studio would ship for this direction". Ship threshold: no criterion below 7, mean of 8 or more. For every score under 8 the critic must name the element, where it is, and a concrete fix.

### Universal criteria

| # | Criterion | Gaps to look for |
|---|---|---|
| 1 | **Three-second read** | From the back of a room, can you tell who is being sold, the current bid, who leads and how long is left? Is the bid value the largest thing on screen? Is anything competing with it? |
| 2 | **No scroll, full bleed** | Any scrollbar, clipped row, content running off the bottom, or large dead zones at any of the four sizes. Is the stage using the whole viewport or sitting in a centred column? |
| 3 | **World fidelity** | Does it look like the named inspiration, or like a dashboard wearing its colours? Would someone name the reference without being told? |
| 4 | **Typography** | Is the scale bold (at least 8:1 between the bid value and labels)? Correct families and weights loaded, not fallbacks? Tabular numerals? Long names handled without truncation or overflow? Tracking and leading considered on display type? |
| 5 | **Composition and grid** | Clear alignment lines, consistent gutters, intentional asymmetry. Flag anything floating, uneven padding, or boxes inside boxes inside boxes. |
| 6 | **Team identity** | Is the bidding team unmistakable in the BidFlash frame (colour, name and crest all present)? Do all six team colours stay legible with correct contrast ink? Are stock-photo logos gone from the stage? |
| 7 | **Bid moment** | In the mid-flash frame: is the value highlighted, the face unobstructed, and the frame composed rather than cluttered? Does it look like one designed frame of an animation? |
| 8 | **Sold ceremony** | Do the three frames show a progression with distinct beats? Are player, team and price all present by the final frame? Is it a ceremony in this direction's idiom, or generic confetti over a modal? |
| 9 | **Photo treatment** | Is the headshot integrated with a deliberate treatment and crop, or a rectangle pasted in a box? Faces not cropped badly at any size? |
| 10 | **Restraint and AI tells** | Purple or indigo gradients, glass panels, glow, gradient text, emoji, rounded white card grids, pill badges everywhere, icon-in-a-tinted-circle, centred hero with three cards, drop shadows on everything. Each one found costs a point. |
| 11 | **App-wide coherence** | Do home, standings, admin and captain screens belong to the same world as the stage, through type, panel style and nav, or are they the old layout recoloured? Are the admin and captain consoles no-scroll and usable? |
| 12 | **Phone layout** | Fits 390x844 without scroll, the bid value still dominates, bid button in the thumb zone on the captain console, nothing below 12px. |
| 13 | **State coverage** | Idle and paused look designed, not like an empty state with grey text. Empty stats do not leave holes. Zero-bid state reads correctly. |

### Direction-specific checks

- **`solari`**: Are characters really on individual tiles with a centre seam, on a consistent grid? Is amber the only saturated colour apart from team marks? Any soft shadow, gradient or rounded corner is a failure. Does the photo read as part of the board? Does the sold frame fill the board with tiles rather than float a modal?
- **`matchday-press`**: Does it look printed: visible grain, true overprint where colours overlap, a misregistration fringe, hard ink lines? Exactly two theme colours plus ink? Is the bid value crossing the gutter? Does the stamp have uneven ink edges, and does the album page show ten slots? Any soft shadow or blur is a failure.
- **`deadline-day`**: Are plates sheared consistently at 7 degrees with level text inside? Is volt used once per screen? Does the lower third read as broadcast-grade with tight joins and no gaps? Is the photo full-bleed and graded, not boxed? Does the `DONE DEAL` frame look like a television full-screen graphic?
- **`knockout`**: Is the slash a real compositional axis with elements aligned to -9 degrees, or just one tilted box? Are fills flat with hard shadows and zero glow? Does half the screen carry the leader's colour? Do the health bars read as budgets? Does the `SOLD!` frame have real impact (scale, starburst, speed lines) while admin screens remain calm and level?

### Motion review (for a critic given recordings or frame sequences)

- BidFlash total at or under 1400ms; value legible by 300ms; face covered for under 500ms.
- Five bids in three seconds: no pile-up, no stale numbers, no stutter, overlay stays composed.
- Timer refill is visible on each bid; last-10s and last-5s escalations both present.
- Ceremony between 3.5s and 5s, skippable, and the stage beneath is already correct when it lifts.
- Motion language matches the direction: flips (solari), stamps and slides (matchday-press), sheared wipes (deadline-day), stepped slams and hit-stop (knockout). Any generic fade-and-scale is a gap.
- Reduced-motion mode shows the same information with no travel, shake or flashing.

---

## 7. Appendix: seeds and derivations

Generated with `LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 48`. Method: read the digits in order; overlapping 2- and 3-digit windows (mod 360) propose hues; remaining digit pairs set layout ratios, angles and tempo; letter patterns (case of the first character, doubled letters, repeated letters) set type voice and motifs. The strings must not appear anywhere in the UI.

| Direction | Seed | Digits | Derivations |
|---|---|---|---|
| `solari` | `VVeRgESyK45OrSoE0u6PhDlZojgd9rCiUN8mBqAeFFJcTArk` | 4 5 0 6 9 8 | `45`: amber hue 45 and 45ms flap step. `06`: 6 flap frames; 30 + 6 = 36% stream column. `9`: 9 stream rows. Opening `VV` and `FF`: double-hairline motif. Mostly uppercase: all-caps board. |
| `matchday-press` | `lT9eDoY0KRSX1OEvqr9acIpLJIBUiJfpQKhYBLbg0PkMaiHb` | 9 0 1 9 0 | `9`: vermilion hue 9. `190`: petrol hue 190. `01`: 1 to 2px misregistration. `90`: rotated spine text. Lowercase opening: serif italic lowercase voice. Five digits only: the sparsest palette (two inks). |
| `deadline-day` | `OdRbLBd2tdYH6sbqOwMQlMoT3Ogn9I7HzhYZ3pQ4uyDRxebm` | 2 6 3 9 7 3 4 | `263`: violet, rejected as accent; 263 − 34 = 229 for the night-blue ground. `63`: volt hue 63. `734` mod 360 = `14`: orange-red hue 14. `39`: 39% stream column. `7`: 7-degree shear. `26`: 260ms base duration. |
| `knockout` | `yFuzClr9I3GOjTZqC0bzLIKUE0OweuGazNG7FAkzFTeiNmdH` | 9 3 0 0 7 | `93`: lime hue 93. `300` + 28 (4 x `7`): hot pink hue 328. `9`: -9 degree slash. `00`: zero easing on impacts (`steps()`, hit-stop). Four `z`: zigzag edges. |

A fifth string was generated and not used: `RmxdeHVubw8eu0xTvoFmQP5ofUdruoU6UMFkq2WfMGnDW42j`.

### Assumptions for the orchestrator

- The shared event hook, the theme switcher and the `readableInk` and monogram helpers (sections 0.2 and 0.3) are built once, before or alongside the four direction builds, so the directions do not each invent their own.
- Burst-mode thresholds, the 1400ms overlay budget and the admin press-and-hold controls are design decisions made here, not existing behaviour.
- Fonts named here are on Google Fonts; implementers should confirm each family and axis loads (Archivo's width axis and Sofia Sans Extra Condensed italics in particular) and report any substitution.

---

## 8. `tinker` — TinkerHub × TinkerSpace (LIGHT)

Registry: id `tinker`, order 5, `colorScheme: light`, folder `src/features/auction/experiences/tinker/`. Tagline: *The space between bids & goals.* Swatches `#FFFFFF` `#FFE816` `#F79CFF` `#C3FF16` `#000000`.

**Inspiration:** tinkerhub.org and tinkerhub.org/tinkerspace: the graph-paper zine, pixel headlines, pinned polaroids, manila-folder programme tabs, tape-like marquee ribbons, the notepad with a tea-cup stain. **Feeling:** the auction is happening on a maker's desk at TinkerSpace, and every signing gets pinned into a team's notebook. Broad takes considered: (1) desk notebook collage, (2) kiosk LED terminal, (3) manila folders, one per team, (4) maker-station pegboard with players on hooks, (5) 8-bit pitch with sprite players, (6) community corkboard. Picked 1 with 3 folded in: 2 is dark and repeats `solari`, 5 needs sprites we do not have, 4 and 6 are thinner versions of 1.

**Seed-derived** (`z4b7PsTGqPJ8z4WkNOBoPWgIayqs9WsWOlbJjKk1cvOqUXXS`, digits 4 7 8 4 9 1; never shown in UI). The palette is the brand's, so the seed sets composition and motion only. `4`: the polaroid sits at -4deg and every move runs in `steps(4)`. `7`: 7 log rows. `8`: 8px hard shadow. `84`: one motion frame is 84ms, and every duration below is a multiple of it. `4 7 8 4`: the sticker-pile angle set (-4, 7, -8, 4). `1`: 1px borders. `z4` appears twice: two marquee ribbons (pink top, yellow bottom). Closing `XX`: two crossed tape strips on anything pinned. Lowercase opening: handwritten asides are lowercase.

### Tokens

```
--bg #FFFFFF        --surface #FFFFFF     --surface-2 #FAF2DE (notepad cream)
--ink #000000       --muted #666666       --line #000000
--accent #FFE816    --accent-ink #000000  --accent-2 #F79CFF
--good #0B7A3E      --bad #D6004B         --warn #9A5B00   (darkened so they pass as text on white)
--font-display "Anton" (400)
--font-body    "Instrument Sans" (400, 500, 600, 700)   stands in for General Sans
--font-mono    "Space Mono" (400, 700)
extra fonts:   --font-pixel "Pixelify Sans" (500, 700)   --font-serif "Instrument Serif" (400 italic)   --font-hand "Caveat" (600, 700)
--radius 2px   --radius-sm 1px
--shadow 8px 8px 0 #000000
--ease-snap steps(4, end)
extras: --lime #C3FF16  --purple #5F5CE5  --lilac #C7AEE8  --periwinkle #AEBEE8  --orange #FD9800
        --good-fill #3CD377  --bad-fill #FF0059  --body-ink #2E2E2E
        --grid (two 1px linear-gradients, rgba(0,0,0,.07), 32px pitch)  --shadow-sm 4px 4px 0 #000  --shadow-pop 10px 10px 0 #FFE816  --frame 84ms
```

Shell texture: white with the `--grid` graph paper fixed to the viewport. Lines are 1px solid black. All fills are flat. Yellow never works as text on white, so `[data-theme="tinker"] .text-accent` renders as ink text on a yellow highlighter bar (0.55em tall, behind the lower half of the text). Brand status colours (`--good-fill`, `--bad-fill`, `--orange`) are fills with black text only.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 270px (25vh) | Pixelify Sans 700, ink, on a yellow slab |
| Player name | 112px (10.4vh) | Anton caps, two lines, leading 0.92 |
| Nickname, "by", "to", "&" | 48px (4.4vh) | Instrument Serif italic, `--lime` with 1px black stroke and a 3px 4px 0 black text-shadow |
| Log amount | 46px (4.2vh) | Pixelify Sans 700 |
| Log team, tab names | 24px (2.2vh) | Instrument Sans 700 |
| Handwritten notes | 32px (3vh) | Caveat 700, lowercase, rotated -3 to 3deg |
| Marquee | 26px (2.4vh) | Anton caps, 0.04em, `✦` separators |
| Labels, wallets | 17px (1.6vh) | Space Mono 700 caps, 0.06em |

### Stage layout

A desk seen from above. Notepad left, pinned polaroid right, a ribbon top and bottom. The left column is 38%.

```
+----------------------------------------------------------------------------------+
|▒ TINKERSPACE by TinkerHub ▒ FOOTBALL AUCTION ✦ STAY CURIOUS ✦ BID BOLDLY ✦ BE KIND. | 6% pink ribbon
+-------------------------------+--------------------------------------------------+
| BID LOG  (cream notepad,  38% |  lot no. 07 (sticker)             x tape   tape x |
|  spiral holes, ruled lines)   |  MARCUS                          +-------------+ |
| 180  [NS] Neon Strikers  <hl> |  VANCE                           | (o) pin     | |
| 170  [RT] Red Titans          |  "the Bullet"  (lime italic)     | photo 4:5   | |
| 160  [NS] Neon Strikers       |  FWD · No.9 · OVR 88             | full colour | |
| 150  [GH] Golden Hawks        |  pace  ■■■■■■■■■□ 91             | on a lilac  | |
| 140  [RT] Red Titans          |  shoot ■■■■■■■■□□ 86             | sunburst,   | |
| 130  [BT] Blue Thunder        |                                  | tilted -4°  | |
| 120  [RT] Red Titans   (stain)|                                  | "our no. 9" | |
+-------------------------------+  .--[NS] Neon Strikers--.        +-------------+ |
| THE WALLETS (six folder tabs) |  | CURRENT BID          |   <- arrow   "+10!"    |
| .-NS-. .-RT-. .-GH-.          |  |  180  tkn            |   yellow slab, 8px     |
| | 820| | 760| | 910|  4/10    |  '----------------------'   black shadow         |
| .-BT-. .-PV-. .-IW-.          |  ■■■■■■■■■■■■■■■■■■■■■■□□□□□□□□  22s  (30 blocks) |
+-------------------------------+--------------------------------------------------+
| NEXT UP ✦ 08 D. OKAFOR (DEF) ✦ 09 L. MARSH (GK) ✦ 6 SOLD · 35 TO GO ✦ MAKE IT COUNT | 5% yellow ribbon
+----------------------------------------------------------------------------------+
```

- Lockup, in type only: `TINKERSPACE` in Instrument Sans 700 caps with 0.18em tracking, and under it `by` in Instrument Serif italic followed by **Tinker** (700) Hub (400). It sits in a white chip with a 1px border at the left end of the pink ribbon, and the ribbon text scrolls behind it. In kiosk mode the chip flips to "Stay Curious" and back.
- Bid block: the value in pixel type on a flat yellow slab, 1px border, `--shadow`. The leader is a **folder tab** attached to the slab's top-left edge: team-primary fill, `readableInk` text, crest plus team name, top corners rounded 14px (the only large radius in the theme). No bids yet: the tab is white and reads `opening bid`.
- Timer: 30 square blocks, 1px border, ink fill, emptying right to left one block per second (position from rAF). Last 10s: remaining blocks turn `--bad-fill`. Last 5s: the seconds number grows to 9vh in Pixelify 700 and re-stamps each second (scale 1.2 to 1, `steps(2)`, 168ms).
- Bid log: 7 rows on cream `--surface-2` with ruled lines, a row of punched holes down the left and a faint tea-cup ring (a 2px `rgba(120,80,20,.18)` circle outline) in the lower right corner. The top row is 1.25x tall and has a yellow highlighter bar behind its amount.
- Crest: a square die-cut sticker. Team-primary fill, monogram in Pixelify 700, 1px black outline, 4px white sticker border outside it, `--shadow-sm`.
- Photo: full colour (`contrast(1.05) saturate(1.1)`), in a white polaroid frame with a deep bottom edge carrying a Caveat caption (position and number). 1px border, `--shadow`, -4deg, a round pin at top centre and two crossed tape strips (pink, yellow) at the top corners. Behind it a 16-ray `--lilac` sunburst. Stats are 10-block pixel bars.
- Wallets: six folder tabs in a 3x2 grid, tab in team colour, white body with tokens left in Pixelify 700 and `4/10` in Space Mono. The leader's folder lifts 8px.
- Phone: pink ribbon with lockup, polaroid at 34% height with the name overlapping its lower edge, yellow bid slab full width with the leader tab, block timer, three log rows, wallets as a swipeable row of tabs. No sunburst, no stain.

### Bid choreography (1176ms, 14 frames)

| t (ms) | What happens |
|---|---|
| 0 | A **team sticker** is slapped onto the desk: a 40vw by 26vh die-cut rectangle, team-primary fill, 6px white border, 1px outline, with a black offset copy behind it as the shadow. Scale 1.35 to 1, rotation -12 to -4deg, 252ms, `steps(3)`. It lands 31% from left and 48% from top, across the column seam and the name, clear of the polaroid. |
| 84 | Log rows shift down one row, 168ms, `steps(4)`. The bottom row leaves and unmounts. The old top row loses its highlighter. |
| 168 | On the sticker: crest, team name in Anton (6vh) and `bids!` in Caveat. |
| 252 | The value hits the sticker's right half in Pixelify 700 at 15vh, `readableInk`: scale 1.5 to 1, 84ms, `steps(2)`. The sticker drops 8px onto its shadow. |
| 336 | The main value hard-cuts to the new amount (no counting through numbers) and drops in from 0.4em above, 168ms, `steps(4)`. A `--lime` layer over the slab shows for 168ms, then cuts out. A handwritten delta (`+10!`, Caveat, with an arrow) clip-wipes in beside the slab and stays until the next bid. |
| 420 | The new top row is written into the log: clip-path wipe left to right, 168ms, then its highlighter bar wipes in. |
| 504 | Timer blocks refill left to right in 168ms. The leader tab on the slab swaps (see knock-off). |
| 840 | The sticker peels off: a diagonal clip-path from its top-right corner while it moves 6vw up and left, 252ms. |
| 1176 | Done. |

- **Team denoted by:** the slapped sticker (colour, crest, name), then the folder tab on the bid slab, then the lifted wallet folder.
- **Knock-off:** the previous leader's tab is crossed out with a hand-drawn scribble (clip-path wipe, 84ms), then drops off the slab rotating to 12deg (168ms, `steps(4)`). The new tab slides up from behind the slab.
- **Rapid bids:** the sticker does not peel. The next team's sticker lands on top, offset 16px, at the next angle from (-4, 7, -8, 4). At most 3 show. The pile peels together 672ms after the last bid.
- **Burst mode:** stickers carry only crest and value (588ms each), and a tally is hand-drawn in the notepad margin, one stroke per bid with the fifth crossing the four, captioned `bids in 2s` in Caveat.

### Sold ceremony (4536ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | The stage dims to 35% under a flat white layer with the grid. The team's **notebook** rises from the bottom, 336ms, `steps(4)`: a folder with a team-primary tab carrying the team name in Anton, opened on a graph-paper page with 10 dashed squad slots (`max_squad_size`). Filled slots show small grey polaroids. The next slot is numbered. |
| 420 | The player polaroid lifts off the stage, scales to 36vh tall and travels to the open slot at centre-left, rotating from -4 to 7deg, 420ms. |
| 924 | Hold 252ms. |
| 1176 | **Pinned:** the polaroid presses in (scale 0.94 then 1, settling at 2deg, 168ms). A pin pops in at its top (`steps(3)`) and two crossed tape strips clip in at the corners. The page nudges 4px. |
| 1344 | A lime **SOLD!** starburst sticker (16 points, 1px outline, black hard shadow, Anton, -8deg) slaps onto the polaroid's lower corner: scale 2.2 to 1, 168ms, `steps(2)`. |
| 1680 | Right of the page, lines appear 168ms apart: `welcome to the squad,` (Caveat) / `MARCUS VANCE` (Anton) / *to* (lime italic) / the team tab with crest. |
| 2352 | The price lands at 22vh in Pixelify 700 on a yellow slab with `--shadow`, then a scribbled circle clip-wipes round it. |
| 2856 | Pixel confetti: 2 bursts of flat squares in team primary, team secondary and ink, 220 particles in total. |
| 2856 to 4116 | Hold. A Space Mono line gives the team's tokens left and squad count. The top ribbon reads `SOLD! ✦ WELCOME TO THE SQUAD ✦`. |
| 4116 | The folder closes and drops off the bottom, 420ms, `steps(4)`. The stage beneath is already correct. |

### Other states

- **Nominate:** the old polaroid's pin pops off, then the photo slides off to the right. The new one slides in from the right and its pin drops in 84ms later. The name wipes on one letter at a time (clip-path, 42ms per letter). Log rows are erased bottom to top. The lot sticker changes number with a 2-frame flip.
- **Unsold:** a `--periwinkle` sticky note is slapped on the polaroid: `no takers (yet)` in Caveat, with `BACK TO THE BENCH` in Space Mono. The pin pops and the polaroid drops off the bottom, rotating to 14deg. 1596ms.
- **Idle:** the right side shows the hero line in the homepage's own form: `THE SPACE BETWEEN` in Anton (3vh) above `BIDS` *&* `GOALS` in Pixelify 700 (18vh), with the lime italic ampersand. Under it, the next three players as small pinned polaroids. The notepad is headed `next on the desk`.
- **Paused:** a yellow ribbon is taped at -6deg across the bid slab and timer: `TEA BREAK ✦ BACK IN A BIT ✦ BE KIND. ✦`. The timer blocks become hatched. The tea-cup ring on the notepad goes to full strength.
- **Ambient:** the two ribbons scroll in opposite directions (60s loop). The sunburst turns 22.5deg every 840ms as a stepped move. Five small squares (purple, pink) on the grid blink in and out, one every 2s. In kiosk mode the lockup chip flips every 4s.
- **Reduced motion:** ribbons stop and centre their text, the sunburst and squares are static, the chip does not flip. Stickers, pins and stamps fade in at their final position and angle (150ms) and hold for the same reading time. No confetti.

### Shell notes

`tf-shell`: white with the fixed graph grid. `tf-nav`: white, 1px black bottom rule, links in Space Mono caps, the active link gets the yellow highlighter bar. `tf-wordmark`: the type lockup above. `tf-rail`: cream `--surface-2` with a 1px right rule. `tf-rail-link`: the active one is a white folder tab sticking out 6px with a 1px border and a yellow left edge. `tf-topbar`: white, 1px rule, state in Space Mono. `tf-page-title`: Pixelify 700 caps with one word allowed in lime italic serif. `tf-panel`: white, 1px black, 2px radius, `--shadow-sm` (the 8px shadow is for the stage and one hero panel per page). `tf-panel-head`: a folder tab on the panel's top-left edge, Anton caps. `tf-btn`: white, 1px black, Anton caps, `--shadow-sm` that collapses to 0 with a 4px translate on press. `tf-btn-primary`: yellow fill, ink text. `tf-btn-quiet`: no shadow, underlined. `tf-btn-danger`: `--bad-fill` with black text. `tf-tag`: the brand's outline label, uppercase Space Mono, 1px black, fully rounded, white or one flat solid fill, never a translucent tint. `tf-input`: white, 1px black, focus adds a 4px 4px 0 yellow shadow. `tf-table`: 1px ruled rows, Space Mono caps header on cream, the row under the pointer turns `#F7F996`. `tf-stat`: number in Pixelify 700, label in Space Mono. `tf-live`: a blinking `--bad-fill` square (`steps(2)`, 1s) and `LIVE` in Pixelify. `tf-crest`: the square die-cut sticker. Admin and captain screens stay level and plain: no rotation, no stickers, no handwriting except one Caveat helper note per page.

### Don'ts

- No halftone, grain, overprint or misregistration: that is `matchday-press`. This theme is crisp vector on white: 1px lines, flat fills, pixels.
- No soft shadows, blur, gradients or glass. Shadows are offset and solid, black or yellow.
- No more than two solids in one component, and no purple as a large fill. Yellow, pink and lime carry the theme. Purple, lilac, periwinkle and orange are small details.
- No pixel font below 28px and no Caveat below 24px on the stage. Neither is used for body text, tables or forms.
- Do not tilt data. Rotation is for the polaroid, stickers, sticky notes, tape and handwritten notes, between -12 and 14deg.
- No TinkerHub logo image, no mascot art, no emoji. The `✦` star is the only ornament glyph.

### Microcopy

`SOLD! Welcome to the squad.` · `Stay curious, bid boldly.` · `You made it here. Now let's make it count.` · `the space between bids & goals` · `no takers (yet). BE KIND.` · `half-baked tactics welcome` · `Bid before you figure it out.` · `TEA BREAK ✦ BACK IN A BIT` · `next on the desk` · `YOU LEAD. don't look now.`

**Critic checks for `tinker`:** Would someone name TinkerHub without being told (graph grid, pixel bid value, pink and yellow ribbons, lime italic serif, type lockup)? Are all borders 1px black and all shadows solid with zero blur? Is the bid value in a pixel face on the yellow slab and still the largest thing on screen? Is the polaroid pinned, taped and tilted while every table and number stays level? Does the sold frame show the notebook with ten slots, a pin, the lime starburst and square confetti? Any halftone, grain, gradient or soft shadow is a failure.
