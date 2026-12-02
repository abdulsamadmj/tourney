# TinkerFootball redesign, round 2: four new directions

Round 1 (`DIRECTIONS.md`) shipped five experiences. The owner kept one, `deadline-day`, and asked for it to be less packed. This file adds four new directions built on what that reaction tells us. `DIRECTIONS.md` section 0 (theme architecture, team identity, stage contract, event rules, no-scroll rules, captain and admin consoles) still applies in full, except where section 1 below is stricter. Code lives in `src/features/auction/experiences/<id>/` as described in `WORKER_BRIEF.md`.

Contents: 0 Taste principles · 1 Comprehension contract · 2 Broad ideas and the pick · 3 `floodlit` · 4 `pit-wall` · 5 `kit-launch` · 6 `home-colours` · 7 Critic rubric addendum · 8 Appendix (seeds)

| id | Name | Tagline | Theme | Swatches |
|---|---|---|---|---|
| `floodlit` | Floodlit | Night match. Every bid is lit from the gantry. | Dark, green-black | `#081209` `#FFF4C2` `#E5EBE6` `#FF513D` |
| `pit-wall` | Pit Wall | The timing tower never lies. | Dark, neutral carbon | `#111213` `#FF2D1A` `#EEF2F6` `#26282C` |
| `kit-launch` | Kit Launch | One photo, one number, one colour. | LIGHT | `#EFF4F5` `#142BF5` `#0D0E16` `#F20D42` |
| `home-colours` | Home Colours | Lead the bidding and the board turns your colour. | Dark, graphite + team colour | `#181716` `#FFFFFF` `#32312F` + leader's primary |

---

## 0. Taste principles (inferred from round 1)

Evidence: the owner liked only `deadline-day` and still called it "a bit too much packed". The four rejected stages share three traits: a costume the viewer has to decode first (flap tiles, a printed programme, a fighting game, a scrapbook), a treated photo (dot matrix, halftone, greyscale, polaroid), and many small things at the same size (stat bars, ledgers, tickers, captions, combo counters).

1. **Football first, metaphor second.** The screen must read as a football broadcast within one second. A reference may shape the layout and motion, but it never dresses the content up as something else: no props, no fake materials, no in-world jokes in the copy.
2. **Clarity is the spectacle.** Four things are readable from the back of the room: who is up, the bid, who leads, the time left. Everything else is quieter or gone. If an element does not help someone bid or follow the bidding, it is removed, not shrunk.
3. **The photo is the hero image, shown honestly.** Full colour, large, graded lightly, face unobstructed. No halftone, dot-matrix, duotone, tilt, tape or frames.
4. **One accent, big type, flat fills.** One accent colour with one job (the bid). Team colours carry team identity and nothing else. Type is heavy and large, with at most three sizes visible at once. No glow, glass, texture or paper.
5. **Excitement comes from motion and scale, not from more elements.** A bid lands with one decisive move in the bidding team's colour; a sale is a short ceremony. The resting frame stays calm so those moments register.

---

## 1. Comprehension contract (hard rule, all round 2 directions)

**The stage shows only this.** Anything not on the list is not rendered.

| Level | Elements | Size rule |
|---|---|---|
| L1 (read from the back) | current bid (largest thing on screen), player name | bid ≥ 22vh; surname ≥ 10vh |
| L2 (read from the middle) | player photo, leading team (crest + name), timer | text ≥ 5vh |
| L3 (read when you look for it) | position tag, lot `n/N`, latest 5 bids (team + amount), 6 team purses (tokens left + squad count), optional single `Next up: <name>` line | text ≥ 2.6vh, labels ≥ 1.4vh |

- **Banned on the stage:** OVR and ratings, stat bars, nicknames, notes, jersey numbers, base price once a bid exists, bid counts, `+delta` chips, sold/remaining counts, tournament name, tickers and marquees, squad-meter cells, budget bars, "eligible to bid" grids, any second copy of a value already on screen, decorative filler text.
- **Three text sizes per level at most**, and nothing between L1 and L2 sizes. A label never sits next to a value that already explains itself (`100 TKN` needs no `CURRENT BID` label once bidding has started; the unit `TKN` stays).
- **Zero-bid state:** the hero shows the opening price with the label `Opening bid`, and the leader slot reads `No bids yet`. The opening price appears once.
- **Bid overlay:** bidding team (crest + name) and amount. Nothing else. It never covers the face, and never hides the hero bid for more than 500ms.
- **Sold ceremony:** player (photo + name), team (crest + name), price, the team's purse left. Nothing else. The price is on screen and static for at least 1500ms.
- **Purse cell:** crest, tokens left, squad as `4/10`. The leading team's cell is marked. No team name in the cell when the crest monogram is present (the name is in the stream and the leader slot); the name may appear at 1280px and wider if it fits on one line.
- **Transient exceptions:** the burst counter (`×3`, one token beside the leader name, gone 2s after the last bid) and an `Outbid` tag on the previous leader's purse cell (600ms).
- **Numbers that change** use tabular figures. Where a display face has no `tnum` feature, render each digit in a fixed-width slot (`1ch` of the widest digit).
- **Photo:** full colour, `object-fit: cover`, eyes in the upper third, no element over the face at rest.

**`deadline-day` trim list** (to bring the kept direction under this contract): drop the header ticker (keep `LOT 07/42` static), the `#9` and `OVR` plates, the nickname, the five stats, the `CURRENT BID / LOT` label plate, the `LEADS · 3 BIDS · 1000 LEFT` sub-line, the bid count, the `+20` chips, the eligible-team grid and duplicate opening-bid plate in the zero-bid state, the squad-meter cells, and in the ceremony the `BIDS` and `SQUAD` figures, the top-right sentence and the bottom ticker (keep `LEFT 830`).

---

## 2. Broad ideas, then the pick

1. F1 timing tower: a narrow ranked column that reshuffles, tabular numbers, tiny team-colour bars.
2. Apple keynote reveal: black stage, one object, one number, long confident holds.
3. Stadium LED ribbon board: a full-width band that changes colour for the home side.
4. Champions League ident: midnight blue, silver line-work, slow orbiting light.
5. Sotheby's saleroom: white wall, serif numerals, paddle numbers, the gavel.
6. NBA draft night: "the pick is in", podium card, team-colour takeover.
7. Swiss/International typographic poster: one photo block, one huge word, strict grid.
8. Cinema title sequence: letterbox bars, a still held for seconds, small wide-tracked credits.
9. Stock-exchange opening bell: green/red deltas, a price that ticks.
10. Night match under floodlights: dark turf, four pylons, light as the only decoration.
11. Kit-launch campaign: studio backdrop, one saturated colour, giant type beside the athlete.
12. Tunnel walkout: darkness, then the player steps into the light.
13. Olympic/World Cup host-broadcast package: white panels, friendly geometric type.
14. Club signing announcement post: photo, crest, one line, done.
15. Vidiprinter/full-time results service: one line types out, the room reacts.

