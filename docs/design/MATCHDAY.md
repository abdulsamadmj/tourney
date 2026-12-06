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
| Referee + live match engine | `migrations/0014_match_live.sql`, match live/clock/event routes, AuctionRoom snapshot `liveMatches`, demo store parity, referee invite links, `src/features/referee/**`, `src/lib/matchday/clock.ts`, `src/lib/matchday/events.ts` |
| Captain lineups | `migrations/0015_lineups.sql`, lineup routes, `src/features/matchday/lineup/**` (LineupPitch, LineupEditor), captain pages |
| Player module | `migrations/0016_player_accounts.sql`, player links + photo route, `src/features/player/**`, player stats (`src/lib/matchday/stats.ts`), public player page |
| Live match screen + narration | `src/features/matchday/live/**` (big screen + phone live match board), `src/lib/announcer` match script, dashboard wiring |
| Fixture reveal | `src/features/tournament/live/visuals/FixturesReveal*` + theme hooks |

Owner rules: no player ratings on auction screens (match stats in the player module are fine:
goals, assists, cards, appearances); logos and photos bare; uncluttered; mobile first for the
referee and captain screens; the admin-selected theme everywhere.

## Referee engine (built)
Rules are pure and shared by the Worker and the offline demo: `src/lib/matchday/clock.ts` (periods,
minute with stoppage, live actions), `events.ts` (kinds, validation, score, own goals, shoot-out),
`live.ts` (LiveMatch). Migration `0014_match_live.sql`.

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
