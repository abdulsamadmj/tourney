# Narration intensity: an auctioneer who reads the room

Status: implemented (phases 1-6). Branch `feat/narration-intensity`.
Owner brief: "work on intelligent intensifying of narration based on the bidding competition behaviour."

## 1. Goal and constraints

Today the narrator picks a bid moment per bid (`bidMoment`: burst > firstBid > jump > war > bid)
and speaks every bid call at one pace. It has no memory of the lot beyond a bid count and a 2s
burst window, so a two-team fight at five times the opening price sounds like the third bid of a
quiet lot. This plan adds an **intensity engine**: pure signal logic that reads the competition,
one smoothed `heat` value with levels, and a delivery layer that escalates and relaxes through
rhythm and word choice.

Constraints carried over, none relaxed:

- Fully client-side (static Cloudflare deploy), deterministic, no network calls, no LLM.
- No backlog and no stale lines. A line that can't start on time is skipped, never queued.
- Projector laptop: no extra Kokoro load in the hot path; the clip cache stays at 480 buffers.
- Voice character: bold but tasteful. No shouting, no stretched words, no stacked exclamation
  marks. Excitement comes from shorter lines, tighter gaps and sharper verbs.
- Off switch: `?intensity=0` and an `intensity` pref give today's behaviour exactly.

Facts from the code that shape the design:

1. `ev.at` is stamped once per coalesced load (`useLiveAuction.loadOnce`), so bids in one batch
   share a timestamp. Gaps must use `bid.created_at`, with `ev.at` as fallback.
2. A team cannot outbid itself (`already_leading` in `worker/auction/rules.ts`, same in the demo
   `dataService`), so **every
   bid is a lead change**. "Lead changes" is not a separate signal; alternation and re-entry are.
   The `bid` variants for `previousTeam === team` ("again!", "Still…") are unreachable.
3. Clips are keyed `voice|speed|text` (`neural/client.ts keyOf`). Any new Kokoro speed doubles
   the price ladder. Tempo must come from somewhere else (section 4.2).
4. `live.bids` holds about 30 rows across the auction, so per-lot history must be tracked from
   events and seeded from `currentBids` on a mid-lot mount.
5. The timer restarts on every bid (`timer_started_at`), 30s by default; countdown calls sit at
   6s and 3s (`GOING_ONCE_AT`, `GOING_TWICE_AT`).
6. `maxAffordableBid(left, members, rules)` already exists in
   `src/features/auction/console/format.ts`; the purse signals reuse it.

## 2. Signals

New pure module `src/features/auction/live/intensity.ts` (no React, no `Date.now()`; time is
passed in). `IntensityTracker.ingest(events, ctx)` is idempotent by `seq`.

| signal | definition | used for |
|---|---|---|
| `rate10` | exponentially decayed bid count, `c = c * exp(-dt/6s) + 1` per bid, read as `c * 10/6` and decayed again at read time | pace |
| `gapMs`, `sinceLastBidMs` | gap between the last two bids; time since the last bid | pace, lull |
| `activeBidders` | distinct teams with a bid in the last 20s | contest |
| `lotBidders` | distinct teams on the lot, in order of entry | new-entrant callout |
| `duel` | last `n >= 4` bids alternate between exactly two teams, no third team within 15s; carries `{ a, b, length }` | contest, callout |
| `jumpIncrements` | `delta / increment` of the last bid (existing `JUMP_INCREMENTS = 3` stays; `>= 5` is a "statement") | kick, callout |
| `priceMultiple` | `amount / startingBid` | stakes |
| `ratingTier` | player's rating rank within this tournament's pool: `top` (top 10%), `high` (top third), `rest`. Rank, not an absolute number, because the demo pool sits at 84-89 | stakes, wording weight |
| `commit` | for the bidding team: `amount / walletLeft` and `amount / maxAffordableBid` | "all in", "purse nearly gone" |
| `slotsLeft` | `max_squad_size - members` for the bidding team | sold suffix |
| `reentry` | team bids again after at least 3 bids by others and 10s away | callout |
| `lateBid` | bid placed with `<= 5s` left on the previous clock (`<= 3s` is "late, late"), from the previous `timerEndsAt` against `bid.created_at`, both server time | kick, callout |
| `record` | `amount > max(final_price of sold)`, only once 3 lots have sold | kick, callout |
| `firstSale` | sold event while `sold.length === 0` | sold suffix |
| `lull` | heat was `>= heated` in the last 30s, no bid for 8s, 11s or less left on the clock (at least 9s): the beat before "going once" (tuned in phase 6; was "8s after the last bid") | hush mode, callout |
| `unsoldRisk` | no bid on the lot and 40% or less of the clock left | callout |

