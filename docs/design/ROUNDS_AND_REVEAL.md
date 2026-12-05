# Randomiser round, squad reveal, removing players

Owner brief (2026-12-05): "when I pressed randomise nothing happened on the auction dashboard. Only
the captains with remaining slots get a new interface where the bid button becomes OPEN PACK; turns
go sequentially; the card-opening animation shows on the big screen and on that captain's phone;
the other captains see the existing sold-to animation. After the auction, an impressive squad
reveal of each team: player images flying while rotating into the lineup with a bang, good SFX and
vibration on mobile. The randomiser and the squad reveal are controlled by the admin. Allow the
admin to remove players from the auction."

## 1. Phases

`auctions.phase` (migration 0010): `auction` (today) → optional `randomiser` → `squad_reveal` →
`done`. `auctions.phase_state` holds JSON for the current phase (types in
`src/types/database.types.ts`: `RandomiserRoundState`, `SquadRevealState`). Auto sell / auto draw
only act in `auction`. The live snapshot carries `auction.phase` and the parsed `phase_state`.

## 2. Commands (AuctionRoom, one queue; `POST /api/tournaments/:id/auction/:op`)

| op | who | body | rule |
|---|---|---|---|
| `round_start` | admin | | ring empty, phase `auction`; at least one unsold (unsold / passed) player and one team with open slots (members < max_squad_size). `order` = teams with open slots, fewest members first, ties in fair random order (fairShuffle). phase → `randomiser`, turn 0, round 1. |
| `open_pack` | the current-turn team's captain, or admin | `{ team_id }` | phase `randomiser`, not done, `team_id === order[turn]`. Fair pick (fairPick) of one unsold player → that team, free (team_members `auction_acquired` price 0; auction_players `sold`, `final_price 0`, `allocation 'random'`, `winning_team_id`, `auctioned_at`). Append a `RandomiserPick` (seq, player, team, at, by). Advance `turn` to the next team in `order` that still has open slots (cyclic; wrapping increments `round`). No unsold left or no open team → `done: true`. Returns the pick. Captain of another team → 403 `not_your_turn`. |
| `round_skip` | admin | | advance the turn (same rule), e.g. a captain who is not there. |
| `round_end` | admin | | phase → `auction`, phase_state null. Picks stay as data. |
| `remove_player` | admin | `{ player_id }` | the auction_players row is deleted when its status is `upcoming`, `unsold` or `passed` (never in the ring or sold). The player stays registered (Players page). |
| `reveal_start` | admin | `{ order?: team_ids }` | ring empty, phase `auction` or `done` (or `randomiser` already ended). Default order: fair random. phase → `squad_reveal`, index 0, step_at now. |
| `reveal_goto` | admin | `{ index }` | 0 ≤ index < order.length; sets index and a new step_at (same index = replay). |
| `reveal_end` | admin | | phase → `done` (screens show the final squads board). |

The one-shot `randomise` command stays for compatibility but the console button is replaced by
the round.

## 3. Screens

**Big screen** (`LiveAuctionScreen`, every theme, via `RoundsStage`):
- `randomiser`: an idle board "RANDOMISER ROUND · Team X to open a pack" with the turn order and
  open slots; each new pick plays `PackOpening` (variant `stage`) then returns to the board.
- `squad_reveal`: `SquadReveal` (variant `stage`) for `order[index]`, restarted on a new step_at:
  team intro, then each player's photo flies in, rotating, and slams into its lineup position
  (GK / DEF / MID / FWD rows on a pitch, `players_on_field` starters, the rest on a bench) with a
  bang (impact flash, shake, SFX), then a final team lockup.
- `done`: all squads board.

**Captain phone** (`CaptainAuctionBiddingPage`):
- `randomiser`, my team in `order` with open slots: the bid area becomes a big **OPEN PACK**
  button, enabled only on my turn ("Team X is opening…" otherwise). My pick plays `PackOpening`
  (variant `phone`) with vibration. Other teams' picks: the existing sold-to style overlay.
  No open slots: "Your squad is complete".
- `squad_reveal`: `SquadReveal` (variant `phone`) for the team on the big screen; `mine` when it
  is my team (stronger haptics, "YOUR SQUAD").

**Admin console**: a Rounds panel: start the randomiser round (replaces the one-shot button),
whose turn, "Open for Team X" (on behalf), skip, end; squad reveal: start (order), previous / next /
replay, end. Remove (×) on queue rows and unsold rows, with a confirm.

## 4. Robustness

The big screen reloads itself when a new deploy is live (the main bundle name changes): checked
every 60 s while idle (never mid-lot, mid-pack or mid-reveal), so a stale tab never misses a
feature again (the reason the first randomiser reveal did not show).

## 5. Work packages (parallel)

| WP | owner | files |
|---|---|---|
| WP1 server | room.ts phases + commands, routes, migration 0010, schema, snapshot, nextAutoAction phase guard, both dataServices (Worker calls + offline demo store mirror), API tests | `worker/**`, `migrations/0010_*`, `src/lib/supabase/dataService.ts`, `src/lib/cloudflare/dataService.ts`, `src/lib/auction/**`, `worker/__tests__/**` |
| WP2 visuals | `PackOpening`, `SquadReveal`, `RoundsStage` (mount in LiveAuctionScreen), SFX, haptics, auto-reload on deploy, remove the old batch `RandomiserReveal` overlay | `src/features/auction/rounds/**` (not contract.ts), `src/features/auction/randomiser/**`, `src/features/auction/LiveAuctionScreen.tsx`, `src/lib/sfx/**` |
| WP3 controls | captain page randomiser + reveal modes, admin console Rounds panel and remove buttons | `src/features/auction/CaptainAuctionBiddingPage.tsx`, `src/features/auction/AdminAuctionController.tsx`, `src/features/auction/console/**` |

The coordinator integrates, runs the e2e and records the demo.
