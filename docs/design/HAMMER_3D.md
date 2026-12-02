# TinkerFootball 3D track: `hammer` (Hammer Price)

Build brief for one WebGL auction experience. Read with `DIRECTIONS.md` section 0 (global rules), `DIRECTIONS_V2.md` sections 0, 1 and 7 (taste, comprehension contract, critic gates), `WORKER_BRIEF.md` and `src/features/auction/experiences/README.md` (plumbing). Folder: `src/features/auction/experiences/hammer/`. No schema changes, nothing here needs a new field.

| id | Name | Tagline | Theme | Swatches |
|---|---|---|---|---|
| `hammer` | Hammer Price | Going once. Going twice. | Dark, warm (`colorScheme: 'dark'`, `order: 9`, not default) | `#0A100D` `#E8AB3B` `#1F5A3F` `#F5EFE2` |

**Known exception.** `DIRECTIONS_V2.md` principle 1 and critic check C7 ban props and materials. The owner asked for this track by name ("3D assets, auction hammering"), so `hammer` is exempt from C7 only. Everything else in the comprehension contract applies in full, and the prop count is capped at five: rostrum, gavel with sound block, player card, leader badge, football.

## 1. Seed, broad takes, the pick

Seed `Vn3PetDQlCRiuX3n9kQJTMVY01y0Uu0Mvg1yKjuihOmiqxxa` (never shown in the UI). Digits `3 3 9 0 1 0 0 1`.

- `33`: a 33 degree lens (long, flat, product-shot perspective) and a 33% bid column. `39`: brass hue 39 for the single accent, and a 39 degree key-light elevation. `339`: crimson hue 339 for the curtain and `--accent-2`. `90`: the gavel swings in pure profile, 90 degrees to the lens. `10`: a 10 degree tap lift in burst mode. `100` + `1`: one hit-stop of about 50ms, one flash, one shake per sale.
- Second six-letter window (`DQlCRi`) sums to 151 mod 360: baize green hue 151 for the ground. Doubled `xx` near the end: two brass bands on the gavel head. Mostly lowercase (23 of 48): the auctioneer's voice is a lowercase serif italic ("Going once"), used for three phrases only.

Broad takes:

1. Saleroom rostrum at night: mahogany top, green baize, one gavel, one spotlight.
2. Trophy-room plinth: the player card under a glass dome, the gavel on a marble ledge.
3. Stadium tunnel: the card on a flight case under floodlights, the gavel hits a steel drum.
4. Desk-top auction seen from above: card, coins and gavel as a top-down still life.
5. Boardroom table on deadline night: contract, pen, gavel instead of a signature.
6. Centre circle: a giant gavel strikes the centre spot, floodlight beams as rim light.
7. Kit-room bench: the card hangs on a peg, a wooden mallet on the bench.
8. Coin stack: the price is a physical tower of brass tokens that grows per bid.
9. Judge's bench: twin brass lamps, marble block, very formal.
10. Paddle room: six team paddles rise from the bottom edge, a gavel answers each.

**Pick: 1**, with the football from 6 as a small resting prop. It has the fewest objects, a dark even ground for DOM text, and the swing reads in profile from the back of the room. Rejected: 8 and 10 put changing information into 3D objects (unreadable on a projector); 4 hides the swing (top-down has no arc); 2, 3, 5, 7, 9 add props that say nothing about the bid.

**Shape of the solution.** Three columns: history left (DOM), money centre (DOM bid above the 3D gavel, so the hammer strikes directly under the price), who right (3D photo card, DOM name). All text is DOM. The canvas is a full-bleed layer behind the DOM and never carries information that is not also in the DOM.

## 2. Tokens and fonts

```
--bg #0A100D        --surface #131C17     --surface-2 #1C2921
--ink #F5EFE2       --muted #96A39B       --line #2A3A31
--accent #E8AB3B    --accent-ink #14100A  --accent-2 #B22450
--good #5FD08A      --bad #E5484D         --warn #E8AB3B
--font-display "Barlow Condensed" (700, 800)
--font-body    "Barlow" (400, 500, 700)
--font-mono    "IBM Plex Mono" (500, 700)
--radius 2px   --radius-sm 1px
--shadow 0 10px 28px rgba(0,0,0,.5)
--ease-snap cubic-bezier(.2,.9,.2,1)
extras: --hm-font-serif "Fraunces" (600 italic)   --hm-baize #1F5A3F   --hm-mahogany #4A1F14
        --hm-brass-deep #9C6F1F   --hm-scrim rgba(10,16,13,.86)   --hm-plate #F5EFE2   --hm-plate-ink #14100A
        --hm-ease-fall cubic-bezier(.55,0,1,.45)   --hm-dur 240ms
```