`LotContext` (built by the hook from `LiveAuctionState`, so the tracker never touches React):
`{ startingBid, increment, timerSeconds, timerEndsAt, ratingTier, sessionRecord, soldCount,
teams: Record<id, { name, walletLeft, maxBid, slotsLeft }> }`.

## 3. The heat model

A continuous `heat` in 0..1 with named levels on top. Continuous for smooth audio parameters
and the theme hook; levels for script choice and tests.

```
pace    = clamp((rate10 - 1) / 6)                    // a bid every 8s is 0, every 1.4s is 1
contest = [0, 0, 0.5, 0.8, 1][min(activeBidders, 4)]; duel raises it to at least 0.7
stakes  = clamp(log2(priceMultiple) / 2.5)           // 2x is 0.4, 5.6x is 1
          + tier bonus (top 0.15, high 0.07) + (commit.wallet >= 0.6 ? 0.15 : 0)
target  = 0.45 * pace + 0.25 * contest + 0.30 * stakes
base   += (target - base) * (1 - exp(-dt / tau))     // tau: 1.5s rising, 8s falling
kick    = kick * exp(-dt / 5s)                       // impulses, added once per event
heat    = clamp(base + kick)
```

Kicks: jump of 3+ increments +0.12, statement (5+) +0.20, late bid +0.15, new entrant after the
4th bid +0.10, record +0.15. Kicks are capped at 0.35 in total.

Levels with hysteresis (enter / exit): `building` 0.30 / 0.22, `heated` 0.55 / 0.45,
`frenzy` 0.80 / 0.68. Rules that stop flapping:

- Upgrades apply at once; a downgrade needs 2.5s at the lower value, one level at a time.
- `frenzy` also needs pace: at least 3 bids in the last 4s. A slow, expensive duel is `heated`,
  not `frenzy`.
- `hush` is a flag, not a level: set by `lull`, cleared by the next bid. It is how the voice
  relaxes after a fight (section 4), so the drop is audible instead of a silent decay.
- Per-lot reset on `nominated`: `base` restarts at `min(0.2, 0.15 * previous lot peak)` (a little
  room temperature carries over), kicks and windows clear. `peak` and `peakLevel` are kept
  until the next nomination so the sold line can match the lot that just ended.
- Pause freezes the clock (no decay while `status === 'paused'`); resume continues.
- Mid-lot mount: seed from `currentBids` (oldest first) at their `created_at`, then advance to now.

```ts
export type IntensityLevel = 'calm' | 'building' | 'heated' | 'frenzy';
export interface IntensityState {
  heat: number; level: IntensityLevel; hush: boolean;
  peak: number; peakLevel: IntensityLevel;
  signals: IntensitySignals;            // the table above
}
export interface Cue { id: CalloutId; form: 'tail' | 'gap' | 'suffix'; priority: 1 | 2 | 3;
  teams: string[]; at: number; expiresAt: number }
export class IntensityTracker {
  constructor(config?: Partial<IntensityConfig>);
  seed(ctx: LotContext, bids: Bid[], now: number): void;
  ingest(events: AuctionEvent[], ctx: LotContext): Cue[];   // idempotent by seq
  advance(now: number, ctx: LotContext): { state: IntensityState; cues: Cue[] }; // time-driven: lull, unsold risk, decay
  readonly state: IntensityState;
}
```

All thresholds live in one exported `INTENSITY_DEFAULTS` object, so tuning is one file.

## 4. Delivery

### 4.1 Words and cadence

| | calm | building | heated | frenzy | hush (flag) |
|---|---|---|---|---|---|
| bid call | price + informative phrase | price + short phrase | price + punchy tail | price only; every third call adds the bare team name | not applicable |
| words after the price | up to 5 | up to 4 | up to 3 | 0 to 2 | not applicable |
| punctuation | full stops, one "!" on the price | "!" on price and tail | "!" on both | "!" on the price | ellipses |
| bid gap (`bidGapMs`) | 900 | 850 | 750 | 600 | 900 |
| callouts | tail, gap, suffix | tail, gap | tail; gap only after 2.5s quiet | priority 1 tails only | lull only |
| countdown | "Going once…" | "Going once…" | price and team in the call | rarely reached | slower, with a beat before |

