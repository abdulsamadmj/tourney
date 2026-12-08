# Match day: referee, live matches, lineups, players, fixture reveal, narration

Owner brief (2026-12-06):
1. Fixture "lotting" animations: once the group draw is done, show the fixtures being revealed
   with proper animations (like the draw, squad reveal and pack opening); same after the knockout draw.
2. Captain module: lineup editing for each match; players anywhere on the pitch (no position
   restriction); the lineups are used on the match live screens.
3. Player module: stats and all; the player may edit only their own image.
4. Referee module: set a match live, control it (clock, halves, score), add match events (any).
5. Narration on the public live dashboard from these events (not just the auction).

Types: `src/lib/matchday/contract.ts`. Builds on the tournament format work
(`docs/design/TOURNAMENT_FORMAT.md`).

## Ownership
| area | files |
|---|---|
| Referee + live match engine | `migrations/0017_match_live.sql`, match live/clock/event routes, AuctionRoom snapshot `liveMatches`, demo store parity, referee invite links, `src/features/referee/**`, `src/lib/matchday/clock.ts`, `src/lib/matchday/events.ts` |
| Captain lineups | `migrations/0018_lineups.sql`, lineup routes, `src/features/matchday/lineup/**` (LineupPitch, LineupEditor), captain pages |
| Player module | `migrations/0019_player_accounts.sql` (its links are `players.user_id` since 0021), player links + photo route, `src/features/player/**`, player stats (`src/lib/matchday/stats.ts`), public player page |
| Live match screen + narration | `src/features/matchday/live/**` (big screen + phone live match board), `src/lib/announcer` match script, dashboard wiring |
| Fixture reveal | `src/features/tournament/live/visuals/FixturesReveal*` + theme hooks |

A captain is a player, and only a player (migration 0021, `docs/design/CAPTAIN_AS_PLAYER.md`): the
flag `players.is_captain` on the squad player is the only record of captaincy. One person, one
account: every player's sign-in account is `players.user_id` (0021 moved the 0019 `player_accounts`
links there and dropped the table). The same link signs a player in as captain while they are
flagged (their team's pages, bidding, their squad's phones) and as a player otherwise (their page
`/t/:slug/me`, `SessionPayload.player`, their own photo); a captain reaches their player page too.
On the Players page the link of a captain says "Captain link". Referees are profile-less accounts in
`tournament_referees`, never players.

Owner rules: no player ratings on auction screens (match stats in the player module are fine:
goals, assists, cards, appearances); logos and photos bare; uncluttered; mobile first for the
referee and captain screens; the admin-selected theme everywhere.

## Fixture reveal ("fixture lotting")
Shared design `src/features/tournament/live/visuals/FixturesReveal.tsx` (+ `FixturesReveal.css`,
`FixturesRevealModel.ts` pure model / timeline, `FixturesRevealCue.ts`, `FixturesRevealSfx.ts`);
theme override slot `TournamentVisuals.FixturesReveal` (props `FixturesRevealProps`). TournamentStage
plays it over the groups board / bracket on the big screen and captain phones.

- **When** (no schema): the flow's last change while in `group_stage` / `league` (group fixtures) or
  `knockout` (knockout matches), i.e. `draw_end` or the instant generator, while none of those
  matches has started; or the admin's replay (console Tournament panel "Replay fixtures reveal", op
  `fixtures_replay`, stored as `draw_state.fixtures_replay_at`, plays even after kick-off). Every
  screen derives the same start, so a reload or late screen joins at the same beat; never mounted
  more than 5 min after the start. If the draw's last pick reveals are still playing, it starts after them.
- **Beats**, tempo-locked at 128 BPM (one bar 1.875 s) so the screen and the score share one grid:
  group, owner's format (~28 s, 30 bars): intro "The fixtures" (1 bar) with the empty schedule
  drawing in; per round (4 bars) the title ("Round 1") slams in on a downbeat (2 beats), then per
  fixture (3 beats) the home side sweeps in from the left and the away side from the right in their
  colours, they lock on the VS on a beat (flash, sparks, shake, haptics), kick-off and pitch are
  stamped an eighth later, the card whips into its round column; 2 beats of build; outro (2 bars):
  the full schedule settles ("the fixtures are out"; on a captain's phone "your first match"), then
  the groups board. Knockout (~15 s): semi-finals (2 bars), losers' final (1 bar), the final (2
  bars, a 4-beat title), landing in a bracket whose lines draw in. Many fixtures shorten each card
  (2, then 1.5 beats) and snap rounds to half bars. Reduced motion: the whole schedule at once for
  6.5 s (knockout 5 s).