**Picked 10, 1, 11 (with 7) and 3 (with 6).**

- `floodlit` (10, borrowing 12 for nominate and 2 for restraint): the most photo-led option; light is the motion.
- `pit-wall` (1): the most legible bid history ever put on television, kept as structure only.
- `kit-launch` (11 + 7): the light theme; a poster with one colour.
- `home-colours` (3 + 6): "who leads" becomes the colour of the largest thing on screen.

Not picked: 4 sits too close to `deadline-day`'s navy; 5 and 8 are quiet and lean on serif/print cues the owner rejected in `matchday-press`; 9 and 15 are tickers, which the contract bans; 13 needs rounded white panels (an AI tell); 2, 12 and 14 are single gestures and were folded into the picks.

| Axis | `deadline-day` (kept) | `floodlit` | `pit-wall` | `kit-launch` | `home-colours` |
|---|---|---|---|---|---|
| Ground | night blue | green-black | neutral carbon | cool studio white | graphite, hero band in leader colour |
| Accent | volt | warm floodlight white | signal red | ultramarine | white (colour comes from teams) |
| Type | extra-condensed italic caps | upright geometric, two weights | squared technical, wide caps | tight grotesque, sentence-case labels | round geometric heavy caps |
| Composition | sheared plates over full-bleed photo | open field, no boxes, photo in a pool of light | tower + telemetry bar, hairline cells | text column + hard photo block | three full-width horizontal bands |
| Motion | sheared horizontal wipes | light: dim, sweep, beams swing | vertical row shuffles, digit rolls | shutter (clip from centre) and scale punches | stepped LED chase, band grows on Y |
| Radius | 0 | 2px | 4px | 0 | 0, round crests |

---

## 3. `floodlit` — Floodlit

**Inspiration:** a night match seen from the stand: dark turf, four floodlight pylons, the pitch as the only lit thing; the broadcast bumper that plays before kick-off. **Feeling:** the lounge lights go down and one player stands in the light.

**Seed-derived:** `490` mod 360 = hue 130, the green-black ground (kept under 6% lightness so it never reads as the old emerald UI). `49` gives the warm floodlight white, which is the accent. `06` gives the flare red for the last seconds. `4` gives four beams. `4 × 9` gives a 36% stream column. `6` gives the 600ms light-sweep tempo. The `Ff` and `Mm` case pairs give the two-weight lockup: a 500-weight line over a 900-weight line.

### Tokens

```
--bg #081209        --surface #101E12     --surface-2 #1B2C1E
--ink #E5EBE6       --muted #8FA392       --line #2A3C2D
--accent #FFF4C2    --accent-ink #081209  --accent-2 #FAD842
--good #5CD670      --bad #FF513D         --warn #FAD842
--font-display "Red Hat Display" (500, 800, 900)
--font-body    "Red Hat Text" (400, 500, 700)
--font-mono    "Red Hat Mono" (500, 700)
--radius 2px   --radius-sm 2px
--shadow 0 16px 40px rgba(2,6,3,.6)
--ease-snap cubic-bezier(.2,.9,.2,1)
extras: --beam rgba(255,244,194,.07)   --beam-team (leader primary at 22%)   --chalk 2px   --dur 600ms
```

Google Fonts: `Red+Hat+Display:wght@500;800;900`, `Red+Hat+Text:wght@400;500;700`, `Red+Hat+Mono:wght@500;700` (verified).

Atoms: the **beam** (a tall, narrow triangle, `clip-path: polygon`, filled `--beam`, flat, no blur, origin at the top edge) and the **chalk line** (2px `--ink` at 70%). There are no boxes on the stage: regions are separated by space and chalk lines only.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 270px (25vh) | Red Hat Display 900, `--accent`, tracking -0.03em |
| Player name | 119px (11vh) | 900 caps surname; first name 500 at 4.4vh above it |
| Leader team name | 54px (5vh) | 800 caps, `--ink`, beside a 9vh crest |
| Timer | 97px (9vh) | Red Hat Mono 700 |
| Stream row | 38px (3.5vh) | Red Hat Display 800 caps; amount in Red Hat Mono 700 |
| Purse tokens | 32px (3vh) | Red Hat Mono 700; squad `4/10` at 1.8vh `--muted` |
| Labels | 16px (1.5vh) | Red Hat Text 700 caps, 0.14em, `--muted` |

### Stage layout

```
+----------------------------------------------------------------------------------+
| TINKERFOOTBALL   · LIVE                 LOT 07/42                         00:19  |  9%  timer top-right, no box
+-----------------------------+----------------------------------------------------+
| LATEST BIDS             36% |        \   beam   /        \   beam   /            |
| ----------------------------|         \        /   photo, full-bleed right 64%,  |
| (NS) NEON STRIKERS     180  |          \      /    face upper-right third, left  |
| (RT) RED TITANS        170  |                      and bottom fade into --bg     |
| (NS) NEON STRIKERS     160  |                                                    |  61%
| (GH) GOLDEN HAWKS      150  |  FWD                                               |
| (RT) RED TITANS        140  |  Marcus                                            |
|                             |  VANCE                                             |
|  Next up: L. Silva          |                                                    |
+-----------------------------+  180 TKN        (NS) NEON STRIKERS                 |  20%  bid 25vh, leader to its right
|                             |  ================================------  chalk line = time left
+-----------------------------+----------------------------------------------------+
| (NS) 820 4/10 | (RT) 760 2/10 | (BT) 1000 0/10 | (GH) 910 1/10 | (SW) .. | (AP) ..|  10%
+----------------------------------------------------------------------------------+
```

- Photo: full colour, `contrast(1.05)`, a `--bg` gradient over its left 30% and bottom 35%. Four static beams fall from the top edge across the photo area at 7% opacity; one of them takes `--beam-team` when a team leads.
- Hero row: bid numerals baseline-aligned with the leader crest and name; `TKN` at 3vh beside the number. Under both, one full-width chalk line that drains right to left as the timer runs.
- Timer: numerals top-right. Last 10s: numerals and chalk line turn `--bad`. Last 5s: the three non-team beams drop to 2% so the frame darkens around the player, and the numerals step-scale 1 to 1.06 each second.
- Stream: 5 rows, no fills; top row in `--ink` 100% with a 3px chalk underline in the team primary, older rows step down to 80/65/50/40% opacity. Row height = column height / 6 (label row + 5).
- Crest: a circle (centre-circle idiom) with a 2px `--ink` ring, team primary fill, monogram in 900.
- Purses: six cells divided by chalk hairlines; the leader's cell has a 3px team-primary top rule.
- Phone: strip (lot, timer), photo top 38% with name on its lower edge, bid 13vh + leader on one row, chalk timer line, 3 stream rows, purses as a swipe row.