Seed copy (Sonnet writes the full set, 3 variants per cell, each tail a price-free clip part):

- calm: "Seventy!|Blue Thunder take the lead." / "Eighty!|Shadow Wolves come in."
- building: "Ninety!|Shadow Wolves!" / "A hundred!|Back to Red Titans!"
- heated: "One-forty!|Red Titans won't blink!" / "One-fifty!|Blue Thunder hit back!"
- frenzy: "One-sixty!" "One-seventy!" "One-eighty!|Golden Hawks!"
- hush countdown: "One-eighty with Golden Hawks…|going once…"
- sold after a heated or frenzy lot: "Sold!|Golden Hawks!|One-eighty!|What a battle!"
- sold after a calm lot: "Sold!|To Red Titans!|Sixty!"

Copy rules: one "!" per part at most, no capitals for emphasis, no repeated letters, no
ratings or statistics spoken (rating only weights `stakes`), no gendered pronouns, every tail
price-free so it is reusable. Existing moments stay; `level` is added to `BidCtx`,
`TeamAmountCtx` and `SoldCtx` and the default script picks its pool by level. Track overrides
that ignore `level` keep working unchanged.

The frenzy chant works because "One-sixty!" is about 0.55s: at a 600ms gap the narrator calls
every price it can and still always speaks the latest.

### 4.2 Tempo without new clips

Kokoro `speed` stays as it is (`MOMENT_SPEED`), so every existing clip is reused. Tempo and
lift come from the playback side, all in `neural/client.ts`:

| | calm | building | heated | frenzy | hush |
|---|---|---|---|---|---|
| `AudioBufferSourceNode.playbackRate` | 1.00 | 1.02 | 1.04 | 1.06 | 0.97 |
| gap between joined parts (`PART_GAP`, now 60ms) | 60 | 50 | 35 | 25 | 140 |
| presence EQ gain (3.2kHz, now 3.5dB) | 3.5 | 4.0 | 4.75 | 5.5 | 3.0 |
| room send (`wet`, now 0.16) | 0.16 | 0.14 | 0.11 | 0.09 | 0.20 |
| SFX duck (`DUCK`, now 0.45) | 0.45 | 0.45 | 0.40 | 0.35 | 0.50 |

A playback rate of 1.06 raises pitch by about one semitone, which reads as a lifted voice, not a
sped-up one; the cap is 1.06. Less room and more presence is the "lean in": the voice comes
closer as the fight tightens, and opens out again in hush. Values are interpolated from `heat`
(not stepped per level) and ramped with `setTargetAtTime` (time constant 0.25s); a clip already
playing keeps the rate it started with. The compressor already in the chain keeps loudness
level, so there is no gain ride. Browser fallback voice: `rate * (1 + 0.08 * heat)`,
`pitch + 0.06 * heat`, nothing else.

A second Kokoro speed tier is deliberately not in this plan. It can be reconsidered for WebGPU
devices only if the owner finds playback-rate tempo too subtle.

### 4.3 Going once, going twice

The times stay at 6s and 3s (the SFX ticks and the visual timers depend on them). Pacing changes
through the line: after a lot that reached `heated`, the once call carries price and team and is
spoken in hush delivery, with the lull callout (section 5) as the beat before it at about 10s
left. `goingTwice` after a hot lot prefers "Fair warning…|going twice…". Calm lots keep the short
forms.

## 5. Storyline callouts

Three forms, chosen so that most callouts cannot be stale by construction:

- **tail**: replaces the team part of the bid line that triggered it. It is that bid's line, so
  the existing bid rules apply (latest wins, cut by the next bid).
- **suffix**: one extra part on the sold line.
- **gap**: a standalone line, new `LineKind` `'color'` in `narrator.ts`, lowest priority.

