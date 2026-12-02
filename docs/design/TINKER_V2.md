# `tinker` v2 — TinkerHub × TinkerSpace (LIGHT): room to exist

Supersedes section 8 of `DIRECTIONS.md`. Sections 0.1 to 0.7 of that file (tokens, crests, stage contract, events, no-scroll rules) still apply. Registry is unchanged: id `tinker`, order 5, `colorScheme: light`, name "TinkerHub × TinkerSpace", folder `src/features/auction/experiences/tinker/`. Tagline: *Room for every bid.* Swatches `#FFFFFF` `#000000` `#FFE816` `#F79CFF`.

**Why v2.** Owner feedback on v1: "their design sense is about leaving enough space for everything to exist." v1 copied the brand's props (notepad, folders, ribbons, sunburst, stickers) and lost its main habit, which is emptiness. v2 keeps almost no props and copies the spacing.

## 1. What the brand does with space (measured)

Screenshots of tinkerhub.org and tinkerhub.org/tinkerspace at 1440x900, measured in 24px cells (a cell is empty when 97% of its pixels are paper).

| Viewport | Empty cells | What is in it |
|---|---|---|
| tinkerhub.org hero | 65% | kicker, one headline, one paragraph, one line of small print, two polaroids cropped off the edges, one ribbon |
| tinkerhub.org mission card | 80% | one paper card holding one sentence, one line drawing, one link |
| tinkerspace intro | 53% | four lines of centred text in a 26%-tall band, nothing else on the paper |
| **v1 tinker stage** | **18%** | about 40 separate elements |
| deadline-day stage | 48% | for reference: the direction the owner likes |

- The hero headline spans 45% of the width; 27% is left free on each side of it. Body text never runs closer than 10.8vw to an edge, and 20% of the hero's height below the text is blank.
- One idea per roughly 900px of scroll. The "four pillars" viewport is three small pieces of type on a full-screen sky (under 5% ink).
- Colour appears in one or two places per viewport (a ribbon, a lime "&"). Everything else is black on white. Stickers sit at the edges, not next to the content.
- The graph paper is close to invisible: about 85px pitch at roughly 4% ink.
- There are at most two type voices per viewport.

## 2. Broad takes, then the pick

1. **One sheet, three islands.** A clean graph sheet with bid, player and purses as separate islands and wide gutters between them.
2. **Gallery wall.** The photo is the single hung object; everything else is a wall label.
3. **Mission card.** The whole lot sits on one tilted paper card. Tilted numbers are hard to read from the back of a room.
4. **Sky.** The TinkerSpace sky gradient with white type. Too little contrast on a projector.
5. **Notebook spread.** Two pages with a centre fold, bids on the left page and the player on the right.
6. **Index.** Type only, a list with a small photo. Loses the player.

**Pick: 1, with the hung photo from 2 and the empty centre gutter from 5.** It is the only take where each element has its own island and nothing needs a box to be separated from its neighbour.

**Seed** (`qxJ09QDGO0uFZtaiU5MVbHpegzEHuUM3ckjrgyhFs4QiSskm`, digits 0 9 0 5 3 4; never shown in UI). The palette is the brand's, so the seed sets composition and motion only. `0`: zero ribbons and zero rotated type. `9`: one motion frame is 90ms, the centre gutter is 9vw, the grid pitch is 90px at 1080p. Second `0`: zero boxes around lists. `5`: five sold beats in 50 frames. `3`: three bid rows, and the photo sits at -3deg (the only tilted thing). `4`: 4px hard shadow. `9+5`: the bid runs 14 frames. Lowercase opening: labels are lowercase.

## 3. Tokens

