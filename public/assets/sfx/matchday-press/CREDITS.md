# Matchday Press sound credits

All three recordings are from [Freesound](https://freesound.org) and released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain; no attribution
required, credited here with thanks). The licence was checked on each sound page on 2026-12-02.
Files are cut from the Freesound HQ previews with ffmpeg: trimmed, faded and peak-normalised.

| File | Source | Author | Licence | Edit |
|---|---|---|---|---|
| `stamp.mp3` (0.45s, mono) | [traditional stamp.wav](https://freesound.org/people/I.fekry/sounds/470710/) | I.fekry | CC0 1.0 | first stamp only (0.488-0.938s), 3ms fade in, 0.15s fade out, peak -1 dBFS |
| `fanfare.mp3` (1.9s) | [Ta-Da Fanfare](https://freesound.org/people/Qvantor/sounds/878609/) | Qvantor | CC0 1.0 | leading silence removed, 1.9s, 0.5s fade out, peak -1.5 dBFS |
| `cheer.mp3` (1.95s) | [Voice_Crowd_Small_Expression_Applause_Cheer_Stereo](https://freesound.org/people/Nox_Sound/sounds/752709/) | Nox_Sound | CC0 1.0 | 0.05-2.0s, 50ms fade in, 0.75s fade out, peak -4 dBFS |

Synthesised in code (`src/features/auction/experiences/matchday-press/sfx.ts`): the bid
ticket-stamp thunk, page turn on nominate, pencil ticks in the last 5s, the sticker press,
the sub under the SOLD stamp, the receipt-printer rattle, and the unsold / pause cues.