| id | trigger | form | pri | cooldown | example |
|---|---|---|---|---|---|
| `record` | `record` on a bid | tail, then sold suffix | 1 | once per lot | "A new record for the night!" |
| `lateBid` | `lateBid` | tail | 1 | 20s, 2 per lot | "Late bid from Golden Hawks!" / "Late, late bid!\|Golden Hawks!" |
| `allIn` | `commit.wallet >= 0.6` or `commit.max >= 0.9` | tail | 1 | once per team per lot | "Apex Predators going all in!" |
| `statement` | jump of 5+ increments | tail | 2 | 15s | "A statement from Shadow Wolves!" |
| `newEntrant` | third or later distinct team, from the 4th bid on | tail | 2 | once per ordinal | "Third team in!\|Golden Hawks!" |
| `duel` | `duel.length` hits 4, then 8 | tail on that bid | 2 | once per pair per lot, per beat | "Two-horse race!\|Red Titans!\|Blue Thunder!" then "Neither side blinks!" |
| `lull` | `lull` | gap | 2 | once per lot | "Silence in the room…" |
| `unsoldRisk` | `unsoldRisk`, more than 8s left | gap | 2 | once per lot | "Still no bid at fifty.\|Anyone?" |
| `reentry` | `reentry` | tail | 3 | 30s | "Red Titans are back in!" |
| `milestone` | price crosses 2x, then 3x the opening bid | gap | 3 | once each per lot | "Double the opening price!" |
| `firstSale` | `firstSale` | suffix | 3 | once per session | "First signing of the night!" |
| `purseLow` | after the sale the winner's `maxBid` is under 2 increments, or one slot is left | suffix | 3 | once per team | "One slot left for Red Titans." |

Budget, enforced by a pure `CalloutDirector` (same file as the tracker): at most 3 callouts per
lot, at least 8s between any two, one per line, highest priority wins a tie, a callout that was
cut is spent (never repeated). In frenzy only priority 1 tails pass. `allIn` speaks about the purse
in words only (no amounts); no rating or statistic is ever spoken.

No-backlog rules for the `'color'` kind:

- One slot, newest and highest priority wins; it never waits behind anything.
- It starts only if nothing is speaking, no bid or major line is pending, the last line ended
  at least 400ms ago, and `now <= expiresAt` (TTL 2.5s; 1.5s for `lull` and `unsoldRisk`).
- It needs its clip cached. A miss means skip, with zero wait; it never falls back to the
  browser voice while the neural voice is the provider.
- It must fit: clip duration plus 400ms has to end before the next countdown call is due.
- Any bid, major or countdown line cuts it. `majorOwnsFloor()` blocks it.
- A tail or suffix whose clip isn't cached falls back to the normal team phrase or the existing
  `alt` short form. The price is never delayed by a callout.

## 6. Prefetch

No new speeds, so the cost is new text only. Callouts are built from a generic part plus bare
team names ("Red Titans!" already exists as a bid variant), so duel pairs cost nothing extra.

| clip set | count (T teams) | when rendered |
|---|---|---|
| price ladder (existing) | up to 81 | as today |
| sold, countdown and generic parts (existing) | about 12 | as today |
| team phrases, existing bid and war tails | 6 to 9 x T | as today (idle warm-up) |
| level tails per team (calm, building, heated pools) | about 8 x T | idle warm-up, after the near ladder |
| generic callout parts ("Two-horse race!", "A new record for the night!", "Silence in the room…", hush countdown forms) | about 30 | once per session, at idle |
| team callout tails (all in, late bid, back in, statement) | 4 x T | armed, see below |

For 8 teams that is about 260 clips, for 12 about 330, inside the 480 LRU without raising it.

Order changes in `planLines` (new `PlanInput.intensity` and `PlanInput.armed`):

1. Next prices, hammer and countdown at the current price: unchanged, always first.
2. **Armed callouts**: the tracker exposes near-trigger hints, and the plan renders those clips
   before the far ladder. Arming conditions: duel at 3 alternations; price within 2 increments
   of the session record; a team at 45% wallet commit; third team not yet in while bid count is
   3 or more; lot at `heated` (arms the lull line and the hot sold forms).
3. From `building` up, the level tails of the teams in `activeBidders` move ahead of the rest of
   the ladder, and price depth goes from 4 to 6 (jumps are likelier in a fight).
4. Everything else as today.

Weak device (`engine.weak`): depth stays 2, bids stay price-only, gap callouts are off, suffixes
and tails play only when cached. Playback rate, part gap, EQ and duck still follow `heat`, so a
slow laptop still gets the rhythm. Rule kept throughout: skip a line rather than speak it late.

## 7. Integration points

