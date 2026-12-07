# Tournament dashboard, formats and live draws

Owner brief (2026-12-06): turn the auction dashboard into a **tournament dashboard** (auction,
randomiser, squad reveal and now the draws and matches); set up formats properly (knockout, groups
then knockout, league) with which positions advance; for our tournament **2 groups of 4, top 2 to the
semi-finals, then the losers' final and the final**; a **group draw** and a **knockout draw** run live,
one pick at a time, each position allotted at random, with the same kind of animation as the
randomiser and squad reveal; after the group draw, generate the fixtures; after the group matches,
a knockout draw just like the group draw.

Types and constants: `src/lib/tournament/format/contract.ts`. Research basis: World Cup draw
procedures (FIFA 2018/2022/2026), UEFA hybrid draws, circle-method round robins, FA small-sided
rules (deep-research run wf_b2d80f70-e86, Dec 2026).

## 1. Format configuration

Stored in `tournament_settings.extra_settings.format` (`StoredFormat`, merged over the default) and
edited on the admin Settings page. `OWNER_FORMAT` is the default for new and existing tournaments:

| field | owner default | meaning |
|---|---|---|
| type | `groups_knockout` | also `knockout` (straight bracket, byes for non-powers of two) and `league` (round robin, table decides) |
| groups / advancePerGroup | 2 / 2 | top N of each group go to the knockout rounds |
| legs | 1 | each pair meets once (2 = home and away) |
| thirdPlace | true | the semi-final losers play the losers' final |
| bracket | `drawn` | live knockout draw; `fixed` = crossover A1 v B2, B1 v A2 |
| avoidSameGroup | true | a group winner never meets a team from its own group in the first knockout round |
| seeding | `random` | `auction_spend` (pots by squad spend, World Cup style) or `manual` pots |
| tiebreakers | points, GD, GF, h2h points, h2h GD, h2h GF, fair play, lots | ordered list, editable (FIFA order: overall first, then head-to-head among the tied teams) |
| knockoutDecider | `penalties` | level knockout match goes straight to penalties (5 each, then sudden death); option: short extra time then penalties |
| points | 3 / 1 / 0 | win / draw / loss (kept in sync with `points_win/draw/loss`) |
| schedule | 1 pitch, 20 min matches, 10 min breaks, rest ≥ 1 slot | kick-offs generated from the start time; several pitches play in parallel; or **match days** (section 1.1) |

### 1.1 Match days (schedule.days)

Owner: "make the fixtures generate based on the matchdays allotted: ours is Dec 13th
6 PM to 10 PM and that's it" (16 matches of 2 x 5 min on one pitch, one evening). Additive:
`schedule.days` (`[{ date, start, end }]`, venue local time at `utcOffsetMinutes`, in order),
`breakMode` (`fit` default | `fixed`) and `knockoutGapMinutes` (default 15). Without days the classic
schedule stays (one run from the first kick-off).

