# Badminton (multi-sport)

Owner brief (2026-12-11): "create one more tournament but not for football but for badminton and
setup the fixtures and achieve every feature that is in football but for badminton (so in system
perspective for multi-tenancy make it able to select sport on initial creation) ... every feature
like live dashboard also should be there for badminton". First event: **SpaceBar Badminton**,
13 Dec 2026, Bright Sports Centre, 2 courts; categories Men's Singles, Women's Singles, Mixed
Doubles, Boys' Singles (Junior); 11 points, one game; "lucky loser" knockout. Data imported from
the old badminton app (Supabase; `scripts/badminton-import.ts`). WhatsApp updates go to the
"Spacebar Badminton Tournament" group (tests to the owner's chat first).

## 1. Model (migration 0022_multi_sport.sql)

| Concept | Football | Badminton |
| --- | --- | --- |
| `tournaments.sport` | `'football'` (default) | `'badminton'`, chosen on create, never changed |
| team | a squad | an **entry**: one player (singles) or two (doubles), players in `team_members` as usual. Name = "Player" or "Player A / Player B"; colours auto-picked; no logo (monogram / player photos) |
| `teams.category`, `matches.category` | NULL | category id (`MS`, `WS`, `XD`, `BS`...) from `extra_settings.badminton.categories` |
| match score | `home_score`/`away_score` goals | the same columns = **games won**; points in `matches.score_detail` (`BadmintonScore` JSON) |
| `matches.venue` | pitch | court ("Court 1") |
| `matches.code` | `G-A-1`, `QF-1` | `MS-R1-3` (`matchCode`), `round` = round number |
| `matches.stage` | real stage | `final` (1 match in the round), `semi_final` (2), else `quarter_final` (CHECK limits it; the code tells rounds apart). `is_knockout` = 1 |
| events | goals, cards, clock | `kickoff` (match start), `custom` with `data.badminton = 'game'` per game won (`BadmintonGameEventData`), `full_time` (result). Rallies are NOT events |
| players | auction pool | `position 'ALL_ROUNDER'`, `registration_status 'pre_registered'`; a person in two categories is two player rows (one per entry) |

`tournament_settings.extra_settings.badminton` = `BadmintonSettings`: `categories[]` (id, name,
kind, doubles, rules {best_of, points_to_win, cap}, format `lucky_loser`|`knockout`, `slots` per
future round), `courts[]`.

Pure modules (shared by Worker, demo and screens):

- `src/lib/sport/sport.ts`: `sportOf`, `featuresOf` (auction / captains / lineups / clock / cards /
  categories / squads), `wordsOf` ("Entry", "Court"). Screens use the flags, never `sport === ...`.
  `squads` (football only) is the position, jersey number and rating of a player: without it
  `POST /api/players` and players.csv take no position (stored `ALL_ROUNDER`).
- `src/lib/sport/badminton.ts`: rules, `newScore`, `addRally`, `undoRally`, `parseScore` (replays
  rallies: the truth), `server`, `serviceCourt`, `pressure` (game / match point), `gamesWon`,
  `totalPoints`, `gamesLine`, settings parsing.
- `src/lib/sport/luckyLoser.ts`: `roundDone`, `nextRound` (winners in bracket order; odd -> the
  closest loser joins, never straight against who beat them), `stageForRound`, `roundLabel`,
  `matchCode`.

`LiveMatch` gains `category` and `badminton` (the parsed score) when the row has them
(`buildLiveMatch`).

## 2. Flow

1. Admin creates a tournament with sport Badminton (wizard step 1; `POST /api/tournaments {sport}`).
   No auction, captains, wallets or lineups in its menus.
2. Admin adds categories and entries (or the import script does), then draws round 1 of a category
   (entries in order or shuffled; byes for an odd count) on the format page.
3. Referee console: pick a match -> toss (who serves first) -> tap the side that won each rally;
   undo; game and match end on their own (two clear, cap). Retire / walkover ends it for one side.
   `POST /api/matches/:id/badminton {action: start|rally|undo|retire|reopen, side?, first_server?}`.
4. When the last match of a category's round finishes, the next round is drawn by `nextRound` and
   its matches created (times / courts from the category's `slots` for that round, else after the
   last match), with a live "next round" reveal. One winner left = category champion (celebration);
   every category done = tournament completed.

## 3. Screens (all 8 themes, mobile first)

- Big screen `/t/<slug>/live`: a scoreboard per court (entries with photos, games, current points,
  server shuttle, game / match point flag), next up per court, category brackets. Moments: match
  start, game won, match won (winner big, "into the Semi-finals" / "Champion"), up next, next-round
  reveal, category champions. Each has a clip mode for WhatsApp.
- Public: fixtures by category (court, 12-hour time), brackets per category, entries, player pages
  with badminton stats (played, won, points for / against, games).
- Referee console: big two-sided tap targets, undo, the server and service court shown.
- Admin Players (`/admin/players`): name, photo, phone and sign-in link per player, and an Events
  column ("Mixed Doubles · with Meera", linking to Categories) in place of the team. No position,
  jersey, rating, auction pool or captain controls; entries and partners change on Categories.

## 4. WhatsApp (tools/wa-live)

The tool watches several tournaments in one session (`watch: [{slug, groupName | to}]`). Badminton
posts: match start ("now on Court 1"), every game won in a multi-game match, result, up next per
court, next round drawn, category champion. No crowd, no narrator.
