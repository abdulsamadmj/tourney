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