`meta.fonts`: `https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Barlow:wght@400;500;700&family=Fraunces:ital,wght@1,600&family=IBM+Plex+Mono:wght@500;700&display=swap`. Barlow Condensed has tabular figures; still set `font-variant-numeric: tabular-nums` on every changing number.

Rules: brass `--accent` has one job on the stage, the bid plaque (flat fill, dark ink, a 2px inset hairline in `--hm-brass-deep` like an engraved lot plate; no gradient, no gloss in CSS). `--accent-2` appears only in the last 10 seconds. Team colours appear on the leader slab, bid rows, purse crests and the 3D badge. Fraunces italic is used only for `Opening bid`, `Going once`, `Going twice`, `Passed`.

### Stage type scale (1080p)

| Element | Size | Spec |
|---|---|---|
| Current bid (L1) | 248px (23vh) | Barlow Condensed 800, `--accent-ink` on the brass plaque; `TKN` at 2.6vh, baseline right |
| Surname (L1) | 114px (10.5vh) | 800 caps; first name 3.6vh, 700, above. Shrink steps 100/82/68% per section 0.4 |
| Leader name, timer (L2) | 60px (5.5vh) | 800 caps on an ivory plate with a 12px team-primary slab; timer IBM Plex Mono 700 |
| Bid row, purse tokens (L3) | 36px (3.3vh) | 700 caps; amounts mono 700, right-aligned |
| Labels, position tag, lot (L3) | 17px (1.6vh) | Barlow 700 caps, 0.12em; serif phrases 2.8vh Fraunces italic |

## 3. Assets (CC0, all verified on `api.polyhaven.com/files/<id>` and by HEAD on `dl.polyhaven.org`)

| Use | Poly Haven id | Files (1k) | Bytes |
|---|---|---|---|
| Reflections only (never drawn as background) | HDRI `theater_01` | `HDRIs/hdr/1k/theater_01_1k.hdr` | 1,650,130 |
| Gavel, sound block, rostrum | texture `dark_wood` (mahogany, satin) | `Textures/jpg/1k/dark_wood/dark_wood_{diff,nor_gl,arm}_1k.jpg` | 1,717,893 |
| Curtain (diffuse is already red); its normal map is reused on the baize | texture `velour_velvet` | `Textures/jpg/1k/velour_velvet/velour_velvet_{diff,nor_gl}_1k.jpg` | 1,431,541 |

Base URL `https://dl.polyhaven.org/file/ph-assets/`. Save under `public/assets/3d/hammer/{env,wood,velvet}/` plus a `CREDITS.txt` (Poly Haven, CC0). Total 4.8MB of the 8MB budget. If `cwebp` is available, convert the five JPGs to WebP q82 (expect about 2MB).

Checked and rejected: there is **no brass, gold or brushed-metal texture** on Poly Haven (the metal category is rust and corrugated iron), so brass is a procedural material. There is no green baize or felt: use a flat colour with the velvet normal map. Model `football` (4.3k tris) is a deflated, worn ball; `dirty_football` is 37k tris and muddy; `wooden_hammer_01` is a workshop mallet. None fit: gavel and ball are procedural. Spare options if a look fails: `rosewood_veneer1`, `black_walnut_veneer_01`, `marble_01` (all exist), HDRIs `music_hall_01`, `billiard_hall`, `studio_small_08`.

## 4. Scene graph

Units are metres, Y up, rostrum top at y = 0. Canvas: `<Canvas dpr={[1, 1.5]} shadows gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }} camera={{ fov: 33, near: 0.1, far: 20 }}>`, ACES tone mapping, clear colour `--bg`, `fog` from 4 to 9 in `--bg`.

**Layout-driven rig.** Vertical FOV is fixed, so the visible width changes with aspect ratio. Read `W = viewport.getCurrentViewport(camera, [0,0,0]).width` (3.05 at 16:9) and place objects at fractions of `W` so they stay under their DOM columns at 16:9, 16:10 and 4:3: gavel group x = 0, badge x = -0.115 W, ball x = +0.13 W, card centre x = +0.31 W.

