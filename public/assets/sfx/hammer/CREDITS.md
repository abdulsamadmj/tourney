# Hammer Price sound credits

All three recordings are from [Freesound](https://freesound.org) and released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain; no attribution
required, credited here with thanks). The licence was checked on each sound page on 2026-12-02.
Files are trimmed, faded and normalised from the Freesound HQ previews (ffmpeg).

| File | Source | Author | Licence | Edit |
|---|---|---|---|---|
| `gavel.mp3` (0.85s, mono) | [Gavel on wooden desk](https://freesound.org/people/Aerny/sounds/618138/) | Aerny | CC0 1.0 | first strike only, leading silence removed, 0.3s fade, peak -1 dBFS |
| `cheer.mp3` (5.5s) | [Heavy Cheering from Students in a School Auditorium](https://freesound.org/people/ElevatorFan2020/sounds/852097/) | ElevatorFan2020 | CC0 1.0 | 0.3-5.8s, fade in 0.12s / out 1.6s, loudnorm -17 LUFS |
| `fanfare.mp3` (3.8s) | [Success Fanfare Trumpets](https://freesound.org/people/FunWithSound/sounds/456966/) | FunWithSound | CC0 1.0 | leading silence removed, 3.8s, 1s fade out, loudnorm -16 LUFS |

Synthesised in code (`src/features/auction/experiences/hammer/sfx.ts`): paddle swish and flick,
low booms, ticks, pause / resume, Passed thud.
