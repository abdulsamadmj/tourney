# Narration intensity: listening checklist

A ten-minute pass for the owner. The engine and copy are tested headlessly, but whether it
sounds right is a listening call. Run it in demo mode on the projector laptop with the real
speakers. Design: `NARRATION_INTENSITY.md`; how it works: the "Read the room" section of
`src/features/auction/experiences/README.md`.

## Setup

1. Open `/auction?narrlog=1&dock=1` in demo mode. Click the page once (audio starts after a
   gesture) and wait for the narrator's loading ring to finish (Neural · Kokoro in the popover).
2. In the narrator popover (hover the mic button) check **Read the room: On** and **Pitch lift: On**.
3. The DemoDock's **Duel**, **Frenzy**, **Lull** and **Record** buttons play a scripted lot in
   real time (autopilot goes off; **Stop** ends one early). Each starts a fresh lot, so wait for
   the nomination line before the first bid; Record sells three quick lots first.
4. Notes go next to each item below. `window.__tinkerNarration` (console) lists every line with
   `level`, `heat`, `hush`, `callout`, `calloutDropped`, `rate` and whether it was cut.

## What to listen for

| # | Do this | Pass when | Note |
|---|---|---|---|
| 1 | Quiet lot: **Bid** a few times with 8s between, let the clock run, **Sell** | Sounds like today: full lines ("Seventy! Blue Thunder take the lead."), plain "Going once", no callout (an unsold-risk line is fine) | |
| 2 | **Duel** | Lines shorten as it heats ("One-forty! Hit back!"), "Two-horse race" lands once, the voice feels closer, not louder, then a battle sold line | |
| 3 | **Frenzy** | A clean price chant: "One-sixty!", "One-seventy!", no clipped word, no line about a price already beaten, the tempo feels quicker but not chipmunk | |
| 4 | **Lull** | After the fight, "Silence in the room…" (or one of its variants) at about 11s left on the clock (the beat before the countdown), then a slower "One-eighty with Golden Hawks… going once…"; the drop in energy is audible | |
| 5 | Late bid: place a bid in the last 5s of a lot (the clock is on screen) | "Late bid" arrives with the bid, not after it | |
| 6 | **Record** (after its warm-up sales) | "New record" said once on the bid, once on the sold line; the first sale of a fresh demo ends with a first-signing line ("First signing of the night!") once | |
| 7 | Autopilot for ten lots | No callout phrase heard more than twice, nothing sounds like a gimmick, no shouting | |
| 8 | Narrator popover: **Read the room: Off** (or `?intensity=0`) and repeat #2 | Identical to the old narrator: one pace, today's lines | |
| 9 | `?narrator-device=wasm` (slow device) and repeat #2 and #3 | Still no stale bid; callouts simply thin out; the price chant holds | |

## Things to decide

- **Pitch lift** (one semitone at the peak of a fight): keep it, or switch it off for good? Try
  #3 with it On and Off. Off keeps the pitch fixed; tempo then comes from the gaps and the words.
- **Thresholds**: does "heated" start too early or too late? Does a fight go quiet too soon
  for the lull to be believable? Write the lot and roughly when it felt wrong (the log has the
  `heat` and `level` at each line).
- **Copy**: any phrase that grates, repeats too soon or sounds like a gimmick. The copy lives in
  `src/lib/announcer/script.ts` (`BID_LEVEL_POOLS`, `COUNTDOWN_POOLS`, `SOLD_POOLS`,
  `DEFAULT_CALLOUTS`); a replacement must keep the rules in the README ("Writing copy").
- **All in** at 60% of the remaining purse: right threshold for these budgets? (The demo's 1000
  token purses rarely reach it; the `all-in` fixture shows the line.)

## If something sounds wrong

- A line cut mid-word: note the level and the gap between bids. Heated and frenzy lines are meant
  to fit the exchange; a cut there is a bug in the copy or the tuning.
- A callout spoken late or twice: check `calloutDropped` in the log and the callout id.
- A line about an old price: should never happen; save the log (`copy(JSON.stringify(window.__tinkerNarration))`).
- Read the replay timelines for the nine fixtures in
  `src/__tests__/__snapshots__/narrationReplay.timeline.txt` to see what the engine intends.
