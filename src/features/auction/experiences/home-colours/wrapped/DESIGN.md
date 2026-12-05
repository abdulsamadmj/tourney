# Home Colours Wrapped: design notes

The Wrapped slides are stills of the Home Colours stage in its portrait layout (1080 x 1920),
not a reading of the theme's name. The earlier terrace skin (card-display mosaics, scarves, tifo,
bunting, chants) is gone.

Reference screenshots (demo autopilot, `/t/super-7s-champions-cup-2026/auction?theme=home-colours`),
kept in the session scratchpad under `hc-redo/stage/`:
`port-live-1.png`, `port-flash-1.png`, `port-sold-1.png`, `port-unsold-1.png`, `port-idle-1.png`,
`port-opening-1.png`, `land-live-1.png`, `land-flash-1.png`, `land-sold-1.png`, `land-idle-1.png`,
`land-unsold-1.png`, `board-home-colours-1920x1080-board.png` (randomiser board),
`reveal-home-colours-1920x1080-end.png` (squad reveal).

## The stage's language

- **Palette.** Graphite ground `#181716`, surfaces `#222220` (purse ribbon, idle photo area) and
  `#32312F` (band with no leader), hairlines `#484642`, muted `#A3A099`, white accent, red `#FA4F38`
  only for the live dot, the outbid tag and the last-seconds timer. The theme has no hue of its own:
  **colour comes only from the leading club**, as flat, full-strength, full-bleed bands. Ink on a
  band is white or graphite by measured contrast (`inkOn`), so cyan and green bands carry dark type.
- **Type.** Outfit everywhere, Geist Mono for amounts. Hero number: Outfit 900, line-height 0.74,
  every digit in a fixed 0.6em slot (`Digits`), unit `TKN` in 800 caps beside its foot. Surname 800
  caps (0.86 line-height) under a 700 mixed-case first name; club names 800 caps; labels 700 caps at
  0.12em tracking in muted. Amounts, purse tokens and the timer in Geist Mono 700.
- **Shapes.** Radius 0. Full-width horizontal bands. The **roundel** crest: club disc, white outer
  ring, second-colour inner ring, 900 monogram. (Owner rule, Dec 2026: an uploaded logo is never put
  in a circle; Wrapped shows it bare, capped at the crest box, and only uses the roundel as the
  monogram fallback.) The white **price band** of the ceremony. The red **OUTBID** tag. Hairline
  dividers between purse cells and under the last lot.
- **Composition (portrait).** Head row (`T` wordmark, white label, muted lot mark). Upper band: the
  player photo right-aligned at 900:1100, graded into graphite left, top and bottom; position, first
  name and surname bottom-left on it. Hero band: bid number + unit, timer on the right, the leader row
  (ringed roundel + club) under it, a thin time bar on its bottom edge in band ink. Then the stream of
  bid rows (roundel, caps name, mono amount; top row white, the rest muted), the last-lot row, and the
  purse ribbon (surface cells; the leading club's cell filled with its colour).
- **Signature moments.** The sold ceremony: the club's colour fills the screen, its second colour as
  a stripe across the top, the player full width with the name on the photo, "SOLD TO", roundel and
  club, then the white price band with the price in graphite and "PURSE LEFT" in mono. Unsold: the
  band turns `#484642`, "UNSOLD" in muted 900, the photo dims. Idle: graphite band, the photo area
  becomes a surface panel. Randomiser: the band in the colour of the team on turn, the turn order as
  the purse ribbon.
- **Motion.** The 12-step LED chase (hard `steps(12)` clip reveal, 360ms) for every colour change;
  cuts with no travel for type, line by line (120 / 200 / 280ms); the photo settling from 1.06; the bid
  number popping from 1.16; the sold field growing out of the hero band; the roundel landing from 0.8;
  the newest bid row sliding in from above. Ease `cubic-bezier(0.25, 1, 0.35, 1)`.

## Slide to stage moment

| Slide | Stage moment |
| --- | --- |
| intro | Idle board: surface photo area with the tournament roundel, name block, graphite band with the bid total, clubs as purse cells |
| topSigning | Sold ceremony, portrait layout: club field, stripe, photo + name, "Sold to" + club, white price band (bids in the purse-left slot) |
| mostCompetitive | Live lot: photo + name, band in the buyer's colour with the bid count and leader row, bid rows (sold / opening bid). Unsold: the unsold band and dimmed photo |
| biggestSpender, mostActive | Club board: roundel (or bare logo) where the photo stands, band in the club's colour with the number and leader row, purse-ribbon cells; time bar = share of the purse spent |
| rivalry | Bid flash: two stacked club bands with the red OUTBID tag on the seam, bids between them as a bid row |
| bargain | Live lot band with "Sold for", average price as a bid row |
| biggestJump | Live lot band with "+N", bid rows: the jump (top, white) over the bid before (muted) |
| longestLot | The stage timer face (`02:22`) on the band; the quickest-sale fallback uses the last-seconds box (white, red digits) |
| squads | The bid rows as a table, the top club's row lit like the leading purse cell |
| outro | Ceremony's white price band with the total spent, idle board above, closing bid rows and the share link |
| summary | Totals as purse cells, the nine headline stats as bid rows (first one lit in its club's colour), squads as the portrait purse grid |

## Rules kept

- Safe area: text and faces in y 250..1640, x 72..1008 (full-bleed bands and photos may run past).
- Export-safe CSS only: no filter, backdrop-filter, mask, blend modes, 3D or canvas. The stage's
  grey unsold photo (a filter) becomes a graphite dim layer.
- Entrances are CSS animations gated on `data-still="0"`, all finished by 1.2s, seekable through
  `document.getAnimations()`; none when `still`.