| file | change |
|---|---|
| `src/features/auction/live/intensity.ts` (new) | `IntensityTracker`, `CalloutDirector`, `INTENSITY_DEFAULTS`, `ratingTierOf`, `lotContextOf(live)` |
| `src/features/auction/live/useAuctionIntensity.ts` (new) | owns one tracker per page, a 500ms tick while a lot is live, an external store (`subscribe` / `getSnapshot`), exported from `live/index.ts` |
| `src/features/auction/console/format.ts` | move `maxAffordableBid` and `bidRules` to `live/` (re-export here) so the tracker can import them |
| `src/lib/announcer/narrator.ts` | add `'color'` to `LineKind` with the rules in section 5; add `setBidGap(ms)`; `sayTimer` cuts a color line |
| `src/lib/announcer/script.ts` | `level` and `hush` on contexts; level pools in `defaultAnnouncerScript`; new moments for callouts in `MomentCtx`; `calloutLine()`; `bidLine` takes an optional tail cue; `soldLine` takes a suffix and `peakLevel`; remove the unreachable "again" variants |
| `src/lib/announcer/plan.ts` | `PlanInput.intensity`, `PlanInput.armed`; ordering from section 6 |
| `src/lib/announcer/engine.ts` | `setIntensity(heat, hush)`: stores the delivery values, calls `narrator.setBidGap`, sets the duck depth used in `onStart`; `speakNow` passes rate and part gap to the client; `NEURAL_WAIT_MS.color = 0`; log entries gain `level`, `heat`, `callout` |
| `src/lib/announcer/neural/client.ts` | `play(buf, onEnd, volume, rate)`, `join(bufs, gapSec)`, `setHall({ presenceDb, wet })` on the existing hall chain |
| `src/lib/announcer/useAnnouncer.ts` | `UseAnnouncerOptions.intensity`; `narrateBatch` calls `tracker.ingest(fresh, ctx)` first (idempotent, so hook order doesn't matter), passes level and cues into `bidLine` / `soldLine` / `countdownLine`, and says gap cues as `'color'`; `planNow` passes intensity and armed hints; the local `bidTimes` burst window is replaced by the tracker |
| `src/lib/announcer/prefs.ts`, `NarratorToggle.tsx` | `intensity: boolean` pref (default on), one switch "Read the room"; `?intensity=0|1` |
| `LiveAuctionScreen.tsx`, `CaptainAuctionBiddingPage.tsx` | `const intensity = useAuctionIntensity(live)`, passed to `useAnnouncer` |
| `src/lib/sfx/engine.ts` | no change; `setDuck` already takes any factor |

## 8. Shared `intensity` for themes (optional hook, no theme changes now)

`useAuctionIntensity(live)` is in the live layer, not the announcer, so it works with the
narrator off. `AuctionOverlayHost` writes two things on its root element, straight to the DOM
from the store subscription (no React re-render):

- `--auction-heat`: 0..1, written when it moves by 0.02 or more;
- `data-heat="calm|building|heated|frenzy"` and `data-hush` when set.

Experiences may read them later (a glow, a faster idle loop); none has to. Under
`prefers-reduced-motion` the variable is still written and themes decide. This is the only
contract; the tracker's internals stay private.

## 9. Test plan

Unit tests, `src/__tests__/intensity.test.ts` (pure, fake time):

- each signal from a scripted event list: decayed rate, batch with equal `at` but distinct
  `created_at`, duel detection and its break by a third team, late bid, record needing 3 sales,
  re-entry, rating tier by rank;
- heat: rises within 2 bids of a fast exchange, decays to `calm` in about 20s of silence, no
  downgrade inside the 2.5s dwell, no frenzy without pace, at most 6 level changes in any
  scripted lot (no flapping), per-lot reset, pause freeze, mid-lot seed;
- director: budget of 3, 8s spacing, priority order, cooldowns, frenzy filter, spent on cut.

Additions to `src/__tests__/announcer.test.ts`: the `'color'` slot (never starts while a bid is
pending, expires at TTL, cut by bid / major / timer, skipped when it can't fit before a countdown
call), `setBidGap`, level pools never repeat a variant, plan output contains the armed clips and
predicted bid lines still match spoken ones at every level.

Headless replay, `src/__tests__/narrationReplay.test.ts` with fixtures in
`src/__tests__/fixtures/lots/*.json` (quiet lot, slow duel, frenzy, late bids, record, lull then
sold, unsold): runs tracker, script and `Narrator` with a fake clock and a fake `SpeechPort`
whose line duration is estimated from the text. It writes a timeline
(`t=12.4 [heated 0.61] One-sixty! Blue Thunder hit back!`) as a snapshot the owner can read,
and asserts: every spoken bid line starts within 900ms of its event, nothing speaks a price
that is no longer current, callout budget holds, no color line overlaps a countdown call.

In the browser: `?narrlog=1` shows `level`, `heat` and `callout` per line; the DemoDock gets
scripted scenarios (duel, frenzy, lull, record) built on `auctionSimulator`.

Listening checklist for the owner (demo mode, projector laptop, each scenario once):

1. Quiet lot: sounds like today, full informative lines, no callout except possibly unsold risk.
2. Duel: lines shorten, "Two-horse race" lands once, the voice feels closer, not louder.
3. Frenzy: a clean price chant, no clipped words, no line about a price already beaten.
4. Fight then silence: "Silence in the room…" then a slower "going once"; the drop is audible.
5. Late bid: the callout arrives with the bid, not after it.
6. Record and first sale: said once, on the right lot.
7. Ten lots in a row: no callout phrase heard more than twice; nothing feels like a gimmick.
8. `?intensity=0`: identical to the current build.
9. `?narrator-device=wasm`: still no stale bids; callouts simply thin out.

## 10. Build plan and model split

| phase | owner | work |
|---|---|---|
| 1 | Opus | `intensity.ts`: tracker, heat model, director, `lotContextOf`; core unit tests that pin the maths |
| 2 | Opus | `narrator.ts` `'color'` kind and `setBidGap`; `engine.ts` `setIntensity`; `client.ts` rate, part gap, hall control; `useAuctionIntensity`; `useAnnouncer` wiring; `plan.ts` ordering and arming |
| 3 | Sonnet | script copy: level pools for every bid moment, countdown and sold forms, all callout variants, to the copy rules in 4.1; script unit tests |
| 4 | Sonnet | fixtures, replay test and snapshot, remaining unit tests from section 9, DemoDock scenarios |
| 5 | Sonnet | README "Narrator" section, pref switch and popover copy, listening checklist page in `docs/` |
| 6 | Opus | tuning pass on thresholds from the replay timelines and the owner's listening notes; weak-device check |
| 7 | either, optional | `--auction-heat` / `data-heat` written by `AuctionOverlayHost` |

Phases 1 and 2 define the interfaces (`IntensityState`, `Cue`, script contexts); phase 3 can
start as soon as the context types from phase 2 are merged.

## 11. Open questions for the owner

1. Rating is used only as a silent weight. Should the voice ever hint at it ("one of the picks
   of the night")? The plan says no, to match the no-ratings stage.
2. `allIn` at 60% of the remaining wallet: right threshold for these budgets?
3. Is a one-semitone lift at peak acceptable, or should pitch stay fixed (tempo then comes from
   part gaps and words only)?

## 12. Tuning (phase 6)

Changes to the model above, from the replay timelines (all values in `INTENSITY_DEFAULTS`):

- **Momentum.** The smoothed base lagged a fast start (the first 3-5 bids of a duel spoke calm
  lines that were cut). A run of quick bids now sets a heat floor by its length: gaps of 1.5s or
  less count in full, scaled to nothing at 2.5s; floors 0.15 / 0.33 / 0.45 / 0.58 / 0.62 for the
  2nd to 6th bid of the run, decaying like a kick when the run stops. `heat = max(base, momentum) + kick`.
  A 1.1s exchange is `building` on its 3rd bid and `heated` on its 5th; slow lots never start a run.
- **Contest follows pace.** `contest × (0.5 + 0.5 × pace)`, so three teams trading every 7s stay
  calm; a duel keeps its 0.7 floor at any pace (a slow, expensive duel is still `heated`).
- **Decay.** Active window 20s → 15s, falling time constant 8s → 6s, stakes at 0.35 with nobody
  active: a moderate fight is calm about 20s after its last bid, a frenzy about 25s.
- **Lull.** Said at 11s or less left (at least 9s), not 8s after the last bid: the beat before
  "going once". Hot window 20s → 30s.
- **Only heard callouts hold the budget.** The narrator reports what became of each line
  (`onSettle`: spoken, cut, dropped). Dropped (replaced, expired, not rendered, made stale) gives
  the whole spend back; cut gives back the budget and the spacing but keeps the once-key and the
  cooldown (half heard, not repeated). A gap line still waiting or speaking when the next bid lands
  is released at once, before that bid's callouts are chosen, and is checked again right before it
  starts (`valid`), so a milestone can't hold the record tail behind the 8s spacing.
- **Sold suffixes** (priority 3: first sale, purse low) are allowed at `building` too; still only
  priority 1 at `heated` and `frenzy`.
- **Copy.** Heated and quick with a two-word price ("A hundred", "Two hundred"): the price alone,
  since a tail would run past a 1.1s exchange.