| Object | Geometry (procedural) | Material | Position / notes |
|---|---|---|---|
| Rostrum top | box 3.6 x 0.12 x 1.2, plus a 3.6 x 0.9 fascia box below the front edge | `dark_wood` standard material, repeat (3,1), env intensity 0.5 | top face at y = 0, centred on x = 0, z from -0.6 to 0.6. Receives shadow. |
| Brass lip | box 3.6 x 0.012 x 0.012 along the front top edge | brass | the one horizontal highlight in the frame |
| Baize inlay | plane 3.3 x 0.95, y = 0.001 | physical: colour `--hm-baize`, roughness 0.95, sheen 0.4 (`#3E8C66`), normal map = velvet `nor_gl` repeat (6,2), normalScale 0.35 | receives shadow |
| Sound block | `LatheGeometry`, radius 0.16, height 0.05, rounded edge, 48 segments | `dark_wood`, clearcoat 0.4 | (0, 0, 0.2). Casts and receives. |
| Gavel head | lathe: barrel length 0.22, radius 0.062, shallow waist, chamfered faces, 48 x 24 | physical `dark_wood`: clearcoat 0.5, clearcoatRoughness 0.25, repeat (2,1), grain along the axis | child of the gavel pivot |
| Head bands (2) | cylinders radius 0.0635, width 0.014, 14mm from each face | brass | the `xx` motif |
| Handle | lathe: length 0.46, radius 0.013 to 0.02, three turned beads, a flared butt | same lacquered wood | along -x from the pivot |
| **Gavel pivot** | empty group at the butt: (0.46, 0.08, 0.2); rotate about world z | | angle `a` = 0 at rest (head face flat on the block), positive raises the head. The swing is in the screen plane. |
| Player card | plane 0.69 x 0.92 (3:4), 6mm brass edge behind it (box), slim brass foot | photo: standard material, `map` + `emissiveMap` = photo, emissive 0.85, roughness 0.6, `toneMapped={false}`; `object-fit: cover` by UV crop, eyes in the upper third | centre (0.31 W, 0.46, -0.2), rotation y = -5 degrees. No tilt, no glass, no vignette. |
| Leader badge | shield `ExtrudeGeometry`, 0.2 x 0.26, depth 0.03, bevel 0.006; brass rim = same shape scaled 1.06 behind | face: `CanvasTexture` 256px drawn in code: primary above a diagonal, secondary below, monogram in `readableInk`; clearcoat 0.6 (enamel) | (-0.115 W, 0.13, 0.12), leaning back 12 degrees. Hidden until the first bid. |
| Football | 32-panel ball, radius 0.11: build the 12 pentagon and 20 hexagon patches from an icosahedron, subdivide, project to the sphere, inset 4% for seams over a dark core sphere at r 0.985 (about 5k tris) | ivory and near-black panels, roughness 0.55 | (0.13 W, 0.11, 0.3). Timebox 45 minutes; if it overruns, ship a plain ivory sphere with pentagon decals from a `CanvasTexture`. |
| Curtain | plane 8 x 3.4, 120 x 1 segments, vertices pushed in z by a sum of two sines (folds, amplitude 0.06) | velvet `diff` multiplied by `#7A2036`, `nor_gl`, roughness 0.9, sheen 0.5 | z = -2.4. Lit only on the right half; the left half stays near black for the bid list. |
| Impact FX | one `Points` cloud (120 points, soft-dot `CanvasTexture`, additive) and one flat ring mesh on the baize | basic, transparent | at the block; invisible except on SOLD |

Brass: `MeshStandardMaterial` colour `#D4A94E`, metalness 1, roughness 0.28, env intensity 1.1, optional 256px streak-noise `CanvasTexture` as `roughnessMap` for a brushed look.

Lights (start values, tune by eye against the screenshots):

| Light | Setup |
|---|---|
| Environment | `theater_01_1k.hdr` through drei `<Environment files background={false} environmentIntensity={0.35} />` |
| Key | warm spot `#FFD9A0` at (-1.7, 2.3, 2.2), target the block, 39 degree elevation, angle 0.42, penumbra 0.8, intensity about 60, `castShadow`, 1024 map, bias -0.0004. Only gavel, block, badge, ball and card cast. |
| Card fill | spot `#FFF1DC` at (0.31 W, 1.6, 2.0) on the card, no shadow, intensity about 12 |
| Rim | directional `#9FC7B4` from (1.5, 1.2, -2), intensity 0.6, gives the gavel a cool edge |
| Curtain wash | spot `--accent-2` from below right, intensity about 8, no shadow |
| Strike light | point `#FFE9C0` 6cm above the block, intensity 0 except on impact |

