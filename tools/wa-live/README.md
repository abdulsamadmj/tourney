# SpaceBar live updates on WhatsApp

Posts every live moment of the tournament to a WhatsApp group as a short portrait video (about
7 s, 1080 × 1920) with sound effects and narration:

| Moment | Post |
|---|---|
| Kick-off, second half | card + whistle + "And we are off! Mavericks FC against Switch FC…" |
| Goal / own goal / penalty goal | GOAL! card with the score after it and the scorer + crowd roar |
| Red card (or second yellow) | RED CARD card + whistle |
| Half time, full time | score (penalties when taken) + two / three whistles |
| Knockouts set (group stage over) | the semi-final (or quarter-final) line-up |
| Champions | the winner's crest |

Fouls, corners, saves and the like are not posted (they would flood the group).

Everything runs on this laptop: the card is drawn by Chrome, the sound effects are synthesised by
ffmpeg (or your own files, see `sfx`), the narration is Windows' built-in English voice, and ffmpeg
makes the MP4 (about 2.5 s per video). Nothing runs on the Worker; it only reads the tournament's
public live API every 4 s. Shaiju Damodaran's voice is never used here (that is only ever the
reviewed Malayalam phrasebook clips).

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
3. Check it end to end: `node live.mjs --sample --send` posts one video of each kind to the group
   (seven posts; do it in a test group first if you like, by changing `groupName`).
4. Run it in the background at every sign-in:
   `powershell -ExecutionPolicy Bypass -File tools\wa-live\install-task.ps1`
   (log: `%USERPROFILE%\.spacebar-wa-live\live.log`).

## Without WhatsApp

- `node live.mjs --sample` renders the seven sample videos into `%USERPROFILE%\.spacebar-wa-live\out\samples`.
- `node live.mjs --dry-run` follows the live tournament and renders each post into `out\` without sending.
- `npm test` runs the unit tests (which moments become posts, captions, the card).

## config.json

| Key | Meaning |
|---|---|
| `workerUrl`, `tournamentId`, `tournamentName` | the tournament (it must be public) |
| `groupName` | the WhatsApp group, exactly as named |
| `pollMs` | how often the live API is read (default 4000) |
| `maxLateSeconds` | a moment older than this when first seen (the laptop was off) is skipped (180) |
| `gapSeconds` | pause between two posts (4) |
| `videoSeconds` | video length (7) |
| `narration`, `voice`, `voiceRate` | Windows voice on/off, voice name (e.g. `"Microsoft Zira Desktop"`; list them with `Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices().VoiceInfo.Name`), speed −10..10 |
| `theme` | card colours: `accent`, `bg`, `ink`, `muted` |
| `sfx` | your own sound files instead of the synthesised ones: `{ "goal": "C:\\sounds\\goal.mp3", "whistle": "...", "whistle2": "...", "whistle3": "..." }` (e.g. downloads from the tournament's soundboard) |

A restart never posts twice (`state.json` keeps what was posted). To unlink, delete the `auth`
folder in `%USERPROFILE%\.spacebar-wa-live`.
