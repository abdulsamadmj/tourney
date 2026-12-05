# Malayalam commentary in Shaiju Damodaran's voice

Status: **shelved experiment (2026-12-05)**. Not merged, not deployed. Phase 0 voice tests with
IndicF5 zero-shot (references cut from broadcasts: a talk, a literature-festival recitation, and an
isolated ISL goal call) sounded like him but not right: the flow and his shouting delivery were not
there (the owner's verdict after calm, heated and frenzy tests). To revive: Shaiju records the ~50
frenzy / peak lines himself (real voice) with AI only for calm / rising lines, or an ElevenLabs
Professional Voice Clone on his own account (paid). Everything below (brain, phrasebook, clip
library, pipeline) is built and tested and can be picked up as is.

Original status: plan (2026-12-05). Owner brief: "based on the intensity and all, narrate: not just say what's
on the screen, but comment like a narrator, the best way possible", in Malayalam, in Shaiju
Damodaran's voice. The owner confirms Shaiju Damodaran has approved the use of his voice.

## 0. What changes, in one paragraph

Today the narrator is an English auctioneer: it reads the screen (player in, price, team, sold)
with an intensity layer that shortens lines and adds a few callouts ("Two-horse race!"). The new
narrator is a **commentator**: it knows the story of the whole auction (which team still needs a
keeper, who is burning their purse, which two teams keep fighting, the bargain of the night, the
college reunion), it speaks in Malayalam, in Shaiju's style and voice, and it uses the quiet
moments (the draw, a lull, after the hammer) for colour, while the hot moments stay short and
fast. Everything is decided on the device from live data, and every sentence is pre-rendered in
his voice before the auction, so nothing is ever late, nothing costs money per line, and nothing
he did not approve is ever said in his voice.

## 1. Constraints

- **Consent scope.** Use only within this app, only lines from the reviewed phrasebook (no
  free-form generation in his voice), a visible credit on the stage ("Commentary voice: Shaiju
  Damodaran, AI-generated with permission"), and an off switch per tournament. Keep his written
  approval with the owner (not in the repo). He can review the phrasebook and veto any line.
- **Free.** No per-line API cost: clips are rendered once, offline, with the open IndicF5 model
  (MIT licence, Malayalam supported) on the Mac or a free Colab / Kaggle GPU. Stored in R2
  (free tier), served from the edge cache.
- **Never late, never stale.** Same rules as today: a bid line that cannot start on time is
  skipped, colour lines only play from cached clips, the price is never delayed by commentary.
- **Workers Free CPU.** Nothing new on the Worker hot path except serving clips (cached by the
  edge) and a manifest read.
- **Off by default** until the owner switches it on per tournament; the English narrator stays.

## 2. Architecture

```
live auction snapshots ──▶ useLiveAuction ──▶ IntensityTracker (exists: heat, level, hush, cues)
                                     │
                                     └──▶ StoryEngine (new): session-wide facts and storylines
                                                     │ talking points (priority, freshness, facts)
                                                     ▼
                               CommentaryDirector (new): when to talk, what to say, how long
                                                     │ Line { parts: ClipKey[], kind, level }
                                                     ▼
            Narrator (exists: line kinds, no-backlog rules) ──▶ ClipLibrary provider (new)
                                                                   │ manifest + R2 clips,
                                                                   ▼ prefetch by plan.ts
                                                          hall chain (exists: EQ, room, rate)
```

### 2.1 StoryEngine (pure, tested, client-side)

Builds from every snapshot (teams, members with positions and organisations, wallets, sold rows,
bids) a set of facts, and emits **talking points** with a priority and a time-to-live:

| storyline | trigger | example talking point |
|---|---|---|
| position need | team has no GK (or no DEF / MID / FWD) and a player of that position is in the ring | "Team Kiran still has no goalkeeper, and here is one" |
| purse race | wallet ranks change; a team falls below the cost of filling its squad | "Team Arun has spent most of its purse already" |
| rivalry | the same two teams duel on 2 or more lots | "Kiran and Arun again! The rivalry of the night" |
| streak | a team wins 3 lots in a row, or loses 3 duels in a row | "A third signing in a row for Team Ryyan" |
| bargain / overpay | final price under 0.6x or over 2x the session's average for that position | "A steal at sixty" / "They wanted him badly" |
| reunion | the player's organisation matches players already in the winning team | "Back with his Model Engineering College teammates" |
| first of a kind | first keeper sold, first player over 200, first sale of a team | "The first keeper of the night goes to..." |
| record | price beats the session record (exists as a cue) | "A new record!" |
| progress | halfway through the pool, last five players, last player | "Five players left, and some squads are still thin" |
| silent team | a team has not bid for 5 lots while it still has open slots | "Team Aibel is waiting, and waiting" |
| randomiser | the randomiser runs (data: allocations) | intro line, one line per reveal, outro |

Rules: facts only from data (no invented claims), no ratings or statistics spoken (stage rule),
each storyline is said at most once per lot and has a cooldown across lots, and the director
budget (below) decides whether it is said at all.

### 2.2 CommentaryDirector

Moments and what fills them, by intensity level (from the existing tracker):

| moment | calm | building | heated | frenzy | hush |
|---|---|---|---|---|---|
| nomination | intro + player + origin (college / org) + one storyline | intro + player + storyline | player + short hook | (rare) | n/a |
| bid | price + team + phrase | price + team | price + short shout | price chant | n/a |
| gap after a bid (no bid for 3 s+) | storyline about the bidders | short reaction | none | none | n/a |
| lull before going once | n/a | n/a | "silence..." callout | n/a | slower countdown |
| sold | hammer + team + price + storyline | hammer + team + price | hammer + reaction | hammer + big reaction | n/a |
| between lots (auto draw gap, 8 s) | recap / standings / preview of needs | recap | breath | breath | n/a |
| unsold | sympathy + "anyone?" | short | n/a | n/a | n/a |

Budget: commentary (non-call) lines at most 1 per 8 s, at most 3 per lot, never in frenzy, never
overlapping a countdown call, priority by storyline value and freshness. All the existing
no-backlog rules apply (colour lines only from cached clips; skip rather than late).

### 2.3 Malayalam phrasebook

- Written as templates with slots, in Shaiju's register: energetic, poetic, warm, with his
  signature flourishes. We ask him for 15-20 of his own catchphrases to seed it.
- **Malayalam grammar** (case suffixes on names: ടീം കിരണിന്, ടീം കിരണിന്റെ): slots for names
  are either standalone exclamations ("ടീം കിരൺ!") or the whole sentence is rendered per team /
  per player. With 9 teams and about 70 players that stays small (section 4).
- **Numbers**: a Malayalam price-word table (അമ്പത്, അറുപത്, നൂറ്, നൂറ്റമ്പത്, ഇരുന്നൂറ്,
  ആയിരം...) for every step of the price ladder, reviewed by a native speaker; the auction-call
  forms are short ("നൂറ്റമ്പത്!").
- **Review**: every line goes through a review sheet (Malayalam text, English meaning, moment,
  level). The owner (and Shaiju if he wishes) approve, edit or strike lines. Only approved lines
  are rendered. Roughly 450-600 template lines: 3-5 variants per moment and level.

Sample seed lines (to be reviewed and replaced by native copy):

| moment | level | line |
|---|---|---|
| nomination | calm | അടുത്ത താരം... മോഡൽ എഞ്ചിനീയറിംഗ് കോളേജിൽ നിന്ന്... ഫ്രാൻസിസ് ജ്യോതിസ്! |
| bid | building | നൂറ്റമ്പത്! ടീം കിരൺ! |
| duel | heated | ഇത് നേർക്കുനേർ പോരാട്ടം! |
| lull | hush | നിശബ്ദത... ആരെങ്കിലും ഉണ്ടോ? |
| sold | frenzy | വിറ്റുപോയി! ടീം അരുൺ! എന്തൊരു പോരാട്ടം! |
| need | calm | ടീം റയാന് ഇപ്പോഴും ഒരു ഗോൾകീപ്പർ ഇല്ല! |

## 3. The voice

### 3.1 Rendering with IndicF5 (free, default)

IndicF5 copies a voice from a short reference clip and its exact transcript (zero-shot, no
training) and keeps the **prosody of the reference**. So we use one reference per energy level:

| reference | used for | clip |
|---|---|---|
| `calm` | nomination intros, recaps, storylines | 8-15 s of Shaiju speaking normally |
| `rising` | building / heated bids, reactions | 8-15 s of him building up |
| `peak` | frenzy calls, sold after a war, records | 5-10 s of his famous peak delivery |

Each line renders with the reference matching its level, so the energy comes from his own
delivery, not from a speed knob. The existing playback-rate / presence / room delivery layer
still rides the heat on top.

**Needed from the owner**: 3-5 clean clips (one speaker, no music, no crowd if possible, WAV or
high-bitrate MP3) with their exact Malayalam transcripts. Best: Shaiju records them on a phone in
a quiet room, reading 3 lines we provide, at the three energy levels. Broadcast clips work if they
are clean.

### 3.2 Optional upgrade: ElevenLabs Professional Voice Clone

If IndicF5 does not sound like him: Shaiju creates and verifies a Professional Voice Clone on his
own ElevenLabs account (Creator plan) and shares it with ours; we render the same phrasebook with
Eleven v4 (Malayalam supported). Rendering the full library once is about 25,000 characters,
roughly $2 at API prices. Same pipeline, a different renderer. Decide after the phase 0 test.

## 4. Clip library and pipeline

Inventory per tournament (9 teams, 70 players, ladder to 1,000 in steps of 10):

| set | count |
|---|---|
| price calls | about 100 |
| generic lines (moments x levels x variants) | about 350 |
| per-team lines (bid, sold, needs, rivalry halves) | about 15 x 9 = 135 |
| per-player nomination lines (2 variants) | about 140 |
| total | about 730 clips, 1.5-3 s each, Opus 32 kbps: about 10 MB |

Pipeline (`scripts/narration/`):

1. `inventory.ts`: reads the tournament (API) and the approved phrasebook, expands templates into
   a list of `{ key: sha1(voice|ref|text), text, ref }`, diffs against the manifest in R2.
2. `render_indicf5.py`: renders the missing lines (Mac MPS or Colab GPU), loudness-normalises to
   -16 LUFS, trims silence (same rule as `trimSilence`), encodes Opus.
3. `upload.ts`: uploads clips and a new `manifest.json` through an admin endpoint
   (`PUT /api/admin/narration/:tournamentId/...`, owner only, R2 prefix
   `narration/<tournamentId>/ml/`), served from `/media/narration/...` with the edge cache.
4. Admin → Settings → "Malayalam commentary": status (730 / 742 clips ready, "3 players added
   since the last render"), on / off switch, the credit line, and the render command to run.
   Re-rendering only renders new players / teams (about a minute).

Client: a new `ClipLibrary` provider in `engine.ts` beside Kokoro and the browser voice: loads the
manifest, prefetches clips through the existing `plan.ts` ordering (next prices, sold at the
current price, the next lot's likely lines), decodes them into the same AudioBuffer LRU and plays
through the hall chain. A missing clip means skip (never an English fallback in the middle of
Malayalam commentary).

## 5. Phases

| phase | work | needs from owner |
|---|---|---|
| 0. voice test | render 20 lines with IndicF5 from the reference clips; listen; decide IndicF5 or ElevenLabs PVC | reference clips + transcripts |
| 1. story engine | `StoryEngine` + facts + tests; talking points visible in `?narrlog=1` (text only) | none |
| 2. director | `CommentaryDirector`: moments, budget, level rules; replay tests on the existing lot fixtures, text timelines to read | none |
| 3. phrasebook | Malayalam templates, price words, review sheet; owner / native review | review |
| 4. pipeline | inventory, renderer, upload endpoint, manifest, admin status | none |
| 5. playback | `ClipLibrary` provider, prefetch plan, language switch (English / Malayalam), stage credit | none |
| 6. rehearsal | full mock auction with the real roster in Malayalam; tune budget and pacing by ear | listening notes |

Phases 1, 2 and 4 need nothing from the owner and start now. Phase 3 can start in parallel (draft
copy), but must be reviewed before rendering. Phase 0 needs the clips.

## 6. Risks

| risk | mitigation |
|---|---|
| IndicF5 does not sound like him, or garbles names | phase 0 test before the rest depends on it; names respelled phonetically in the phrasebook; ElevenLabs PVC as the upgrade |
| Unreviewed or wrong Malayalam in his voice | only approved phrasebook lines are ever rendered; no live generation |
| A player added minutes before the auction has no clips | inventory diff + a one-minute re-render; until then that player's lines fall back to generic ones without the name |
| Stage gets chatty | budget of 1 colour line per 8 s and 3 per lot, none in frenzy; tuned in phase 6 |
| The auction runs before this is ready | everything sits behind an off-by-default switch; the English narrator is unchanged |