```
--bg #FFFFFF        --surface #FFFFFF     --surface-2 #FAFAFA
--ink #000000       --muted #757575       --line #000000
--accent #FFE816    --accent-ink #000000  --accent-2 #F79CFF
--good #0B7A3E      --bad #D6004B         --warn #9A5B00
--font-display "Anton" (400)
--font-body    "Instrument Sans" (400, 500, 600; italic 500)
--font-mono    "JetBrains Mono" (500, 700, 800)
--radius 1px   --radius-sm 1px
--shadow 4px 4px 0 #000000
--ease-snap cubic-bezier(.2,.9,.1,1)
extras: --hairline rgba(0,0,0,.12)   --lime #C3FF16 (sold ceremony only)   --frame 90ms
        --grid two 1px linear-gradients at rgba(0,0,0,.045), pitch calc(100vh / 12), fixed
        --pad-x 7vw   --pad-y 8vh   --gutter 9vw   --gap-min max(3vh, 1.6vw)
```

- Fonts: one Google Fonts import, all three families confirmed to exist. Two typefaces plus the mono. Pixelify Sans, Instrument Serif, Caveat and Space Mono are removed from the theme (in v1 pixel `5` read as `S` and `1` as `T`).
- Every number is JetBrains Mono with `tabular-nums`: dotted zero, flagged 1, open 5. Builder check: render `0O 1Il 5S 8B` at the row size and confirm each pair differs.
- Yellow never works as text. It is a highlighter bar behind ink.
- `--line` (solid black 1px) is for the photo frame, tags, inputs and buttons. Separators use `--hairline`.

## 4. Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 238px (22vh) | JetBrains Mono 800, -0.04em, line-height .86. Four digits fit the 31vw column; five shrink to 82% |
| Player name | 108px (10vh) | Anton caps, two lines, line-height .95; shrink steps per 0.4 |
| Timer | 86px (8vh) | JetBrains Mono 700, `0:19` |
| Leader team | 48px (4.4vh) | Anton caps, beside a 5vh crest |
| Earlier-bid row | 30px (2.8vh) / 26px (2.4vh) | amount in mono 700 / team in Instrument Sans 600 |
| Purse | 32px (3vh) / 19px (1.8vh) | tokens in mono 700 / team name in Instrument Sans 600; squad `4/10` in mono 500 `--muted` |
| Tag, lot | 19px (1.8vh) | mono 700 caps in a 1px box (`FWD`); `lot 07 / 42` in mono 500 |
| Labels | 17px (1.6vh) | Instrument Sans 500, lowercase, `--muted`, no tracking; floor 13px |

## 5. Stage layout

Columns: 7 margin, 31 bids, 9 gutter, 20 name, 3 gap, 23 photo, 7 margin (vw). Rows: 8 margin, 8 header, 6 gap, 52 middle, 6 gap, 12 purses, 8 margin (vh). Dots are intentional empty paper.

```
+--------------------------------------------------------------------------------------+
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  |  8vh margin
| .  TinkerSpace  by TinkerHub  . . . . . . . . . . . . . . . . . . . . . .  0:19  .   |  8vh header
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . ──────  .  |  (1px drain line)
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  |  6vh gap
| .  current bid  +10  . . . . . . . . . . . . . . . . . . . . . . ▬▬ pink tape  . .   |
| .   _  ___   ___   . . . . . . . . . . . . . . . . . . . . . ┌──────────────┐ . .    |
| .  /| |   | |   |  . . . . . . . . . . . . . . . . . . . . . │              │ . .    |
| .   | |___| |___|  . . . . . . . . . . . . . . . . . . . . . │  photo 4:5   │ . .    |
| .  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ (yellow swipe) . . . . . . . . . . . . . .│  -3deg       │ . .    |  52vh middle
| .  [NS] NEON STRIKERS  . . . . . . . . . . . [FWD] lot 07/42 │  1px frame   │ . .    |
| . . . . . . . . . . . . . . . . . . . . . .  MARCUS  . . . . │  4px shadow  │ . .    |
| .  before that . . . . . . . . . . . . . . . VANCE . . . . . │              │ . .    |
| .  170  Red Titans . . . . . . . . . . . . . . . . . . . . . └──────────────┘ . .    |
| .  160  Neon Strikers  . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .   |
| .  150  Golden Hawks . . . . . 9vw gutter, always empty . . . . . . . . . . . . . .  |
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  |  6vh gap
| .  purses ─────────────────────────────────────────────  next up: 08 Okafor, DEF  .  |
| .  [NS]• 820 4/10 . [RT] 760 2/10 . [BT] 1000 0/10 . [GH] 910 . [SW] 1000 . [AP] 1000 |  12vh purses
| . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . .  |  8vh margin
+--------------------------------------------------------------------------------------+
   7vw |<------ 31vw bids ------>|<- 9vw ->|<--- 20vw name --->|3|<--- 23vw photo --->| 7vw
```