`src/lib/tournament/format/schedule.ts` (`planTournament`, pure) plans the **whole tournament** at
once: the group slots (the engine's rest-aware order: groups alternate, nobody back to back), then
the knockout gap (live knockout draw + fixtures reveal), then the knockout slots (an empty rest slot
before the losers' final, which plays before the final). Slots fill the windows in order: day 1
first, a match never runs past a window's end, every pitch of a slot kicks off together. `fit` takes
the largest whole-minute break (0-60) that still fits, so the final ends at or just before the last
window's end; `fixed` uses breakMinutes. It depends only on the format, the group sizes and the
bracket size, so the group fixtures (`draw_end` group) and the knockout fixtures (`draw_end`
knockout) come from the same plan. When it does not fit, a problem ("16 matches × 10 min need
170 min + 15 min knockout gap; the window is 120 min — add a pitch, a day, or shorten matches") is
shown under the settings preview and returned as `warning` by `draw_end` (the fixtures are still
made; the ones that do not fit run on after the last window).

Owner plan (13 Dec 18:00-22:00 IST, 10 min, 1 pitch, fit: 3 min breaks): groups 18:00, 18:13, ...
20:23 (ends 20:33); knockout gap; SF1 20:48, SF2 21:01, losers' final 21:27, final 21:40 (ends 21:50).

Settings (Format & schedule): the match days editor (date, from, to; add / remove; the first one
prefilled from the tournament's date and times), match length ("2 × 5 min halves": the referee
clock's halves are half the match), breaks "Fit to the time" or fixed, the knockout draw gap,
pitches, and a live preview ("16 matches · 10 min · 3 min breaks · Sun 13 Dec 18:00–21:50") with
the problem when it does not fit. Once fixtures exist, **Re-time unplayed fixtures** (AuctionRoom op
`fixtures_retime`, same queue as the draw ops) puts every match not live or completed on the saved
schedule (match days or classic).

## 2. The owner's format, exactly

- **Group stage**: groups A and B of 4, single round robin, 6 matches per group (12) over 3 rounds
  (shown "Round 1/2/3", never "matchday": the whole tournament is one evening).
  Circle method per group by draw position: R1 1v4, 2v3; R2 4v2... (engine order below);
  groups interleaved (A, B, A, B...) so nobody plays back to back when it can be avoided.
- **Standings**: 3-1-0; ties broken by the tiebreaker list; a tie on everything is drawn by lots
  (fair random, recorded so it never changes on reload).
- **Qualifiers**: 1A, 2A, 1B, 2B.
- **Semi-finals**: drawn (default) or fixed. Drawn rule: each semi has one group winner and one
  runner-up, and with avoidSameGroup the runner-up comes from the other group (so with 2 groups the
  pairing is A1 v B2 and B1 v A2; the draw decides which tie is SF1 and plays first, and who is home).
- **Losers' final (3P)**: loser SF1 v loser SF2. **Final (F)**: winner SF1 v winner SF2.
- 16 matches in total. Level knockout match: penalties are entered with the score; the winner moves
  to `next_match_id`, the loser to `loser_next_match_id`.

Match codes: `G-A-1`..`G-B-6`, `SF1`, `SF2`, `3P`, `F` (knockout: `R16-n`, `QF-n`; league `L-n`).
Unknown teams show their source label (`1A`, `W:SF1`, `L:SF2`).

## 3. Stage flow

`tournament_flow.stage` (migration 0014): `setup` → `group_draw` → `group_stage` → `knockout_draw` →
`knockout` → `completed` (league: `setup` → `league` → `completed`; knockout only: `setup` →
`knockout_draw` → `knockout`). The auction phases (`auctions.phase`) are unchanged and run inside
`setup`.

## 4. The live draws (AuctionRoom ops, admin only, one queue)

`draw_start {kind}`, `draw_next`, `draw_auto`, `draw_undo`, `draw_end`, `draw_reset`, plus
`fixtures_replay` and `fixtures_retime` (see the contract comment). Fairness: `fairPick` / `fairShuffle` (crypto random) like the randomiser. Each
pick is written in the same batch as `draw_state`, so a reload replays nothing and loses nothing.

**Group draw**: pots (random seeding = one pot of all teams; seeded = pots of `groups` teams,
pot 1 first, each pot emptied before the next). Groups take turns (A, B, A, B...). Each pick: a team
is drawn, then its position in the group is drawn among the free positions (pot 1 takes position 1
when seeded). The last ball of a pot is forced ("automatically to Group B"). `draw_end` creates the
group fixtures and kick-off times and moves to `group_stage`.

**Knockout draw** (after every group match is completed): winners pot (1A, 1B) and runners-up pot
(2A, 2B). Each pick fills the next tie side: SF1 home ← a group winner, SF1 away ← a runner-up
(never the same group when avoidSameGroup), then SF2. Forced picks are shown as "automatically".
`draw_end` creates SF1, SF2, 3P and F linked (winner → F, loser → 3P) with kick-off times, stage
`knockout`. Fixed mode reveals A1 v B2 and B1 v A2 with the same beats.

## 5. Screens

**Tournament dashboard** (big screen, `/t/:slug/live`; `/t/:slug/auction` redirects): auction,
randomiser and squad reveal as today, then by stage: group draw (reveal + board), groups board
(tables, live / next / recent matches), knockout draw, bracket board, champions. Every screen has a
shared design; themes override any of them (`AuctionExperience.tournament`).

Draw animation beats (about 4 s per pick, like the pack opening): (1) the pot shakes / balls tumble,
(2) a ball is picked and held (suspense, a tick), (3) it opens: crest and name, (4) the slot is
drawn ("Group A · position 3"), (5) the crest flies into its slot on the board with a hit (flash,
SFX, haptics on the captain's phone for their own team), (6) back to the board. Reduced motion:
straight to the result. Captains see the same on their phone (`variant: 'phone'`), with their own
team highlighted.

**Admin console**: a Tournament panel with the stage stepper and the next action: Start group
draw · Draw next · Draw all · Undo · Finish draw (generates fixtures) · Reset; after the group stage:
Start knockout draw (fixed or drawn) · ... · Finish (generates semis, losers' final, final).
Settings: the format editor. Fixtures: match codes, sources, pitch, kick-off edit. Scorer: penalties
for level knockout matches.

**Public**: standings per group (qualifying places marked) and the bracket from the match graph;
fixtures grouped by stage with codes and placeholders.

Owner rules: no ratings or stats in the visuals; team logos shown bare (never in a circle or box,
max-width / max-height only, monogram fallback); uncluttered; mobile friendly.

## 6. The Road to the Final (champions celebration)

Owner (2026-12-06): "add a road to final proper animation starting from beginning: with good and
proper animations like the squad reveal and randomizer animation". When the final (or the last
league match) is finalised, `tournament_flow.celebrate_at` is set and **every screen** (big screen
and captain phones) plays the champion's journey from that moment; a late joiner or a reload lands
on the right beat, or on the champions board once it is over (never replayed without a new
trigger). Admin console (Tournament panel, completed): **Play / Replay** and **Skip to champions**
(AuctionRoom op `celebrate {action:'play'|'skip'}`; skip sets `celebrate_at` null), plus the beat
playing now.

Beats (`src/features/tournament/live/visuals/road.ts`, motion ~45 s for the owner's format,
reduced motion ~25 s of stills with fades): cold open (title build, the champion as a silhouette,
"8 teams · one champion") → the draw (their ball opens into "Group A · Position 1") → each group /
league match (opponent flies in, score ticks, WIN / DRAW / LOSS stamp, points climb) → the final
table (their row lifts to its place, "Top of Group A") → each knockout tie (face-off, score,
shoot-out count-up, "Into the final") → the final (drum roll, score lands, final whistle, lights
out) → champions (team-colour flood, crest slam, CHAMPIONS, paper, roar, strongest haptics for the
winning captain) → the squad's team photo (cards fly in, captain last, camera flash) → the theme's
champions board (runners-up, third). A road rail along the bottom fills stop by stop with W/D/L.
Shared design picks up the theme's fonts, accent and stage ink; themes may override it
(`TournamentVisuals.RoadToFinal`). Preview: `/dev/tournament?scene=completed&road=1` (beat buttons
and a timeline scrubber in the panel; `&pens=1`, `&squad=n`, `&at=ms`).
