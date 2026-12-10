# Match-day sounds

Used by the live match moments on the big screen and in the WhatsApp clips
(`src/features/matchday/live/cues.ts`). All of them are free to use with no attribution required. Each
file was trimmed and loudness-matched with ffmpeg (mono, 96 kbps mp3).

| File | Source | Licence |
|---|---|---|
| `whistle-short.mp3`, `whistle-long.mp3`, `whistle-half-time.mp3`, `whistle-full-time.mp3` | "218318 splicesound referee-whistle-blow-gymnasium.wav" by SpliceSound (Freesound 218318), via Wikimedia Commons. The half-time and full-time whistles are built from its blast. | CC0 |
| `crowd-bed.mp3` (4–24 s), `crowd-react.mp3` (30.5–41 s) | "Match amical France-USA - 58241 spectateurs - Action ratée sur faute 21h38.ogg", via Wikimedia Commons | CC0 |
| `applause.mp3` | "Applause ii.ogg" by thore (PDSounds), via Wikimedia Commons | Public domain |
| `boom.mp3` | Synthesised for this app (a sine drop with a click) | — |
| `crest.mp3`, `whoosh.mp3`, `slam.mp3` | Synthesised for this app with ffmpeg, after the squad reveal's synth voices (the crest's swell and bass hit, a player's whoosh and landing) | — |

The goal roars and accents come from each theme's own pack (`public/assets/sfx/<theme>/CREDITS.md`, all CC0).