- **Bid island:** label, number, leader. The yellow swipe is a bar 0.38em tall behind the lower part of the digits, 0.12em wider than them on each side. This is the only yellow on the stage. No slab, no border, no shadow. Before the first bid: the base price with the label `starts at`, no swipe, and `no bids yet. who's first?` in `--muted` on the leader line.
- **Before that:** `bids[1..3]`, three rows at most, 4.5vh each, text on paper with no rules and no boxes. Amount left in mono, a 2.4vh crest, team name. Rows 2 and 3 are `--muted`. Fewer bids leave empty paper, not placeholders. It sits 7vh below the leader line.
- **Player island:** tag and lot, then the name, bottom-aligned with the photo's lower edge. The upper half of the name column stays empty. Photo: full colour, 21.5vw by 48vh inside its 23vw zone, 1px ink frame, -3deg, one pink tape strip (7vw by 2.4vh, 85% opacity) across the top edge. Its hard shadow (0.9vh, no blur) takes the leader's team primary, or ink before the first bid. That shadow is the one link between the two sides.
- **Timer:** digits with a 1px ink line beneath that drains by `scaleX` from rAF. Last 10s: the line becomes 3px. Last 5s: digits turn `--bad` and tick 1 to 1.06 to 1 each second (90ms). No blocks, no box.
- **Purses:** one hairline, then six equal cells with no borders: crest (4vh), tokens left, squad count, team name beneath. The leader's cell has a 0.8vh ink dot after its crest. `next up` is a single line at the right end of the label row.
- **Crest:** a flat square in team primary with an Anton monogram in `readableInk` and a 1px ink border. No sticker edge, no shadow.
- **Wordmark:** type only: `TinkerSpace` in Instrument Sans 600 and `by TinkerHub` in `--muted`. Logos stay placeholders until TinkerHub supplies files. In kiosk mode the header remains because it carries the timer.
- **Phone (390x844):** 24px side margins, one column, a minimum of 28px between blocks, no boxes. Order: status row (wordmark, timer in mono), photo 42vw wide at -3deg with tag, lot and name to its right, the bid at 96px with the swipe and leader line, three earlier rows at 40px, purses as the only horizontally swipeable row (2.5 cells visible). No next-up line. Overlays run full screen.

### Space budget

| Zone | Box (vw x vh) | Holds | Max elements | Rule |
|---|---|---|---|---|
| Outer margin | 7 / 8 | nothing | 0 | only sold confetti may cross it |
| Header | 86 x 8 | wordmark, timer | 2 | the middle 50vw stays empty |
| Bid | 31 x 28 | label, number, leader | 3 | no container; 7vh clear below |
| Before that | 31 x 16 | label, 3 rows | 4 | no rules or fills |
| Gutter | 9 x 52 | nothing | 0 | only the bid sheet may pass over it |
| Name | 20 x 52 | tag and lot, name | 2 | top half empty |
| Photo | 23 x 52 | photo, tape | 2 | the only tilt and the only hard shadow |
| Purses | 86 x 12 | label row, 6 cells, next-up | 8 | one hairline; cells separated by space |

Targets for the settled frame: at least 55% empty cells (hard floor 40%), at most 9 groups, at most 2 colour fills besides team colours, 1 tilted object, 1 hard shadow. If a future element does not fit these, it goes to idle or the sold ceremony; the stage does not shrink to take it.

## 6. Bid choreography (1260ms, 14 frames)

The overlay is a blank sheet. For about half a second the left half of the stage holds one team and one number.