- **Score** (`FixturesRevealScore.ts`, synthesised with `src/lib/sfx/kit.ts`, played ahead on the
  audio clock by `src/lib/sfx/scorePlayer.ts`; no audio files): a TV fixtures-release package written
  from the same plan. A hook (E E G A G E in A minor) on the intro's second beat; layers stack per
  round (kick + hats → + pumping bass and claps → + 16th hats and a rising arpeggio); every title an
  impact + chord stab with a snare roll and wide riser into it; per fixture a stereo whoosh, the lock
  hit (tonal stab + sub drop, climbing round by round; a sparkle on the captain's own), a stamp tick,
  a whip toward its column; drums out under a big riser, then the drop on the outro: impact, crowd
  cheer and the hook back on F–G–A major. Knockout: D minor, heartbeat and ticking clock, THE FINAL's
  title is the heroic hook (Bb–C–D, landing on the final's lock), repeated at the drop. Own bus
  (glue compressor + limiter) into the SFX mix: volume, mute and the narrator's ducking apply. A late
  screen (or one that unlocks or unmutes mid-way) joins at the next bar; unmounting fades it out
  (skipped: 60 ms; at the end the tail rings). Reduced motion: one short sting.
- **Phone**: one matchday column at a time; the captain's fixtures glow, vibrate (strong on their
  own lock) and are listed first in the outro.
- **Preview**: `/dev/tournament?scene=fixtures_reveal&step=0|1` (0 group, 1 knockout), `&t=<ms>` to
  join mid-way, `&variant=phone&team=<id>`, `&theme=<id>`, `&motion=reduce`.

## Referee engine (built)
Rules are pure and shared by the Worker and the offline demo: `src/lib/matchday/clock.ts` (periods,
minute with stoppage, live actions), `events.ts` (kinds, validation, score, own goals, shoot-out),
`live.ts` (LiveMatch). Migration `0017_match_live.sql`.

- `POST /api/matches/:id/live {action}`: `start | pause | resume | half_time | second_half |
  extra_time | shootout | end | reopen`. `end` finalises like `POST /finalize` (a level knockout match
  needs `home_pens`/`away_pens` in the body or the `shootout_kick` events); `reopen` takes a result
  back (out of the next matches; refused once those started or, for group matches, once the
  knockout draw started). Half time is `matches.status = 'live'` with `live_phase = 'break'`
  (LiveStatus `half_time`).
- `POST /api/matches/:id/events`, `PATCH|DELETE /api/matches/:id/events/:eventId`: any kind;
  scoring kinds move the score in the same batch (a scoring change on a finished match: 409
  `match_completed`). Minute and period default to the clock. **Own goals**: the API's
  `MatchEventRecord.team_id` is the credited team; the `match_events` table keeps 0001's meaning
  (the player's team), which `Match.events` and the scoreboard read.
- `GET /api/tournaments/:id/live-matches` (LiveMatch[]: live, breaks, finished in the last 10
  minutes after being played live), `GET /api/matches/:id/live`, `GET /api/tournaments/:id/referee`
  (console board). The live snapshot carries `liveMatches`.
- Referees: `GET|POST /api/tournaments/:id/referees`, `POST .../referees/:userId/link`,
  `DELETE .../referees/:userId` (owner / co-admins; Admin -> Members). A referee account is an auth
  user with no profile and no player plus a `tournament_referees` row (0021; Actor role `referee`):
  no captain or admin rights anywhere; the invite link lands on `/t/<slug>/referee`. Session payload
  `refereeTournaments` (and, for the SPA, a built profile of kind `captain` with no tournament, as
  since 0017), bundle `viewer.referee`.
- Client: `src/lib/matchday/liveApi.ts` (both backends), `useLiveMatches(tournamentId)` /
  `useMatchClock(clock)` in `src/lib/matchday/useLiveMatches.ts`. Demo: `?as=referee`.

## Wiring (integration)
- Screens: `TournamentLiveScreen` (big screen) and `CaptainAuctionBiddingPage` (captain phone) feed
  `useLiveMatchFeed({ liveMatches: useLiveMatches(id).liveMatches, loading })`; the feed is null while
  the first snapshot loads, so the moment queue marks the first real snapshot as seen (a reload never
  replays). The referee console reads lineups from the live match too.
- `LiveMatch.lineups`: the Worker fills them in `loadLiveMatches` (one extra batch, squad-filtered like
  `GET /lineups`, empty before 0018); the demo in `demoReferee.ts`. A lineup save notifies `matches`,
  which rebuilds the snapshot.
- One clock: the live screen's `features/matchday/live/clock.ts` reads minutes and stoppage through
  the engine's `readClock` (base minute from the clock); timeline minutes read `data.stoppage`;
  shoot-out events show "Pens".
- Moments: kick-off / half time / full time are deduped per period (`planMoments`).
- Narration: the fixtures / knockout stage lines are said as the fixtures reveal starts
  (TournamentStage, `fixturesNarration`), after the draw's last pick reveals; replays too.
- Demo: the fast-forward fills the squads before the draws and types results in (never live, so they
  stay off the live board); the seeded tournament's fixtures get default lineups
  (`src/lib/matchday/demoLineups.ts`); demo player stats use the lineups.
