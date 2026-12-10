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

Everything runs on this laptop (Chrome, ffmpeg, the voice model: about 20–30 s per video); nothing
runs on the Worker. It reads the tournament's public live API every 4 s and opens its public live
page. Shaiju Damodaran's voice is never used here (that is only ever the reviewed Malayalam
phrasebook clips).

It is a **separate WhatsApp account** from the fund listener (`tools/wa-listener`): its own session
in `%USERPROFILE%\.spacebar-wa-live`. Unofficial (Baileys): against WhatsApp's terms, with a small
risk of that number being restricted, so use a number you can lose.

## Set up (once)

Already done on this laptop: `npm install` in this folder, and
`%USERPROFILE%\.spacebar-wa-live\config.json` with SpaceBar Cup filled in. What is left:

1. Put the **exact group name** in `config.json` (`"groupName"`), and add the updates account to the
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

## Without WhatsApp

- `node live.mjs --clip ev:<matchId>:<eventId>` (or `stage:knockout`, `stage:completed`) renders one moment into `out\`.
- `WA_LIVE_SITE=http://127.0.0.1:<port>` points it at a local copy of the site; `WA_LIVE_STATE=<file>` keeps a test run's posted keys apart.
- `node live.mjs --dry-run` follows the live tournament and renders each post into `out\` without sending.
- `npm test` runs the unit tests (which moments become posts, captions, the clip each records).

## config.json

| Key | Meaning |
|---|---|
| `workerUrl`, `tournamentId`, `slug`, `tournamentName` | the tournament (it must be public); `slug` is its address (`/t/<slug>`) |
| `groupName` | the WhatsApp group, exactly as named |
| `pollMs` | how often the live API is read (default 4000) |
| `maxLateSeconds` | a moment older than this when first seen (the laptop was off) is skipped (180) |
| `gapSeconds` | pause between two posts (4) |
| `crowd` | `false`: no crowd recordings in the videos (whistles, the net and the theme's accents only) |
| `narration`, `voice`, `voiceRate` | narration on/off, the Kokoro voice (default `am_fenrir`, the big screen's), speed (1 = normal) |

A restart never posts twice (`state.json` keeps what was posted). To unlink, delete the `auth`
folder in `%USERPROFILE%\.spacebar-wa-live`.