| t (ms) | What happens |
|---|---|
| 0 | A `--bg` sheet with a 1px ink right edge wipes in from the left edge to 47vw (`clip-path`, 180ms, `--ease-snap`). It covers the bid island, the earlier rows and the gutter. It never reaches the name or the photo. The old number fades out in 90ms. |
| 90 | On the sheet, at the top of the bid column: the crest at 10vh scales .8 to 1 and the team name in Anton 9vh rises 2vh (180ms). |
| 180 | The new amount lands in the hero position: hard cut to the latest value, scale 1.18 to 1 (270ms). The yellow swipe redraws left to right behind it (270ms). The number is always above the sheet. |
| 270 | `+10` in mono `--muted` appears beside the label and holds until 990. The photo's shadow cuts to the new team colour. |
| 360 | The timer snaps to full and the drain line refills (180ms). |
| 360 to 900 | Hold. The sheet shows the crest, the team name and the amount, with at least 6vh of clear paper around each. |
| 900 | The sheet wipes back out to the left (180ms). The team name shrinks into the leader line (FLIP, 270ms). The earlier rows were updated underneath, so no row shuffle is seen. |
| 1080 | The leader dot moves to the new purse cell (90ms). |
| 1260 | Done. |

- **Interrupt, do not queue:** a bid during a flash keeps the sheet down, crossfades the crest and name in 90ms, hard-cuts the amount and restarts from t=180.
- **Burst** (three or more bids in 2000ms): the sheet stays down, the name is dropped, each bid shows only the 10vh crest and the amount for 540ms, and a `4 in a row` line in `--muted` replaces the delta. The sheet lifts 1000ms after the last bid.
- The amount never counts through values, and the sheet never covers the face.

## 7. Sold ceremony (4500ms, 5 beats, skippable)

| t (ms) | Beat |
|---|---|
| 0 | **Clear.** Everything except the photo fades out (180ms). The grid stays. The photo straightens to 0deg and glides to 30% from the left, scaling to 1.25 (450ms). The player name sets beneath it in Anton 6vh. |
| 450 | **Sold.** `SOLD` in Anton 34vh ink reveals upward from its baseline on the right half (270ms). One lime swipe draws behind it. |
| 990 | **Team.** The crest at 12vh scales .6 to 1 with overshoot, then `to Neon Strikers` in Anton 8vh, beneath the word. |
| 1530 | **Price.** The price in mono 800 at 20vh lands at 1.2 to 1 with the yellow swipe and a small `tokens` label. No counting. At 1800: one confetti burst from behind the photo in team primary, team secondary and ink, 120 particles. |
| 2250 | **Hold, 1800ms.** At 2340 one body line (3vh) fades in: `Neon Strikers have 820 left · 5 of 10 signed`. Nothing else moves except the photo scaling 1.25 to 1.28. Four things are on screen: player, team, price, purse left. |
| 4050 | **Out.** Text fades (180ms). The photo shrinks along a path into that team's purse cell (360ms); the cell's tokens and squad count cut to their new values. The stage returns. |

Click, tap, `Esc` or `Space` jumps to 4050. The excitement comes from scale (34vh, 20vh, a 1.25x photo) on a nearly empty sheet.

## 8. Other states

- **Nominate (900ms):** the photo drops from 1.06 at -6deg to 1 at -3deg (270ms), the tape draws across (180ms), the name reveals line by line by `clip-path`, then the tag and lot. The bid shows `starts at` and the base price.
- **Unsold (1350ms hold):** the photo goes greyscale in 270ms, the number becomes an en dash, and the leader line reads `no takers this time. back to the pool.` Then the photo slides down 4vh and fades. No red, no stamp.
- **Idle:** the middle holds one thing: `next up` and the name in Anton 10vh, or `that's everyone. be kind to your squad.` at the end. The left column lists the last three sales in the earlier-row style. Purses stay.
- **Paused:** the timer reads `paused` in Instrument Sans, the drain line is dashed and still, the photo is at 60% opacity, and one line sits under the bid: `paused. grab a chai.` No overlay.
- **Ambient:** the timer line drains and the live dot blinks at 1Hz. Nothing else moves: no marquee, no photo drift.
- **Reduced motion:** the sheet and every ceremony beat become 150ms fades of their final frames with the same holds. No confetti, no FLIP flights, no ticking scale.