Camera shots (position, then look-at):

| Shot | Position | Look-at | Used for |
|---|---|---|---|
| `rest` | (0, 0.62, 2.9) | (0, 0.20, 0) | settled stage. At 16:9: top surface spans 55 to 70% from the top of the frame, fascia fills the bottom 30%, card spans 9 to 59%. |
| `tension` | (0, 0.58, 2.74) | (0, 0.20, 0.05) | last 5 seconds (a 6% push; more would slide the card out from under its DOM name) |
| `strike` | (-0.55, 0.30, 1.35) | (0.02, 0.10, 0.2) | SOLD wind-up and impact, low three-quarter, the head comes down in near profile |
| `reveal` | (0.10, 0.50, 2.35) | (0.12, 0.26, 0) | SOLD hold: gavel resting bottom-centre, card right |

## 5. Stage layout (DOM over the canvas)

Type sits on three static scrims, not on boxes: `--hm-scrim` from the left edge fading out at 36% width; a top strip; and a bottom gradient from transparent at 68% to `--hm-scrim` at 80%, so the fascia falls into shadow under the name and purses.

```
+------------------------------------------------------------------------------------+
| TF  ● LIVE   LOT 07/42                         Next up: L. Silva        |  00:19  |  |  7%
+---------------------------+----------------------------+---------------------------+
| LATEST BIDS           33% |                        34% |                       33% |
|                           |      +----------------+    |      +---------------+    |
| [NS] NEON STRIKERS   180  |      |                |    |      |               |    |
| |RT| RED TITANS      170  |      |   180  TKN     |    |      |    player     |    |  bid plaque 12..36%
| |NS| NEON STRIKERS   160  |      |                |    |      |    photo      |    |
| |GH| GOLDEN HAWKS    150  |      +----------------+    |      |   (3D card)   |    |  card 9..59%
|                           |      ▌ NEON STRIKERS       |      |               |    |  leader 38..44%
|                           |                            |      |               |    |
|                           |    (badge) ==gavel==O (ball)      +-------+-------+    |  top surface 55..70%
|~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ brass lip ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|  70%
|                           |   [bid strap lands here]   |  FWD                      |
|                           |                            |  Marcus                   |  name 72..88%
|                           |                            |  VANCE                    |
| [NS] 820 4/10 | [RT] 760 2/10 | [BT] 1000 0/10 | [GH] 910 1/10 | [SW] .. | [AP] ..  |  89..100%
+------------------------------------------------------------------------------------+
```

- **Bids (left):** 4 rows (5 at 1080p if row text stays 3.3vh). Top row on an ivory plate, the rest plain text with a 6px team-primary slab. Crest chip, team name, amount. Nothing else.
- **Centre:** brass plaque with the bid; leader line under it (12px team slab + name, no crest: the 3D badge is the crest; the fallback renders a DOM crest instead). Zero-bid: plaque shows the opening price with `Opening bid` in Fraunces above it, leader reads `No bids yet` in `--muted`, badge hidden.
- **Right:** the 3D card; under it on the dark fascia the position tag, first name and surname.
- **Timer:** mono digits in an ivory box, top right, rAF-driven (`useCountdown`). Last 10s: box turns `--accent-2` with ivory digits. Last 5s: the caption under the box reads `Going once` (5 to 4) then `Going twice` (3 to 1), and the gavel hovers (section 6). This caption is the timer's escalation, not a new element; cut it if the critic counts it against the whitelist.
- **Purses:** six cells: crest, tokens left (mono), squad `4/10`. The leader's cell sits on an ivory plate. `Outbid` tag for 600ms on the previous leader.
- **Kiosk:** drop the `TF ● LIVE` items; lot, next-up and timer stay.
- **1440x900 and 1280x720:** same grid, `clamp()` sizes; the rig keeps 3D objects under their columns.

