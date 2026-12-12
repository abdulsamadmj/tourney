# SpaceBar live updates on WhatsApp

Posts every live moment of the tournament to a WhatsApp group as a short portrait video
(1080 × 1920, 5–16 s). **Each video is the big screen's own moment**, recorded: the live dashboard
in clip mode (`/t/<slug>/live?clip=…`, `src/features/matchday/live/clip.ts`) in the tournament's
theme and team colours, with the same sounds the big screen plays (real referee whistle, stadium
crowd, the theme's goal accent: `src/features/matchday/live/cues.ts`) and the narrator's line in
the same neural voice (Kokoro `am_fenrir`, run on this laptop's CPU).

| Moment | Post |
|---|---|
| Kick-off, second half | the halves clash, the whistle, "And we're under way! …" |
| Goal / own goal / penalty goal | GOAL, then the scorer and the new score; the net, the roar, the theme's horn |
| Yellow card, red card (or second yellow) | the card held up on the team's colours, the whistle, the crowd |
| Half time, full time | the score, the scorers, the winners; two / three whistles, applause |
| Up next (between matches: after a full time, or 20 min before the first kick-off) | the next match: both teams' colours, UP NEXT, the kick-off time and turf |
| Knockouts set (group stage over) | the knockout fixtures reveal |
| Champions | the champions board |

Fouls, corners, saves and the like are not posted (they would flood the group).

**Badminton** tournaments (`sport: 'badminton'`, docs/design/BADMINTON.md) post these instead, with
no crowd and no narrator unless the watch turns them on:

| Moment | Post (caption) | Clip |
|---|---|---|
| Match start | 🏸 Now on Court 1: A v B · Men's Singles, Round 1 · 9:32 AM | `ev:<matchId>:<eventId>` |
| A game won (multi-game matches; the deciding game is the result) | 🏸 Game 2 to B, 21–18 (games 1–1): A v B · … · Court 1 | `ev:<matchId>:<eventId>` |
| Result | ✅ A beat B 21–15, 18–21, 21–19 · Men's Singles, Semi-finals · Court 1 · 10:05 AM | `ev:<matchId>:<eventId>` |
| Result of a match never played live (walkover) | ✅ A beat B · … | none: a text message |
| Up next, per court (when the court's match ends, or 15 min before its time while the court is free) | ⏭️ Up next on Court 2 · 10:15 AM: A v B · … | `next:<matchId>` |
| Next round drawn (a category's later round appears) | 🎯 Men's Singles: the Semi-finals are set! + each tie, court, time | `round:<categoryId>:<round>` |
| Category champion (its final ends) | 🏆 Mixed Doubles champions: A / B! 🎉 | `champion:<categoryId>` |
| Tournament completed (every category has its champion, or the flow says so) | 🏁 … is a wrap! The champions: one line per category | `stage:completed` |

Rallies are never posted. Times are the laptop's clock (set it to India time).

Everything runs on this laptop (Chrome, ffmpeg, the voice model: about 20–30 s per video); nothing
runs on the Worker. It reads each watched tournament's public live API every 4 s and opens its
public live page. Shaiju Damodaran's voice is never used here (that is only ever the reviewed Malayalam
phrasebook clips).

It is a **separate WhatsApp account** from the fund listener (`tools/wa-listener`): its own session
in `%USERPROFILE%\.spacebar-wa-live`. Unofficial (Baileys): against WhatsApp's terms, with a small
risk of that number being restricted, so use a number you can lose.

## Set up (once)

Already done on this laptop: `npm install` in this folder, and
`%USERPROFILE%\.spacebar-wa-live\config.json` with SpaceBar Cup filled in. What is left:

1. Put each tournament and its **exact group name** in `config.json` (`"watch": [{ "slug", "groupName" }]`), and add the updates account to the
   group (if only admins can send messages there, make it an admin).
2. Link the account: `node live.mjs` in this folder. A QR page opens; on the phone with the
   **updates** account: WhatsApp → Linked devices → Link a device → scan. The log says `linked`,
   then `group` (found) and `watching`. Stop it with Ctrl+C.
   - `group_not_found` lists the groups it can see: copy the name from there.
   - `node live.mjs --groups` lists them too.
3. Check it end to end: `node live.mjs --to <your number>` posts to your own chat instead of the
   group while a match plays (or `--clip ev:<matchId>:<eventId> --send --to <number>` for one moment).
4. Run it in the background at every sign-in:
   `powershell -ExecutionPolicy Bypass -File tools\wa-live\install-task.ps1`
   (log: `%USERPROFILE%\.spacebar-wa-live\live.log`).

## Several tournaments, one account

One linked session watches every tournament in `watch` (one poll loop each, one posting queue, the
posted keys kept per tournament in `state.json`). Each entry posts to its own group (`groupName`)
or to one person's chat (`to`: a phone number, 10 digits are taken as Indian). `--to <number>`
on the command line sends every tournament to that chat instead (testing); `--slug <slug>` runs
only that tournament. The older single-tournament config (`slug`, `tournamentId`, `groupName` at
the top) still works, and its posted keys carry over.

## Instagram Stories

The key moments' clips also go to Instagram Stories: football results, the knockouts set and the
champions; badminton's next rounds and each event's champion (`DEFAULT_STORY_KINDS` in
`instagram.mjs`), a handful a match day.

**Through Business Suite (what SpaceBar uses).** With no API token saved, each of those clips is
handed off after its WhatsApp post to `%USERPROFILE%\.spacebar-wa-live\stories\pending\` (`<name>.mp4`,
re-encoded under 9.5 MB when bigger, plus `<name>.json` with the moment and caption). A Claude Code
session with Claude in Chrome posts them from the owner's own Chrome, signed in to Meta Business
Suite as the Instagram account: Create Story → Share to the account → attach the clip → Share now →
Share, then moves the pair to `stories\posted\`. The session (and Chrome) must stay open during the
matches; stories go up a few minutes after the moment.

**Through the API (optional).** With a token saved (below) the tool publishes the stories itself
instead. Instagram has no web upload for Stories, so this uses Meta's official API (Instagram API with Instagram Login,
`media_type=STORIES`; `reports/` has the research). Meta downloads each clip from the site's media
store (`<site>/media/stories/...`, deleted after posting). At most 22 stories a day (Meta's cap is 25).

1. In the Instagram app: Settings → Account type and tools → Switch to professional account →
   **Business**.
2. On https://developers.facebook.com → My Apps → Create app → use case "Manage messaging & content
   on Instagram" → create (no business portfolio needed).
3. In the app: Instagram → "API setup with Instagram login" → **Generate access tokens** → Add
   account → log in to the Instagram account (the only login) → copy the token.
4. `node instagram.mjs --token <token>` (checks it, saves it in `%USERPROFILE%\.spacebar-wa-live\instagram.json`),
   then `node instagram.mjs --status`. Restart the scheduled task.

The token lasts 60 days and the tool refreshes it every few days while it runs. A watch can set
`"instagram": false` or `"instagram": {"kinds": ["full_time", "bm_result", ...]}`.
`node instagram.mjs --post <file.mp4>` posts one clip as a test.

## Without WhatsApp

- `node live.mjs --clip ev:<matchId>:<eventId>` (or `next:<matchId>`, `stage:knockout`, `stage:completed`, `round:<categoryId>:<round>`, `champion:<categoryId>`) renders one moment of the first (or `--slug`) tournament into `out\`.
- `WA_LIVE_SITE=http://127.0.0.1:<port>` points it at a local copy of the site; `WA_LIVE_STATE=<file>` keeps a test run's posted keys apart.
- `node live.mjs --dry-run` follows the live tournament and renders each post into `out\` without sending.
- `npm test` runs the unit tests (which moments become posts, captions, the clip each records).

## config.json

| Key | Meaning |
|---|---|
| `workerUrl` | the site |
| `watch` | the tournaments: `[{ "slug": "spacebar-cup", "groupName": "…" }, { "slug": "spacebar-badminton", "to": "<phone>", "narration": false, "crowd": false }]`. `slug` is the address (`/t/<slug>`; the tournament must be public), `groupName` the WhatsApp group exactly as named, or `to` a direct chat; `narration` / `crowd` override the settings below for that tournament (badminton: both off unless set) |
| `slug`, `tournamentId`, `groupName` | the older single-tournament form (used when there is no `watch`) |
| `pollMs` | how often the live API is read (default 4000) |
| `maxLateSeconds` | a moment older than this when first seen (the laptop was off) is skipped (180) |
| `gapSeconds` | pause between two posts (4) |
| `crowd` | `false`: no crowd recordings in the videos (whistles, the net and the theme's accents only) |
| `narration`, `voice`, `voiceRate` | narration on/off, the Kokoro voice (default `am_fenrir`, the big screen's), speed (1 = normal) |

A restart never posts twice (`state.json` keeps what was posted, per tournament). To unlink, delete the `auth`
folder in `%USERPROFILE%\.spacebar-wa-live`.