### Bid choreography (1200ms)

| t (ms) | What happens |
|---|---|
| 0 | **Lights cut:** the four beams drop to 0 in 80ms. The photo and the bid stay fully visible. |
| 80 | **Team beam:** one wide beam in the bidder's primary (flat, 28% opacity) swings in from the top-left over the stream column only (rotate -18deg to 0, origin top, 280ms). On it: crest at 12vh, team name 800 caps at 8vh, amount in mono at 8vh. Team and amount only. |
| 140 | **Value:** the old number drops 16px and fades (80ms); the new number rises 24px into place at scale 1.08 to 1 (240ms, `--ease-snap`) and its colour runs white to `--accent` over 300ms. |
| 300 | Leader slot: old crest and name fade down, new ones rise (200ms). The team beam over the photo area takes the new colour. |
| 340 | Stream: rows shift down one slot (180ms); the new row is already in the top slot under the overlay. Chalk timer line refills left to right (300ms). |
| 760 | The team beam swings out to the right (rotate 0 to 14deg, fade, 240ms), revealing the stream. |
| 900 | The four beams fade back up over 300ms. |
| 1200 | Done. |

- **Interrupt:** a new bid replaces the beam's colour and text at its current angle (80ms cross-fade) and restarts from t=140. The value always targets the newest amount.
- **Burst** (3+ in 2s): beams stay down; no team beam; only the value step, the stream shift and the leader swap (600ms). `×3` appears beside the leader name in mono.

### Sold ceremony (4600ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | **Blackout:** everything except the photo fades to `--bg` in 200ms. |
| 250 | The photo glides to the left half and scales to 1.08 (500ms). Name rises on its lower edge. |
| 800 | Four beams in the team's primary and secondary swing down from the top corners and cross over the right half (rotate ±34deg to rest, 70ms stagger, 420ms). |
| 1300 | `SOLD TO` (label size), then the crest at 24vh and the team name at 11vh rise into the crossed beams (260ms). |
| 1900 | **Price:** 32vh numerals in `--accent` land at scale 1.35 to 1 in 180ms with one white frame on the numerals. Static from here. |
| 2400 | `Purse left 640` rises under the price (5vh, mono figures). Confetti: two bursts falling from the top through the beams, team primary, secondary and `--ink`. |
| 1900 to 4100 | Price holds (2200ms). |
| 4100 | **Lights up:** ceremony fades and the stage beams rise from 0 (500ms). |

### Other states

- **Nominate (about 1000ms):** beams down, photo area dark; the photo fades up from 0 with a 1.06 to 1 settle (tunnel walkout), first name then surname rise, beams come up last. Stream clears by fading.
- **Unsold:** beams cut and stay down; photo dims to 45% and desaturates; `UNSOLD` in 900 at 11vh replaces the bid in `--muted`. Hold 1300ms.
- **Idle:** beams on an empty field, chalk centre circle drawn large at 10% opacity, `Next up: <name>` at L2 size. Stream column lists the last 5 sales (`OKAFOR · RT · 240`).
- **Paused:** beams at 2%, timer reads `PAUSED` in `--warn`, chalk line frozen.
- **Ambient:** the four beams sway ±1.5deg on 14 to 22s loops, out of phase. Nothing else moves.
- **Reduced motion:** no sway, no swings; overlays are 150ms fades of their final frame.

### Shell notes

`tf-shell`: `--bg`, no texture. `tf-nav` and `tf-topbar`: no fill, a chalk hairline beneath. `tf-wordmark`: 900 caps, 0.02em. `tf-rail`: `--surface`; `tf-rail-link` active has a 3px `--accent` left rule and `--ink` text. `tf-page-title`: 500-over-900 lockup. `tf-panel`: `--surface`, 2px radius, no border, no shadow; `tf-panel-head` is a caps label over a chalk hairline. `tf-btn-primary`: `--accent` fill, `--accent-ink` text, 800 caps; `tf-btn-quiet`: 1px `--line` outline; `tf-btn-danger`: `--bad` outline, fills on hold. `tf-tag`: caps label, no fill, `--muted`. `tf-input`: `--surface-2`, bottom chalk line that turns `--accent` on focus. `tf-table`: hairline rows, leader row in `--surface-2`. `tf-stat`: mono number over caps label. `tf-live`: `--bad` dot + `LIVE`, 1Hz. `tf-crest`: ringed circle.

### Don'ts

- No glow, bloom, lens flare, blur or gradient beams. A beam is a flat translucent polygon.
- No saturated green anywhere: green lives only in the near-black ground.
- No pitch diagrams, grass texture, goal nets or ball icons.
- `--accent` appears once: the bid (stage) or the primary action (shell).
- No boxes or plates around stage text.

---

## 4. `pit-wall` — Pit Wall

**Inspiration:** the Formula 1 timing tower and the on-screen telemetry strip: one narrow ranked column, team-colour ticks, tabular numbers, hairline cells. **Feeling:** a control room that is completely sure of the numbers.

**Seed-derived:** two `0`s give a zero-chroma carbon ground. `05` (twice) gives signal red at hue 5 and the five countdown lights. `214` gives the cool lean of the ink. `14` gives the 140ms row shuffle. `90` gives right angles only and the 90ms digit roll. `59` gives a 5.9vh tower row. `4`/`0` give a 4px radius and no shadows on the stage. `21` gives the 2.1× landing height of a new tower row. `LL` gives the double rail that edges the tower. Four capital `M`s put every number in the stream and purses in mono.

### Tokens

```
--bg #111213        --surface #1A1C1E     --surface-2 #26282C
--ink #EEF2F6       --muted #9098A2       --line #383D42
--accent #FF2D1A    --accent-ink #FFFFFF  --accent-2 #FFC61A
--good #35D46A      --bad #FF2D1A         --warn #FFC61A
--font-display "Saira" (wdth 100 to 112; 700, 800, 900)
--font-body    "Saira Semi Condensed" (500, 600, 700)
--font-mono    "JetBrains Mono" (500, 700, 800)
--radius 4px   --radius-sm 2px
--shadow 0 8px 24px rgba(0,0,0,.5)
--ease-snap cubic-bezier(.3,0,.1,1)
extras: --rail 2px   --row 5.9vh   --tick 6px   --dur 140ms
```

Google Fonts: `Saira:wdth,wght@75..125,500..900`, `Saira+Semi+Condensed:wght@500;600;700`, `JetBrains+Mono:wght@500;700;800` (verified). Text on `--accent` is 18px bold or larger only.

