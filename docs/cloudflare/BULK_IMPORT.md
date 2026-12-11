# Bulk import: teams, players, photos

Admin → **Teams** and Admin → **Players** each have **Import CSV**; Players also has **Upload
photos**. Sample files: [`public/samples/teams.csv`](../../public/samples/teams.csv) and
[`public/samples/players.csv`](../../public/samples/players.csv) (also served at
`/samples/teams.csv` and `/samples/players.csv`, linked from the dialog as "Download sample CSV").
Import teams first, then players (players can name their team).

## How an import runs

1. Pick a `.csv` file (UTF-8, up to 900 KB and 500 rows). The browser parses it (RFC 4180:
   quoted fields may contain commas, quotes as `""` and line breaks; a UTF-8 BOM from Excel is
   fine; blank lines are skipped; unquoted cells are trimmed).
2. A preview lists every row with its problems, by CSV line number. Errors block the import;
   warnings do not.
3. **Import** sends the parsed rows in one request. The Worker validates every row again
   against the live database (same rules: `src/lib/import/rules.ts`) and writes everything in
   one D1 batch, which is a single transaction: **all rows or none**. If anything is wrong you
   get the list back and nothing is written; fix the file and import it again.

Headers are case-insensitive and spaces become underscores (`Full Name` = `full_name`).
Unknown columns are ignored with a warning. Optional columns may be left out entirely.

## teams.csv

| column | required | rule |
|---|---|---|
| `name` | yes | 1–80 characters, unique in the tournament (case-insensitive) |
| `short_code` | no | letters, digits, hyphens, up to 40; stored lower-case as the team **slug** (used in URLs, in `players.csv` `team`, and by `npm run cf:invite -- --team`). Default: the name slugified (`Red Lions` → `red-lions`). Must be unique |
| `primary_color` | yes | hex colour, `#rgb` or `#rrggbb` (the `#` is optional) |
| `secondary_color` | yes | hex colour |
| `captain_name` | no | 1–120 characters. Creates the captain account (no password) and a private **invite link** |
| `captain_email` | no | needs `captain_name`; valid and not already used by an account. Recorded on the profile only: captains sign in with the link, not by email |

Each team also gets its wallet (`token_budget_per_team` from Settings) and the
`initial_allocation` ledger row, exactly like Register Team. A warning (not an error) appears
when the import would exceed `max_teams`.

**Invite links** for the captains created by the import appear once, after the import:
press **Download invite links CSV** (`team, captain, email, invite_url, expires_at`). Only a
hash of each link is stored, so they cannot be shown again; a lost link is regenerated on the
Captains page (which turns the old one off). Treat the CSV like a password list: send each
captain their own link, then delete the file.

## players.csv

| column | required | rule |
|---|---|---|
| `full_name` | yes | 1–120 characters. A name already in the tournament or the file is a warning (photo matching by name needs unique names) |
| `nickname` | no | up to 60 characters |
| `position` | yes | `GK`, `DEF`, `MID`, `FWD` or `ALL_ROUNDER` (case-insensitive; `all rounder` / `All-Rounder` work) |
| `player_number` | no | whole number 0–999. Two players of one team with the same number is a warning |
| `rating` | no | whole number 40–99, default 75 |
| `registration_status` | no | `auction_pool` (default) or `pre_registered` |
| `team` | no | team **name or short code**; only for `pre_registered` (pool players get a team when sold). The team must exist and stay within `max_squad_size` |
| `photo_url` | no | `http(s)://…` or a `/media/…` path, up to 500 characters. Usually left empty and filled by Upload photos |
| `notes` | no | up to 500 characters |
| `starting_bid` | no | whole number ≥ 1, only for `auction_pool`; default `min_starting_bid` from Settings |
| `phone` | no | the player's phone (WhatsApp) number, 8–15 digits. Spaces, dashes, dots and brackets are fine. Stored as `+<country code><number>` (`98765 43210` → `+919876543210`): 10 digits (or 11 starting with `0`) with no country code get **+91** (`DEFAULT_COUNTRY_CODE` in `src/lib/phone.ts`), `00` counts as `+`, any other run of digits must already start with its country code. **Private**: only the tournament's owner, co-admins and platform admins, and the captain of the player's team, ever see it (the captain gets a WhatsApp button on their squad) |

Badminton (`featuresOf(...).squads` and `.auction` false): `position` is optional (empty or
left out = `ALL_ROUNDER`, never shown), every row is `pre_registered`, and `auction_pool` or
`starting_bid` is an error. Sample: `public/samples/badminton-players.csv`. Entries (who plays
which event) are made on the Categories page.

`auction_pool` players are added to the auction catalogue (`auction_players`, status
`upcoming`) **in file order**, after any players already there. `pre_registered` players with
a team join its squad (`team_members`, assignment `pre_registered`, price 0, jersey =
`player_number`); without a team they are registered but unassigned.

## Bulk photo upload

Admin → Players → **Upload photos**: select many JPG/PNG/WebP images at once. Each file is
matched to a player by its name (extension ignored):

1. the player's slug or full name, ignoring case, accents and punctuation:
   `asha-kumar.jpg`, `Asha Kumar.png`, `ASHA_KUMAR.webp` all match "Asha Kumar";
2. otherwise a number: `7.jpg` or `07.jpg` matches the only player with `player_number` 7.

Names shared by two players, numbers shared by two players, unknown names and a second file
for the same player are listed and skipped (rename the file). The preview shows every file
and its player before anything is uploaded. Each photo is resized for the big screen in the
browser (the same compressor as the single-photo upload, `src/lib/media/compress.ts`: long edge
1600 px, WebP at quality 0.85 stepping down to 0.72 until it is at most 450 KB, EXIF orientation
applied and metadata stripped), uploaded through `POST /api/media/player-photos` (admin only,
1 MB cap, type checked by magic bytes, streamed), and the player's `photo_url` is set. Each row
shows its progress ("Optimising…", "Uploading 42% of 380 KB") and the result ("1600×1067 · 380
KB"). Three uploads run at a time; failures can be retried.

## Offline demo

With `VITE_BACKEND=demo` (and the public demo build) CSV import works against the browser's
local demo store with the same validation (captain columns are ignored: no server, no invite
links), and photos are stored as small data URLs in local storage.

## API (for scripts)

```
POST /api/admin/import/teams    {tournament_id, headers: string[], records: {line, values}[]}
POST /api/admin/import/players  {tournament_id, headers: string[], records: {line, values}[]}
```

`values` maps normalised header → cell text. Admin session cookie required (same-origin).
201 with counts (and `invites` for teams); 422 `{error, code: "invalid_import", details: {errors, warnings}}`.
Rows are inserted with `INSERT … SELECT … FROM json_each(?)`, one JSON parameter per table, so
an import of any size is a handful of D1 statements (Workers Free allows 50 D1 queries per
request and 100 bound parameters per statement).
