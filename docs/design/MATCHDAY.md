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
| Referee + live match engine | `migrations/0015_match_live.sql`, match live/clock/event routes, AuctionRoom snapshot `liveMatches`, demo store parity, referee invite links, `src/features/referee/**`, `src/lib/matchday/clock.ts`, `src/lib/matchday/events.ts` |
| Captain lineups | `migrations/0016_lineups.sql`, lineup routes, `src/features/matchday/lineup/**` (LineupPitch, LineupEditor), captain pages |
| Player module | `migrations/0017_player_accounts.sql`, player links + photo route, `src/features/player/**`, player stats (`src/lib/matchday/stats.ts`), public player page |
| Live match screen + narration | `src/features/matchday/live/**` (big screen + phone live match board), `src/lib/announcer` match script, dashboard wiring |
| Fixture reveal | `src/features/tournament/live/visuals/FixturesReveal*` + theme hooks |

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
- **Beats** (group, owner's format, ~27 s): intro "The fixtures" (2.4 s) with the empty schedule
  drawing in; per round the title ("Round 1") slams in (1 s), then per fixture (1.3 s) the home side sweeps in
  from the left and the away side from the right in their colours, they lock on the VS (flash, sparks,
  shake, SFX, haptics), kick-off and pitch are stamped, the card whips into its round column;
  0.7 s hold; outro (4.2 s): the full schedule settles ("the fixtures are out"; on a captain's phone
  "your first match"), then the groups board. Knockout (~15 s): semi-finals, losers' final, the final
  (its own title), landing in a bracket whose lines draw in. Many fixtures shorten each card (min
  0.65 s) to stay near 40 s. Reduced motion: the whole schedule at once for 6.5 s (knockout 5 s).
- **Phone**: one matchday column at a time; the captain's fixtures glow, vibrate (strong on their
  own lock) and are listed first in the outro.
- **Preview**: `/dev/tournament?scene=fixtures_reveal&step=0|1` (0 group, 1 knockout), `&t=<ms>` to
  join mid-way, `&variant=phone&team=<id>`, `&theme=<id>`, `&motion=reduce`.

## Referee engine (built)
Rules are pure and shared by the Worker and the offline demo: `src/lib/matchday/clock.ts` (periods,
minute with stoppage, live actions), `events.ts` (kinds, validation, score, own goals, shoot-out),
`live.ts` (LiveMatch). Migration `0015_match_live.sql`.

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
  `DELETE .../referees/:userId` (owner / co-admins; Admin -> Members). A referee account is a
  profiles row of kind `captain` with no tournament plus a `tournament_referees` row: no captain or
  admin rights anywhere; the invite link lands on `/t/<slug>/referee`. Session payload
  `refereeTournaments`, bundle `viewer.referee`.
- Client: `src/lib/matchday/liveApi.ts` (both backends), `useLiveMatches(tournamentId)` /
  `useMatchClock(clock)` in `src/lib/matchday/useLiveMatches.ts`. Demo: `?as=referee`.

## Wiring (integration)
- Screens: `TournamentLiveScreen` (big screen) and `CaptainAuctionBiddingPage` (captain phone) feed
  `useLiveMatchFeed({ liveMatches: useLiveMatches(id).liveMatches, loading })`; the feed is null while
  the first snapshot loads, so the moment queue marks the first real snapshot as seen (a reload never
  replays). The referee console reads lineups from the live match too.
- `LiveMatch.lineups`: the Worker fills them in `loadLiveMatches` (one extra batch, squad-filtered like
  `GET /lineups`, empty before 0016); the demo in `demoReferee.ts`. A lineup save notifies `matches`,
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