Atoms: the **cell** (flat `--surface` rectangle, 4px radius, 2px gaps between cells so the `--bg` shows as hairlines) and the **tick** (a 6px-wide full-height team-primary bar at a row's left edge).

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 259px (24vh) | Saira 900, wdth 100, `--ink`, over a 1vh `--accent` rule |
| Player name | 108px (10vh) | Saira 800 caps, wdth 112; first name at 4vh, 700 |
| Leader team name | 54px (5vh) | Saira 800 caps |
| Timer | 86px (8vh) | JetBrains Mono 800 |
| Tower row | 38px (3.5vh) | Saira Semi Condensed 700 caps; amount JetBrains Mono 700 |
| Leader tower row | 46px (4.3vh) | same, on a white cell with dark ink |
| Labels | 15px (1.4vh) | JetBrains Mono 500 caps, 0.1em, `--muted` |

### Stage layout

```
+----------------------------------------------------------------------------------+
| TINKERFOOTBALL  ● LIVE                                  LOT 07/42    NEXT L. SILVA|  6%
+--------------------------+-------------------------------------------------------+
|| BIDS                30% |                                                       |
||-------------------------|              photo, full-bleed in this cell,          |
||▌NS NEON STRIKERS   180  |  <- white     face upper-right, bottom 30% fades      |
||▌RT RED TITANS      170  |     cell      to --surface                            |  58%
||▌NS NEON STRIKERS   160  |                                                       |
||▌GH GOLDEN HAWKS    150  |   FWD                                                 |
||▌RT RED TITANS      140  |   Marcus  VANCE                                       |
||                         +---------------------+--------------------+------------+
||                         |  180 TKN            | [NS] NEON          |  ● ● ● ● ● |
||                         |  ▔▔▔▔▔▔ red rule    |      STRIKERS      |   00:19    |  24%  telemetry bar: bid | leader | timer
+--------------------------+---------------------+--------------------+------------+
|▌NS 820 4/10 |▌RT 760 2/10 |▌BT 1000 0/10 |▌GH 910 1/10 |▌SW 880 2/10 |▌AP 940 1/10|  12%
+----------------------------------------------------------------------------------+
```

- Tower: a double rail (two 2px `--line` verticals, 4px apart) on its left edge. 5 rows of `--row` height: tick, square crest chip, team name, amount right-aligned. Top row is a white cell with dark ink. No position numbers, no gaps column.
- Telemetry bar: three cells, 44 / 34 / 22. The bid cell holds the numerals and a red rule beneath them, the only `--accent` on the stage. The leader cell has a full-height tick, a 10vh crest chip and the name on up to two lines.
- Timer cell: five 2.2vh dots above the numerals, unlit (`--line` outlines) until the last 5s. Last 10s: numerals turn `--accent`. Last 5s: all five dots light red and one goes out each second.
- Photo: full colour in its cell, no frame, `saturate(.92)`; name and position sit on the bottom fade.
- Crest: rounded-square chip (2px radius), team primary, monogram in Saira 800.
- Purses: six cells, each with a tick, crest chip, tokens (mono 3vh), squad `4/10` (mono 1.8vh `--muted`). The leader's cell turns white with dark ink.
- Phone: strip, photo cell 36% with name, bid cell full width (14vh numerals), leader + timer side by side, 3 tower rows, purses as a swipe row of cells.

### Bid choreography (1100ms)

| t (ms) | What happens |
|---|---|
| 0 | **Row lands:** a new row drops into the tower's top slot at 2.1× row height, filled with the bidder's primary (`readableInk`): crest chip, team name at 6vh, amount in mono at 7vh. Existing rows shift down by that height (140ms, `--ease-snap`, no overshoot). The fifth row slides out below and unmounts. |
| 60 | **Digit roll:** in the bid cell, only the digits that changed roll upward one step each (90ms per digit, 30ms stagger right to left). Old to new directly, never through intermediate values. |
| 150 | The red rule flashes white and wipes back to red left to right (200ms). |
| 200 | Leader cell: tick, chip and name are replaced by a vertical roll (old up and out, new up and in, 140ms). Purse cells: old leader returns to `--surface`, new leader turns white. |
| 260 | Timer: digits roll to full; lit dots (if any) reset to unlit. |
| 760 | The tall row eases to normal height and its fill turns white (leader row) over 200ms; rows below close up. |
| 1100 | Done. |

- The overlay is the tower row itself. Nothing ever crosses the photo.
- **Interrupt:** the next bid's tall row lands on top immediately; the previous tall row collapses to normal height in 80ms as it is pushed down.
- **Burst** (3+ in 2s): rows land at normal height (no tall state), 600ms total; `×3` in mono appears in the leader cell.

### Sold ceremony (4400ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | Tower rows 2 to 5 and the purse cells roll down and out (40ms stagger). The telemetry bar's dividers retract. |
| 300 | The leader tower row grows into a full-height panel in the team's primary covering the left 46% (scaleX then scaleY from its own position, 320ms). |
| 620 | On the panel: `SOLD` label, crest chip at 22vh, team name at 10vh, rolling in from below at 60ms stagger. |
| 900 | Right side: the photo cell expands to the full right 54% height; the name rolls in on its lower edge. |
| 1500 | **Price:** a white cell rises across the bottom (22vh tall, full width). Each digit column spins from 0 and locks left to right, 400ms total, the last digit locking with the red rule flashing white. Locked at 1900. Spinning digit columns are allowed here only. |
| 2300 | `PURSE LEFT 640` rolls in at the right end of the white cell (mono, 5vh). Confetti: two bursts from the bottom corners. |
| 1900 to 4000 | Price holds (2100ms). |
| 4000 | Everything rolls up and out; the stage cells roll in from below (400ms). |

### Other states

- **Nominate (about 900ms):** photo cell cross-cuts (old out up, new in from below, 240ms); name rolls in; bid digits roll to the opening price with `Opening bid` label; tower rows roll out.
- **Unsold:** photo to greyscale at 60%; bid cell shows `NO SALE` in `--muted`; red rule turns `--line`. Hold 1300ms.
- **Idle:** photo cell is flat `--surface` with `STANDBY` in Saira 900 at 14vh, 12% opacity, and `Next up: <name>` at L2 size; tower lists the last 5 sales.
- **Paused:** timer cell reads `HOLD` on `--warn` with dark ink; nothing else changes.
- **Ambient:** the LIVE dot pulses at 1Hz. Nothing else moves.
- **Reduced motion:** rolls and shuffles become 150ms fades; no spinning digits.

### Shell notes

`tf-shell`: `--bg`. `tf-nav`/`tf-topbar`: `--surface` cell with 2px gap below. `tf-wordmark`: Saira 900 caps, wdth 112. `tf-rail`: `--surface` with the double rail on its right edge; `tf-rail-link` active is a white cell with dark ink. `tf-page-title`: Saira 800 caps, 0.01em. `tf-panel`: `--surface` cell, 4px radius, no border; adjacent panels sit 2px apart. `tf-panel-head`: mono caps label. `tf-btn-primary`: `--accent` fill, white 700 caps; `tf-btn-quiet`: `--surface-2`; `tf-btn-danger`: `--surface-2` with a `--bad` tick, fills red on hold. `tf-tag`: mono caps on `--surface-2`, 2px radius. `tf-input`: `--surface-2`, 1px `--line`, focus ring 2px `--ink`. `tf-table`: rows are cells with ticks where a team is present; numbers mono, right-aligned. `tf-stat`: mono number, mono label. `tf-live`: red dot + mono `LIVE`. `tf-crest`: rounded-square chip.

### Don'ts

- No motorsport props: no chequered flags, tyres, sector colours, speed lines, `P1`, lap or DRS wording. The reference is the layout discipline only.
- No purple, no gradients, no carbon-fibre texture, no glow on the dots.
- No position numbers or interval columns in the tower.
- Red is the bid rule (stage) or the primary action (shell), never a panel fill.
- Nothing animates horizontally except the red rule; the idiom is vertical.

---

## 5. `kit-launch` — Kit Launch (LIGHT)

**Inspiration:** a kit-launch campaign and the Swiss typographic poster behind it: a studio backdrop, one hard-edged photograph, one enormous number, one colour. **Feeling:** the club just announced something and the poster is still wet.

**Seed-derived:** `234` gives ultramarine at hue 234, kept as a flat spot colour (never a gradient, never paired with violet). `346` gives the crimson used for urgency only. `196` gives the cool tint of the studio white. `46` gives a 46% photo block. `34` gives the 34vh bid, the largest in the set. `19` gives the 190ms base duration. `2`/`3` give two columns and three type sizes. The lowercase opening gives sentence-case labels. The seed has no doubled letters, so nothing echoes: no ghost trails, no repeated flashes, one hit per event.

### Tokens

```
--bg #EFF4F5        --surface #FFFFFF     --surface-2 #E1E8EA
--ink #0D0E16       --muted #5E5F6E       --line #C7C8D1
--accent #142BF5    --accent-ink #FFFFFF  --accent-2 #F20D42
--good #13864D      --bad #F20D42         --warn #E05906
--font-display "Bricolage Grotesque" (wdth 75; 700, 800)
--font-body    "Bricolage Grotesque" (wdth 100; 400, 500, 700)
--font-mono    "Spline Sans Mono" (500, 700)
--radius 0px   --radius-sm 0px
--shadow none
--ease-snap cubic-bezier(.2,.8,.2,1)
extras: --rule 0.6vh   --photo-w 46%   --punch 1.22   --dur 190ms
```

Google Fonts: `Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,400..800`, `Spline+Sans+Mono:wght@500;700` (verified). Set `font-optical-sizing: auto`; display sizes use `wdth 75`.

Atoms: the **block** (a flat rectangle of ink, ultramarine, white or a team colour, no radius, no shadow, no border) and the **rule** (a 0.6vh `--ink` bar). The page is a strict two-column poster; every left-column element shares one left margin of 3.2vw.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 367px (34vh) | Bricolage 800, wdth 75, `--accent`, tracking -0.04em, line-height 0.8 |
| Player name | 140px (13vh) | 800 caps, wdth 75, white, on the photo's lower edge; first name 4.6vh, 500, sentence case |
| Leader team name | 56px (5.2vh) | 800, sentence case, `--ink` |
| Timer | 76px (7vh) | Spline Sans Mono 700 |
| Stream row | 37px (3.4vh) | Bricolage 700; amount Spline Sans Mono 700 |
| Purse tokens | 32px (3vh) | Spline Sans Mono 700; squad at 1.8vh `--muted` |
| Labels | 17px (1.6vh) | Bricolage 500, sentence case, `--muted` |

### Stage layout

```
+--------------------------------------------+-------------------------------------+
| TinkerFootball   Live          Lot 07/42   |                                     |  6%
|                                            |                                     |
| 180 TKN                                54% |     photo block 46%, full height,   |
| (34vh ultramarine numerals)                |     bleeds off top, right and       |  36%
|                                            |     bottom edges; hard left edge;   |
| ████████████████████████░░░░░░░░   0:19    |     face in the upper half          |  8%   rule = time left
| [NS] Neon Strikers                         |                                     |  10%  leader
|--------------------------------------------|                                     |
| [NS] Neon Strikers                    180  |                                     |
| [RT] Red Titans                       170  |                                     |
| [NS] Neon Strikers                    160  |  Fwd                                |  26%  5 rows
| [GH] Golden Hawks                     150  |  Marcus                             |
| [RT] Red Titans                       140  |  VANCE                              |
|--------------------------------------------|                                     |
| [NS]820 4/10  [RT]760 2/10  [BT]1000 0/10  |                                     |  14%  purses, 3 x 2
| [GH]910 1/10  [SW]880 2/10  [AP]940 1/10   |  Next up: L. Silva                  |
+--------------------------------------------+-------------------------------------+
```

- Photo block: full colour, no treatment beyond a bottom `--ink` gradient (40% of its height) for the white name. Position tag is a white block with ink text. `Next up` is one white line at the block's bottom edge.
- Hero: numerals at the left margin with `TKN` at 3.4vh on the baseline. Below, the timer rule: a full-column-width ink bar that shortens from the right, with the seconds in mono at its right end.
- Last 10s: the rule and seconds turn `--accent-2`. Last 5s: the rule's height doubles and the seconds punch (scale 1.12 to 1, 100ms) each second.
- Leader: square crest block (6vh) and team name, with a 1.2vh team-primary bar spanning the column above it.
- Stream: 5 rows separated by 1px `--line`; square crest, name, amount. Top row in `--ink` 700; older rows `--muted`.
- Purses: 3 × 2 grid of plain cells (crest, tokens, squad). The leader's cell is an ink block with white text.
- Crest: a square block of team primary, monogram in 800; a 0.5vh secondary bar along its bottom.
- Phone: photo block top 36% with the name; bid at 15vh; rule + seconds; leader; 3 rows; purses as a 3 × 2 grid at 2.2vh.

### Bid choreography (1150ms)

| t (ms) | What happens |
|---|---|
| 0 | **Shutter:** a block in the bidder's primary opens over the stream and purse area of the left column (rows 4 to 6 of the wireframe) from its horizontal centre line (`clip-path: inset(50% 0)` to `inset(0)`, 150ms). It does not cover the bid, the timer or the photo. |
| 90 | On the block: crest at 13vh, team name 800 at 9vh, amount in mono at 9vh, each arriving by punch (scale 1.22 to 1, opacity 0 to 1, 110ms, 40ms stagger). Team and amount only. |
| 150 | **Value:** hard cut to the new number at scale 1.22, settling to 1 in 190ms. For the first 120ms the numerals are `--ink`, then they cut back to ultramarine. No slide, no roll. |
| 220 | Leader: the team bar cuts to the new colour and wipes its width from 0 (190ms); crest and name cut. |
| 260 | Timer rule snaps to full width (cut), seconds cut to full. |
| 760 | Shutter closes to its centre line (150ms). Underneath, the stream already shows the new top row and the purses already mark the new leader. |
| 1150 | Done. |

- **Interrupt:** the open block cuts to the new team's colour and text with a fresh punch; the 610ms hold restarts. The value cuts immediately.
- **Burst** (3+ in 2s): no shutter; the value punch, the leader cut and a stream shift only (600ms). `×3` in mono beside the leader name.

### Sold ceremony (4500ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | **Shutter closes:** two ink blocks meet at the screen's horizontal centre (180ms). Black for 80ms. |
| 260 | **Shutter opens** on a new poster: full-screen team primary. The photo block stands at the left (40% width, full height). |
| 520 | Surname punches in across the top of the right side at 20vh, `readableInk`; first name above it. |
| 900 | `Signed for` label, then crest block (14vh) and team name (9vh) punch in (40ms stagger). |
| 1500 | **Price:** a white block cuts in across the lower right (30vh tall); the price in ultramarine at 30vh punches from 1.3 to 1 in 120ms. Static from here. |
| 2000 | `Purse left 640` cuts in at the white block's right end (5vh, mono figures). |
| 2200 | Confetti: two bursts from the top corners, team primary, secondary and ink. |
| 1500 to 4000 | Price holds (2500ms). |
| 4000 | Shutter closes (180ms), holds 80ms, opens on the stage (240ms). |

### Other states

- **Nominate (about 900ms):** a shutter on the photo block only: closes in ink (150ms), opens on the new photo (150ms); name punches in; bid cuts to the opening price with `Opening bid`; stream rows clear by cut.
- **Unsold:** photo to greyscale; an ink block cuts in over the bid area with `Unsold` in white at 16vh. Hold 1300ms.
- **Idle:** the photo block is a flat ultramarine block with `Next up` and the name in white at L1 size; the left column shows the last 5 sales in the stream slots and the purses.
- **Paused:** the timer rule turns `--muted` and the seconds read `Paused`; a 1.2vh `--warn` bar spans the top of the left column.
- **Ambient:** none. The frame is still, like a poster.
- **Reduced motion:** shutters and punches become 150ms fades of the final frame.

### Shell notes

`tf-shell`: `--bg`, no texture. `tf-nav`/`tf-topbar`: `--bg` with a 0.3vh ink rule beneath. `tf-wordmark`: Bricolage 800, sentence case, -0.03em. `tf-rail`: white; `tf-rail-link` active is an ink block with white text. `tf-page-title`: 800 at wdth 75, large (48px), sentence case. `tf-panel`: white block, no radius, no shadow, no border; panels separate by 16px of `--bg`. `tf-panel-head`: 700 label over a 2px ink rule. `tf-btn-primary`: ultramarine block, white 700 text; press inverts to ink. `tf-btn-quiet`: 2px ink outline; `tf-btn-danger`: 2px `--bad` outline, fills on hold. `tf-tag`: sentence-case text with a 2px ink underline. `tf-input`: white, 2px ink bottom rule, ultramarine on focus. `tf-table`: 1px `--line` row rules, 2px ink header rule, leader row an ink block. `tf-stat`: big 800 number over a `--muted` label. `tf-live`: `--bad` square + `Live`. `tf-crest`: square block.

### Don'ts

- No paper grain, halftone, misregistration, tape, stamps or handwriting. This is a screen-clean poster, not print cosplay.
- No serif, no italics, no rotated or tilted elements, no rounded corners, no shadows.
- Ultramarine is the bid (stage) or the primary action (shell). It never fills a panel at rest and never sits next to violet.
- No all-caps labels: caps are for player surnames only.
- The photo is never cut out, masked into a shape, tinted or overlapped by the number.

---

## 6. `home-colours` — Home Colours

**Inspiration:** the stadium LED ribbon board that turns the home side's colour when they score, and draft night's "the pick is in" card. **Feeling:** you can tell who is winning the lot from across the room without reading a word.

**Seed-derived:** the longest digit run of the four seeds proposes many hues, and its strongest ones are violet (`266`, an AI tell and a team colour) and volt (`62`, `65`, `66`, already `deadline-day`'s). Both were rejected, and the single `0` settles it: the theme has no hue of its own, and colour comes from team data. `41` gives the slight warm lean of the graphite. `62`, `26` and `12` give the three band heights (62 + 26 + 12 = 100vh). `12` also gives the 12-step LED chase. `6`, the most frequent digit, gives the six-cell purse ribbon as the base of the layout.

### Tokens

```
--bg #181716        --surface #222220     --surface-2 #32312F
--ink #FFFFFF       --muted #A3A099       --line #484642
--accent #FFFFFF    --accent-ink #181716  --accent-2 #FADF2E
--good #4DCB5C      --bad #FA4F38         --warn #FADF2E
--font-display "Outfit" (700, 800, 900)
--font-body    "Outfit" (400, 500)
--font-mono    "Geist Mono" (500, 700)
--radius 0px   --radius-sm 0px
--shadow 0 10px 28px rgba(0,0,0,.45)
--ease-snap cubic-bezier(.25,1,.35,1)
extras: --lead (leader primary; falls back to --surface-2)   --lead-ink (readableInk(--lead))
        --band-hero 26vh   --band-purse 12vh   --chase steps(12, end)   --dur 360ms
```

Google Fonts: `Outfit:wght@400;500;700;800;900`, `Geist+Mono:wght@500;700` (verified). Outfit has no guaranteed tabular figures: render changing numbers in fixed-width digit slots.

`--lead` and `--lead-ink` are set inline on the stage root from the leading team (section 0.2 of `DIRECTIONS.md` picks the fill; if the primary is within 12% luminance of `--bg`, use the secondary). Atom: the **band**, a full-width horizontal strip with a flat fill and no gaps, borders or radius.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid | 238px (22vh) | Outfit 900, `--lead-ink` on `--lead`, tracking -0.02em |
| Player name | 108px (10vh) | Outfit 800 caps; first name at 4vh, 700 |
| Leader team name | 65px (6vh) | Outfit 800 caps, `--lead-ink` |
| Timer | 108px (10vh) | Geist Mono 700, `--lead-ink` |
| Stream row | 38px (3.5vh) | Outfit 700 caps; amount Geist Mono 700 |
| Purse tokens | 35px (3.2vh) | Geist Mono 700; squad at 1.8vh |
| Labels | 16px (1.5vh) | Outfit 700 caps, 0.12em |

### Stage layout

Three full-width bands. The hero band is one sentence: bid, who, time.

```
+----------------------------------------------------------------------------------+
| TINKERFOOTBALL ● LIVE   LOT 07/42 |                                               |
| LATEST BIDS                   38% |          photo, full-bleed in the right 62%   |
| (NS) NEON STRIKERS           180  |          of this band, face upper-right,      |
| (RT) RED TITANS              170  |          left edge fades into --bg            |
| (NS) NEON STRIKERS           160  |                                               |  62%
| (GH) GOLDEN HAWKS            150  |   FWD                                         |
| (RT) RED TITANS              140  |   Marcus                                      |
| Next up: L. Silva                 |   VANCE                                       |
+===================================+===============================================+
|  180 TKN            (NS)  NEON STRIKERS                                   00:19   |  26%  hero band, filled --lead
|  ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁  (time bar)      |
+==================================================================================+
| (NS) 820 4/10 | (RT) 760 2/10 | (BT) 1000 0/10 | (GH) 910 1/10 | (SW) 880 | (AP)  |  12%  purse ribbon
+----------------------------------------------------------------------------------+
```

- Upper band: `--bg`. Stream left (5 rows, round crest, name, amount; top row `--ink`, older rows `--muted`). Photo right, full colour, bottom 25% fades to `--bg` so the name sits just above the hero band.
- Hero band: fill `--lead`. Left to right: bid numerals with `TKN` at 3vh; round crest at 15vh (white 0.5vh ring) with the team name; timer right-aligned. Before the first bid the band is `--surface-2` and reads `50 TKN · Opening bid · No bids yet`.
- Time bar: a 1vh strip along the hero band's bottom edge in `--lead-ink` at 85%, shortening from the right. Last 10s: the timer numerals sit on a white box with `--bad` digits. Last 5s: the time bar blinks on the second (`steps(2)`), and the band's top edge gains a 0.6vh white line.
- Purse ribbon: `--surface`, six equal cells with 1px `--line` dividers: round crest, tokens, squad. The leader's cell is filled `--lead` so the ribbon and the hero band join into one colour shape.
- Crest: a roundel: team-primary disc, secondary 0.4vh inner ring, monogram in 900.
- Phone: photo top 34% with name; hero band stacked in two rows (bid + timer, then crest + team); 3 stream rows; purse ribbon as a 3 × 2 grid.

### Bid choreography (1160ms)

| t (ms) | What happens |
|---|---|
| 0 | **Band rises:** the hero band's top edge moves up from 26vh to 46vh tall (scaleY on a backing layer, origin bottom, 160ms, `--ease-snap`). It covers the name and position, never the face. |
| 60 | **Chase:** the new team colour runs across the band left to right in 12 vertical steps (`clip-path` inset with `steps(12)`, 360ms). The old colour stays visible ahead of the chase. |
| 120 | In the raised part of the band: crest at 14vh and the team name at 12vh in `readableInk`, cut in (no travel) as the chase passes them. Team and amount only: the amount is the hero number just below. |
| 200 | **Value:** the number cuts to the new amount at scale 1.16 and settles to 1 (220ms). For 100ms the digits are white on any band colour. |
| 300 | The time bar refills to full width in 12 steps (240ms). Timer cuts to full. |
| 420 | Purse ribbon: the new leader's cell fills by the same chase (6 steps, 180ms); the old leader's cell empties and shows `Outbid` for 600ms. Stream rows shift down, new row on top (180ms). |
| 800 | **Band settles:** the top edge returns to 26vh (200ms); the raised crest and name fade (120ms) as the resting leader crest and name, already updated, are revealed. |
| 1160 | Done. |

- **Interrupt:** a new chase starts from the left over the running one; the raised name cuts to the new team; the band stays up and the 380ms hold restarts.
- **Burst** (3+ in 2s): the band stays at rest height; chase, value cut and ribbon update only (600ms). `×3` in mono after the team name.

### Sold ceremony (4500ms, skippable)

| t (ms) | Beat |
|---|---|
| 0 | The time bar and timer cut out. The hero band rises to fill the screen (scaleY from the bottom, 320ms). The whole stage is now the team's colour. |
| 320 | A chase in the team's secondary runs once across the top 2vh of the screen (12 steps, 300ms) and stays as a top stripe. |
| 500 | The photo cuts in as a full-height block on the left 38%, then settles from scale 1.06 (300ms). Name at 10vh in white on its lower edge. |
| 1000 | Right side: `SOLD TO` label, roundel at 26vh (scale 0.8 to 1, 200ms), team name at 12vh. |
| 1700 | **Price:** a white band chases in across the bottom right (24vh tall, 12 steps, 240ms); the price lands on it at 22vh in dark ink (scale 1.2 to 1, 160ms). Static from 1940. |
| 2400 | `PURSE LEFT 640` cuts in at the white band's right end (5vh). Confetti: two bursts from the top corners in team primary, secondary and white. |
| 1940 to 4050 | Price holds (2110ms). |
| 4050 | The colour field drops back down to the 26vh hero band (scaleY, 450ms) and the stage beneath is revealed. |

### Other states

- **Nominate (about 900ms):** the hero band chases to `--surface-2`; the photo cuts and settles from 1.06; name cuts in line by line; the band reads the opening price and `No bids yet`; stream rows clear.
- **Unsold:** hero band chases to `--line` and reads `UNSOLD` at 14vh in `--muted`; photo to greyscale at 60%. Hold 1300ms.
- **Idle:** hero band `--surface-2` reading `Next up: <name>` at L1 size; photo area flat `--surface`; the stream lists the last 5 sales.
- **Paused:** hero band keeps the leader colour at 55% brightness (a `--bg` overlay at 45%), time bar frozen, timer reads `PAUSED` on a white box.
- **Ambient:** none. A single LIVE dot pulses at 1Hz.
- **Reduced motion:** chases and band growth become 150ms fades; colours change by cross-fade.

### Shell notes

`tf-shell`: `--bg`. `tf-nav`/`tf-topbar`: `--surface` band, full width, no border. `tf-wordmark`: Outfit 900 caps. `tf-rail`: `--surface`; `tf-rail-link` active is a white band with dark text. `tf-page-title`: Outfit 800 caps. `tf-panel`: `--surface`, square, no border; `tf-panel-head` is a `--surface-2` band with a caps label. `tf-btn-primary`: white fill, dark 800 caps; `tf-btn-quiet`: `--surface-2`; `tf-btn-danger`: `--bad` text on `--surface-2`, fills on hold. `tf-tag`: caps on `--surface-2`. `tf-input`: `--surface-2`, 2px white bottom line on focus. `tf-table`: banded rows (`--surface` / `--bg`), team rows carry an 8px team-primary left block; the user's own team row is filled with its colour. `tf-stat`: 900 number, caps label. `tf-live`: `--bad` dot + `LIVE`. `tf-crest`: roundel. In the shell, team colour appears only where a team is the subject (a fixture, a standings row, a team page header band).

### Don'ts

- No dot-matrix or pixel font, no LED-grid texture, no scan lines, no scrolling text. The reference is the colour behaviour, not the hardware.
- No gradients between team colours and no tinted or semi-transparent team fills at rest: a team colour is a flat, full-strength band.
- Never put a team-colour crest directly on the same team-colour band without its white ring.
- No theme hue: do not add an accent colour. White is the accent.
- Do not let the raised band reach the face; cap it at 46vh.

---

## 7. Critic rubric addendum (round 2)

The 13 universal criteria and the motion review in `DIRECTIONS.md` section 6 still apply. Add the following. **C1 to C4 are gates: any score under 8 blocks shipping regardless of the mean.**

| # | Criterion | How to check |
|---|---|---|
| C1 | **Three-second glance** | View the settled 1080p frame scaled to 480px wide (or from 5m) for three seconds, then look away. Write down: who is up, the bid, who leads, time left. All four must be right. Repeat on the zero-bid frame (opening price, "no bids yet") and at 1280x720. |
| C2 | **Element whitelist** | List every distinct text or graphic element on the settled frame. Each must map to the section 1 list. Any rating, stat, nickname, jersey number, bid count, delta, ticker, sold/remaining count, meter, duplicated value or filler text is a fail, one point each. |
| C3 | **Three reading levels** | Measure text heights. There are at most three size tiers; the bid is the largest element and at least 2× the next largest text; nothing sits between L1 and L2 sizes; L3 text is at least 2.6vh. |
| C4 | **Face and hero stay clear** | In the mid-bid frame the face is uncovered and the bid value is visible. The overlay shows team and amount only. |
| C5 | **Sold frame content** | The hold frame shows exactly: player photo and name, team crest and name, price, purse left. The price is the largest element and unchanged across frames 1500ms apart. |
| C6 | **Quiet at rest** | Count moving things in a 5s recording of the settled stage with no bids: the timer and at most one ambient motion. Count saturated colours on the frame excluding the photo: accent, leader team colour, and small crest marks only. |
| C7 | **Not a costume** | Could a viewer name a prop, material or in-world joke (tiles, paper, flags, tape, LEDs)? If yes, it fails principle 1. The reference should be felt in layout and motion only. |
| C8 | **Distinct from the others** | Place this frame beside `deadline-day` and the other three: ground, type, composition and motion must each differ from every other direction. |

Direction-specific checks:

- **`floodlit`**: no boxes around stage text; beams are flat polygons with no blur; warm white is used only for the bid; no saturated green; the last-5s frame is visibly darker around the player.
- **`pit-wall`**: 2px gaps between cells are even; every amount is mono and right-aligned; the red rule is the only red at rest; a mid-bid frame shows the tall team-colour row and an untouched photo; no motorsport props.
- **`kit-launch`**: one shared left margin; exactly one ultramarine element at rest; no caps except the surname; the photo block is hard-edged and bleeds off three sides; no shadow, radius, grain or tilt anywhere.
- **`home-colours`**: the hero band and the leader's purse cell share one flat colour; `readableInk` is correct on all six teams (check Golden Hawks and Neon Strikers in particular); the band reads bid, team, time in one line; the raised band stops below the face.

---

## 8. Appendix: seeds and derivations

Generated with `LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 48`. Same method as round 1: digits read in order; overlapping 2- and 3-digit windows (mod 360) propose hues; other digit pairs set ratios and tempo; letter patterns set type voice and motifs. A proposed hue is rejected if it is an AI tell (violet/indigo), already owned by `deadline-day` (volt 63), or a costume cue from a rejected direction. The strings must not appear anywhere in the UI.

| Direction | Seed | Digits | Derivations |
|---|---|---|---|
| `floodlit` | `CeUnsvBFfWqOfcgWp49nTYFlXDpvSMmBf0tPVONxawYJ6Dod` | 4 9 0 6 | `490` mod 360 = `130`: green-black ground. `49`: warm floodlight white (accent). `06`: flare red. `4`: four beams. `4 × 9`: 36% stream column. `6`: 600ms sweep. `Ff`, `Mm`: 500-over-900 lockup. |
| `kit-launch` | `wQi2tZhMURE3dr46RAdbRjh1IgtZLGNVqris9eXuUO6RwXEa` | 2 3 4 6 1 9 6 | `234`: ultramarine. `346`: crimson (urgency). `196`: cool studio-white tint. `46`: 46% photo block. `34`: 34vh bid. `19`: 190ms base. `2`, `3`: two columns, three sizes. Lowercase opening: sentence-case labels. No doubled letters: no echoes or ghost trails. |
| `home-colours` | `6hg2dg6YPd6iYWpwP5FXiYdN412VR7QeyH6YfB1ZNV0t7VIN` | 6 2 6 6 5 4 1 2 7 6 1 0 7 | `266` violet and `62`/`65`/`66` volt: rejected. Single `0`: no theme hue, colour from teams. `41`: warm lean of the graphite. `62`, `26`, `12`: band heights. `12`: 12-step chase. Four `6`s: six-cell ribbon as the base. |
| `pit-wall` | `qzsM2IMum1YDtF40IKwMXLL5fSr90WrUsyfIFZTA5YcvMfaN` | 2 1 4 0 5 9 0 5 | Two `0`s: zero-chroma carbon. `05` twice: red hue 5, five lights. `214`: cool ink. `14`: 140ms shuffle. `90`: right angles, 90ms digit roll. `59`: 5.9vh row. `4`, `0`: 4px radius, no stage shadows. `21`: 2.1× landing row. `LL`: double rail. Four `M`s: mono numerals. |

### Assumptions for the orchestrator

- The shared event hook, `teamIdentity.ts` helpers, overlay host and the 19 semantic tokens already exist from round 1 and are reused unchanged. Each new experience is a new folder under `src/features/auction/experiences/` plus a registry entry.
- `home-colours` needs `--lead` and `--lead-ink` set on the stage root at runtime; this is a style prop on the experience's own root, not a change to the shared contract.
- Section 1 changes what stages render, not what data they receive. Stats, ratings, nicknames and jersey numbers stay in the data and on non-stage pages (player profile, admin tables) where the owner has not asked for their removal.
- All font families and axes above returned HTTP 200 from the Google Fonts CSS API on 2026-12-02. Implementers should still confirm Saira's and Bricolage Grotesque's width axes render and report any substitution.
- Palette contrast (computed): ink on ground is 15.8:1 or better in all four; `--muted` on ground is 5.7:1 or better; ultramarine on studio white is 7.0:1; white on signal red is 3.7:1, so red carries text only at 18px bold and above.