## 9. Shell notes (`tf-*` hooks)

Normal pages follow the same rule: fewer things, further apart.

- `tf-shell`: white with the fixed `--grid` (48px pitch off the stage). Content max-width 1120px, side padding `max(24px, 6vw)`, 96px between sections, 16px minimum between siblings.
- `tf-nav`: 72px tall, no fill, one hairline beneath. Links in Instrument Sans 500, 32px apart; the active link has a 2px ink underline. `tf-wordmark`: the type lockup above, no chip.
- `tf-rail`: 240px wide, no fill, a hairline on its right. `tf-rail-link`: 44px rows with 8px between; `aria-current="page"` gets a 6px pink square before the label and weight 600. `tf-topbar`: 72px, hairline beneath, title left, one action right.
- `tf-page-title`: Anton caps 56px with 48px above and 40px below, no card. One per page.
- `tf-panel`: no fill, no shadow, a 1px ink top rule only, 32px padding above the content and 64px before the next panel. `tf-panel-head`: lowercase label in `--muted`, 20px below it. Do not nest panels.
- `tf-btn`: 48px tall, 24px side padding, 1px ink border, `--radius`. `tf-btn-primary`: yellow fill with ink text and `--shadow`; press moves it 4px onto the shadow. It is the only shadowed control and there is one per view. `tf-btn-quiet`: no border, underlined on hover. `tf-btn-danger`: `--bad` text and border on white.
- `tf-tag`: mono 12px caps in a 1px box, no fill. `tf-input`: 48px, 1px ink border, a 2px ink focus ring offset by 2px, label above in `--muted`.
- `tf-table`: 56px rows, hairlines between rows only, no zebra and no vertical rules, numbers right-aligned in mono, header lowercase `--muted`. `tf-stat`: number in mono 700 at 40px with a lowercase label beneath, no box; at most four in a row with 48px gaps.
- `tf-live`: an 8px `--bad` dot blinking at 1Hz plus the word `live`. `tf-crest`: the flat square crest.

## 10. Don'ts

- No ribbons, marquees, slogans, sunbursts, notepads, folder tabs, punched holes, tea stains, pins, pixel confetti or sticker piles.
- No ratings, stats, nicknames, shirt numbers or captions on the stage.
- No boxes around the bid, the bid list or the purses. Space separates things; lines are a last resort.
- No third typeface. No pixel, script or serif fonts.
- Yellow is on the bid swipe (and the sold price). Pink is on the tape. Lime is in the ceremony only. No other brand colour on the stage.
- Nothing tilts except the photo. Nothing has a hard shadow except the photo and the primary button.
- Nothing touches or overlaps anything else, apart from the tape on the photo and the swipe behind the number.
- Do not fill the gutter, the top of the name column or the margins when they look empty. They are meant to.

## 11. Critic addendum

**Space check** (run on the settled-with-bids frames at 1920x1080 and 390x844):

1. Empty space: divide the frame into 24px cells and count those where 97% of pixels are paper (the grid counts as paper). Pass at 55% or more, fail below 40%. v1 scored 18%.
2. Element count: at most 9 groups on the stage and at most 3 per zone except purses. Count every separate box, label, icon and decoration; fail above 14 in total.
3. Nothing touches: every pair of neighbours is at least `--gap-min` apart (32px at 1080p), the outer 7vw and 8vh are empty, and no text is closer than 1.2vh to a line.
4. Inventory: the stage shows only photo, name, position tag, lot, bid, leader, timer, up to three earlier bids, six purses and one next-up line. Anything else fails.
5. Restraint: one yellow area, one pink area, one tilt, one hard shadow, two typefaces plus mono.
6. Overlays: the bid sheet shows team and amount only and never crosses 47vw. The sold hold lasts at least 1500ms with exactly four pieces of information.

**Three-second glance test.** Show the settled frame for three seconds to someone who has not seen it, then hide it. They must say who is being sold, the price, and which team leads. Then show it again for three seconds and ask how long is left and which team has the least money. A wrong or missing answer on the first three is a fail. Repeat on the bid-flash mid frame (team and amount) and the sold hold frame (player, team, price).