**Phone portrait (390x844)** in the section 0.4 order: status strip; photo as a DOM `<img>` (38%) with the name over a bottom scrim; brass plaque and leader; timer; 3 bids; purses as a swipe row. 3D is reduced to a **mini canvas** (100vw x 18vh, behind the plaque's lower edge): gavel and block only, static camera at (0, 0.25, 1.5), DPR 1, no shadows, no HDRI (drei `<Environment>` with three `<Lightformer>` strips, no download), `frameloop="demand"` so it renders only while the gavel moves.
**Phone landscape and any viewport under 500px tall:** no canvas. Two columns (photo and name left; plaque, leader, timer, 3 bids right), purses row, and the 2D SVG gavel (section 9) in the plaque's corner.

## 6. Choreography

One timeline driver in `useFrame`, refs only (no React state per frame). Every event starts a new timeline from the gavel's and camera's **current** values, so interrupts never snap. `a` is the gavel angle in degrees. Stage reads `activeEvent` (fall back to `live.lastEvent` if bids do not arrive there).

**Idle ambient (C6: one motion):** the camera drifts on x by plus or minus 0.02 over 16s (sine). Nothing else moves. The gavel is still.

**Bid (980ms, budget 1400ms)**

| t (ms) | What happens |
|---|---|
| 0 | Gavel lifts, `a` 0 to 18 in 110ms, `--ease-snap`. |
| 110 | Falls 18 to 0 in 70ms, `--hm-ease-fall`. |
| 180 | **Tap.** Block squashes on y 1 to 0.97 to 1 (120ms). Strike light 0 to 1.5 to 0 (160ms). Camera nudges 0.04 toward the block and back by 700ms. Gavel rebounds to 4 degrees and settles by 360ms. Wood knock plays here. |
| 180 | DOM: the plaque value swaps on the tap frame (old digits cut, new digits drop 12px with a 1.08 to 1 scale, 200ms). No count-up, never a stale number. Timer snaps to full and its box flashes ivory for 80ms. |
| 180 | BidFlash: a flat team-primary strap (crest, team name, amount in `readableInk`) rises into the centre fascia band (72 to 86% from the top, 34% wide), 160ms. It covers neither the face nor the plaque. |
| 240 | Badge: the old badge tips back flat (140ms), its texture swaps, the new one stands up with a 6 degree overshoot (220ms). Leader line and bid rows update; the new top row wipes in, the last row leaves. |
| 820 | Strap drops out (160ms). 980: done. Exit on interrupt is 80ms. |

- **Burst (3+ in 2s):** tap only: `a` 0 to 10 to 0 in 60 + 40ms, tap at 100ms, no camera nudge, no badge tip (texture swap only). The strap stays up and swaps its text; a `×3` token sits beside the leader name until 2s pass without a bid. 600ms.
- **Interrupt:** a new bid retargets the gavel from wherever it is: if `a` > 6 it falls straight to the tap (heavier, quicker); otherwise it re-lifts. Taps never queue.

**Last 5 seconds:** over 600ms the gavel rises to `a` = 55 and hovers with a 1.2 degree tremor at 3Hz; the camera eases from `rest` to `tension` across the remaining seconds; key angle narrows 0.42 to 0.30 and environment 0.35 to 0.2. Each second the clock ticks. A bid now makes the gavel fall the full 55 degrees in 110ms (the loudest tap of the lot), then camera and lights return to `rest` in 400ms.

**Sold (4600ms, skippable, price static for 2600ms)**

| t (ms) | Beat |
|---|---|
| 0 | Stage DOM (bids, purses, timer, plaque) fades to 0 in 180ms; the name stays. Camera travels `rest` to `strike` (450ms, ease-in-out). Gavel winds up to `a` = 78 (450ms, `--ease-snap`). Environment to 0.12, key angle to 0.26: the room goes dark around the block. Sound: the room holds its breath. |
| 450 | **Hold 170ms.** Nothing moves. Silence. |
| 620 | Fall: 78 to 0 in 80ms, `--hm-ease-fall` (5 frames, accelerating). |
| 700 | **Impact.** Hit-stop: freeze gavel and camera for 3 frames (50ms). Strike light 0 to 6 to 0 over 180ms. One DOM flash, `--ink` at 0.5 to 0 in 220ms. Block squash 0.94. Shock ring on the baize scales 1 to 3.2, opacity 0.5 to 0 (380ms). Dust: 96 points burst outward and up from the contact ring (life 900ms, gravity, fade), 24 slow motes hang in the key beam for 2s. |
| 750 | Camera shake, 6 frames, decaying: offsets 0.018, -0.013, 0.009, -0.006, 0.003, 0 (x and y out of phase). Gavel rebounds to 9 degrees at 780ms, settles flat by 960ms and **stays down**. |
| 750 | `SOLD` (Barlow Condensed 800, 15vh, `--accent`) stamps in top left: scale 1.5 to 1 in 120ms, no bounce. |
| 950 | Camera `strike` to `reveal` (550ms). The card and the settled gavel share the frame. |
| 1100 | Team slab wipes in on the left 40%: flat team-primary, crest 22vh, team name 9vh in `readableInk`. |
| 1500 | **Price plaque** drops onto the lower centre and lands hard (translate -40px to 0, 140ms, a second, quieter knock): brass, price at 26vh, `TKN`, and `LEFT 830` (purse left) at L3 beneath. Static from here. Player name sits under the card. |
| 1500 to 4100 | Hold. Only the 24 motes move. Frame content: player photo and name, team crest and name, price, purse left. |
| 4100 | DOM out in 250ms; camera to `rest` in 500ms; lights back. The stage underneath is already showing the new state. `onDone` at 4600. |

No confetti in this direction: the dust is the particle moment. **Skip or early unmount:** when `activeEvent` stops being this sale, kill particles, drop the gavel to rest and return camera and lights within 300ms.

**Other states**

- **Unsold (2200ms):** the gavel, usually hovering, is lowered by hand speed: `a` to 0 over 600ms, ease-in-out, no rebound, no flash, no shake, a soft felt thud. The card's emissive falls 0.85 to 0.35 (dimmed, still full colour). The plaque becomes an ivory plate reading `Passed` in Fraunces italic. Hold 1300ms, then the card slides off to the right (400ms). No red, no cross.
- **Nominated (1000ms):** the card slides onto the rostrum from the right, x from W to rest in 520ms `--ease-snap`, then rocks 4 degrees on z and settles (280ms). A wood slide and a tock. DOM: `LOT 08/42` strap in the centre fascia band (600ms), first name then surname wipe in at 300ms, the plaque shows the opening price with `Opening bid`, leader `No bids yet`, the badge tips flat.
- **Idle (ring empty):** no card. The ball rolls 0.25 to the right into the card's place and stops (once, on entering idle). Centre reads `Stand by` at L2 with `Next up: <name>`; the left column lists the last 4 sales. Gavel resting.
- **Paused:** gavel resting; over 600ms the environment drops to 0.12 and the key to 35%; the drift stops and the canvas switches to `frameloop="demand"` (zero GPU work while paused). Timer box reads `HOLD`; an ivory strap `Auction paused` sits in the centre fascia band.
- **Reduced motion:** the canvas renders still frames only (`frameloop="never"`, one `invalidate()` per state change). The gavel snaps between three poses (rest, raised for the last 5s, down after a sale); no camera travel, shake, flash or particles. Overlays are 150ms fades of their final frame, held for the same reading time.

## 7. SFX pack (`sfx`, synthesised with `src/lib/sfx/synth.ts`; no audio files)

The host calls the pack at the event's t = 0, so each sound is scheduled with `at` to land on its visual frame.

| Sound | Spec |
|---|---|
| `bid` | **Wood knock at `at: 0.18`:** bandpassed noise click (1900Hz, q 1.4, 35ms) over a sine thump 210 to 92Hz (85ms), verb 0.25. A faint brass ting (`fm`, ratio 3.5, index 1.5, gain 0.05, 250ms) at `priceNote(amount)` so pitch rises with the price. `isFirst`: knock gain +20%. |
| `burst(n)` | Tight knock at `at: 0.10`, gain 0.8, 22ms click, no ting; thump pitch +1 semitone per step up to +6. |
| `sold` | `at: 0`: breath, low-passed noise (600 to 200Hz) swelling for 450ms then cut dead at 0.45 (the silence matters). **`at: 0.70`: gavel crack:** noise bandpass 2400Hz, 28ms, gain 0.5, verb 0.55 (room reverb); body sine 170 to 52Hz, 300ms, gain 0.9; **low boom** sine 58 to 38Hz, 700ms, gain 0.6. `at: 0.78`: rebound tick, gain 0.25. `at: 0.85`: **crowd murmur swell**, two bandpassed noise layers (700 to 1300Hz and 1900 to 2600Hz), attack 0.5s, hold 0.8s, release 1.4s, gains 0.14 and 0.09, panned left and right, verb 0.6. `at: 1.50`: plaque knock (gain 0.5) and one warm low chord (sawtooth, lowpass 1800 to 800Hz, voicing 0, 7, 12, 16 on `priceNote(price, 60) - 12`, gain 0.2, release 0.8s). |
| `unsold` | `at: 0.60`: felt thud (sine 120 to 70Hz, 120ms, gain 0.35; low-passed noise 400Hz, 50ms). Then two soft sines a minor third apart, falling, gain 0.06, verb 0.3. |
| `nominate` | Wood slide: bandpassed noise 900 to 500Hz, attack 50ms, 300ms, gain 0.1. Tock at `at: 0.52` (knock at half gain). |
| `tick(s)` | **Ticking clock:** noise bandpass 3200Hz, q 6, 12ms, gain 0.22 plus a 1100Hz blip; even seconds use 2400Hz and 800Hz (tock). Gain +8% per second. At `s = 1` a double tick 90ms apart. |
| `timerEnd` | none: the strike follows. |
| `pause` / `resume` | two low woodblock notes, falling for pause, rising for resume. |
| `outbid`, `uiTap` | a dull knock with a falling tone; a 10ms tick. |

No loops and no ambient bed: the pack interface has no stop channel, and the room should be quiet between hits.

## 8. Shell notes (`tf-*` under `[data-theme="hammer"]`; no WebGL outside the auction stage)

`tf-shell`: `--bg` with one static radial lift of `--surface-2` top right; no texture. `tf-nav`, `tf-topbar`: `--bg` with a 1px `--line` bottom rule and a 2px brass rule under the active link only. `tf-wordmark`: Barlow Condensed 800 caps. `tf-rail`: `--surface`; `tf-rail-link[aria-current="page"]`: ivory text with a 3px brass left edge. `tf-page-title`: Barlow Condensed 800 caps, 0.01em. `tf-panel`: `--surface`, 2px radius, 1px `--line`, no shadow; `tf-panel-head`: caps label and a hairline. `tf-btn-primary`: flat brass, dark ink, 2px radius; press = translateY(2px) for 80ms (a small gavel tap); `tf-btn-quiet`: 1px `--line`; `tf-btn-danger`: `--bad` text and outline. `tf-tag`: caps text with a 2px brass or team underline, no fill. `tf-input`: `--surface-2`, 1px `--line`, brass focus ring 2px. `tf-table`: hairline rows, amounts in mono, leader row on an ivory plate. `tf-stat`: number in Barlow Condensed 800, label in caps. `tf-live`: `--accent-2` dot, 1Hz opacity pulse. `tf-crest`: flat shield, primary over secondary, monogram. Fraunces italic does not appear in the shell.

## 9. Performance and fallback

**Install:** `three`, `@react-three/fiber@^9`, `@react-three/drei@^10` (React 19 needs fiber 9). Import from drei only `Environment`, `Lightformer`, `useTexture`, `PerformanceMonitor`.

- **Lazy:** `index.tsx` imports no three code. `Stage.tsx` renders the DOM layout plus `const Scene = lazy(() => import('./scene/Scene'))` inside `<Suspense fallback={<Backdrop2D />}>`, so text paints at once and the 3D fades in (300ms opacity on the canvas wrapper) when ready. Add `manualChunks` so three, fiber and drei form one chunk loaded only for this theme.
- **Budget:** about 20k triangles (limit 150k), under 40 draw calls, one 1024 shadow map, five 1k textures and one 1k HDR. No post-processing: no bloom, depth of field or SSAO. The flash is a light plus a DOM layer.
- **Frame loop:** `always` while active and idle; `demand` when paused, on phones and when the tab is hidden; `never` under reduced motion.
- **Degrade:** `PerformanceMonitor`: below 50fps for 2s, set DPR 1; still low, turn off the shadow map and the curtain wash; still low, switch to the fallback for the session. Geometry and materials are created once in `useMemo`; the badge texture redraws only when the leader changes; the photo texture is disposed on player change.
- **Photo texture:** `useTexture` with `crossOrigin = 'anonymous'` (Unsplash demo URLs and Supabase public storage send CORS headers). On load error, hide the 3D card and show the fallback's DOM photo in the same screen rectangle.
- **Overlays never own a canvas.** `BidFlash`, `SoldCeremony`, `UnsoldStamp`, `NominatedIntro` are DOM only and run on the same clock as the Stage's scene. In `compact` mode (captain and admin consoles, no Stage) they draw the **2D gavel**: an inline SVG gavel and block in profile (mahogany and brass flat fills), rotated with `transform` on the same angles and timings, including the 3-frame hit-stop.
- **Fallback (`Backdrop2D`)**, used when WebGL is missing (`canvas.getContext('webgl2')` fails), on `webglcontextlost`, with `?hammer3d=0`, on short viewports, and while the chunk loads: `--bg`, a static CSS baize band with a brass lip at 70%, the photo as a DOM image in the card's rectangle, a DOM crest in the leader line, and the SVG gavel at centre. Same layout, same timings, same sounds.
- **Debug:** `?hmt=<ms>` freezes the sold timeline at that time (for screenshots at 450, 700, 760, 1600, 3000). Headless Chrome may have no GPU: if `shot.mjs` shows the fallback, add `--use-angle=swiftshader --enable-unsafe-swiftshader` to its launch flags and judge frame rate in a real browser only.

## 10. Don'ts

- No information in 3D: no 3D text, no price coins, no token stacks, no numbers on objects. The only texture with letters is the badge monogram.
- No sixth prop. No auctioneer figure, hands, lamps, paddles, trophies, crowd or chairs.
- No bloom, glow, lens flare, depth of field, film grain or chromatic aberration. No orbiting or constantly moving camera.
- Never treat the photo: no frame mouldings, glass reflections, tilt beyond 5 degrees, greyscale or vignette. Nothing crosses the face.
- No ratings, stats, nicknames, notes, bid counts, deltas, tickers or meters (comprehension contract).
- Brass is the bid plaque only. No brass gradients or metallic CSS text. No gold-on-black "luxury" typography; Fraunces is three phrases.
- The gavel never swings without an event, and never taps twice for one bid.
- No real auction-house names, logos or lot-catalogue branding.

## 11. Critic addendum (in addition to `DIRECTIONS.md` section 6 and `DIRECTIONS_V2.md` section 7, minus C7)

| # | Check | How |
|---|---|---|
| H1 | **Three-second glance** (gate) | Settled 1080p frame scaled to 480px wide, three seconds: name who is up, the bid, the leader, the time left. Repeat on the zero-bid frame, at 1280x720, on the fallback, and on a frame with the gavel raised in the last 5s. The bid must be the largest element in every one, and at least 2x the surname. |
| H2 | **Text is never on live 3D** | Every text element sits on a scrim, plate or the dark fascia. Sample the pixels behind each: contrast with the text at least 7:1 at rest and during the strike light. No text is a texture. |
| H3 | **Element whitelist** (gate) | List every text and graphic on the settled frame against the contract. The five props are exempt; anything else unlisted fails. |
| H4 | **Frame rate** (gate) | Real Chrome, 1920x1080, DPR 1, `?autopilot=1` for 60s, on the 2019 laptop or with 4x CPU throttle on a newer one. Log rAF deltas: median at or under 16.7ms, 95th percentile at or under 20ms, no frame over 50ms during a sale, none over 33ms otherwise. Heap flat across 10 lots (no texture leak). Paused: zero frames rendered. |
| H5 | **Hammer impact feel** | Step the sold timeline frame by frame (`?hmt=`): a visible wind-up and a still hold of at least 150ms; the fall takes 5 frames or fewer and accelerates; contact, flash, hit-stop and crack sound coincide within 30ms; the head rebounds once and stays down; the shake has decayed within 8 frames; dust reads as dust, not confetti. Ask: does it feel heavy? If the head looks like it floats or bounces twice, it fails. |
| H6 | **Bid tap** | Tap lands by 180ms with its knock; the plaque value changes on that frame; five bids in three seconds give five clean taps or burst taps, no queue, no stale number; the face and the plaque stay uncovered. |
| H7 | **Sold frame** | The hold frame shows exactly player photo and name, team crest and name, price, purse left; price static for at least 1500ms; total 4 to 5s; skipping mid-swing returns to a correct stage within 300ms. |
| H8 | **Quiet at rest** | In a 5s recording with no bids only the timer and the camera drift move. Saturated colours outside the photo: brass, the leader's team colour, the dim crimson curtain. |
| H9 | **Materials** | Brass reads as metal (sharp warm highlights, not yellow plastic); the wood shows grain along the handle with no UV seam facing the camera; the baize is matte; shadows are soft and attached (no peter-panning, no acne). |
| H10 | **Fallback and phone** | `?hammer3d=0`, `?motion=reduce`, 390x844 and 844x390 all show the full information with the same layout logic, no scroll, and a gavel that still strikes on a sale. |
