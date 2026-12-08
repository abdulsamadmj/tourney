# Handoff: Malayalam commentary for the tournament dashboard (branch `feat/ml-matchday`)

Status 2026-12-09: **not started**. The branch is `main` plus these instructions. Work moves to
the owner's Windows laptop (Asus F15: i7 11th gen, RTX 3050 laptop GPU 4 GB, 90 W / 60 W).

## Goal

Extend the Malayalam commentary in Shaiju Damodaran's voice from the auction to the whole live
tournament dashboard, then render every line on the Asus GPU and ship the clips.

## Owner decisions (already given)

- Shaiju Damodaran approved the use of his voice for this app (`docs/design/MALAYALAM_COMMENTARY.md`).
- 2026-12-08: the lines flagged in `docs/commentary/phrasebook-review.md` (religious sign-offs
  like "ആമീൻ", film and slang lines) are **approved: keep them**. Mark them approved in the sheet.
- 2026-12-08: go ahead with Malayalam for the new modules (draws, fixtures, match day, champions).
- Malayalam commentary stays off by default; the admin turns it on.
- Rendering happens on the Asus, not on the Mac (about 70 s a clip there).

## How the system works (read first)

- `docs/design/MALAYALAM_COMMENTARY.md`: consent scope, phrasebook rules, clip keys, parts,
  intensity levels, the 5-event no-repeat rule.
- Brain: `src/lib/commentary/*` (director, `phrasebook.ml.ts`, inventory, roster, runtime,
  `numbers.ml.ts`, review). Player: `src/lib/announcer/library/*` (clip library, manifest).
- Pipeline: `scripts/narration/*` (`inventory.ts`, `render_indicf5.py`, `sync.ts`,
  `colab.ipynb`, `README.md`, `DEMO.md`).
- Every line is pre-rendered with IndicF5 (zero-shot from reference clips of his voice) into Opus
  clips keyed by `clipKey(voice, ref, text)`; names are baked into whole lines; the big screen plays
  clips, never live text-to-speech; a missing clip means that line is skipped.
- The English narration for the new moments, which the Malayalam must mirror:
  `src/lib/announcer/{matchScript,matchNarration,useMatchNarration}.ts`, plus the draw / fixtures /
  champions hooks (`useDrawPickNarration`, `fixturesNarration`). Moments and events:
  `src/lib/matchday/contract.ts` (`MatchEventKind`, `NarrationMoment`),
  `docs/design/TOURNAMENT_FORMAT.md`, `docs/design/MATCHDAY.md`.

## Work to do

1. **Phrasebook for the new moments** (a match-day module next to `phrasebook.ml.ts`, same
   template, intensity and parts conventions), in his broadcast style with his English mixes
   ("ഗോൾ!", "വാട്ട് എ ഗോൾ!"):
   - Tournament: welcome to the draw, each group draw pick ("… ഗ്രൂപ്പ് എ-യിലേക്ക്!"), a forced pick,
     the draw done, fixtures out, a round starting, knockout draw picks and ties, semi-finals set,
     Road to the Final beats, champions, runners-up, third place.
   - Match, one set per `MatchEventKind` and status: kick-off, goal (scorer, assist), brace and
     hat-trick, equaliser, go-ahead, late winner, own goal, penalty scored or missed, yellow,
     second yellow, red, substitution, save, woodwork, chance, half time with the score, second
     half, full time with the result, extra time, shoot-out kick scored or missed, the winning kick.
   - Several variants per moment and intensity. Scores in Malayalam via `numbers.ml.ts`.
2. **Brain and runtime**: a Malayalam match-day director fed by the same moments and events as the
   English match narration; queue and priority rules like the auction (a goal cuts in over small
   events). When the admin turns Malayalam on, it covers the whole live dashboard. Unit tests: no
   repeats, the right line per event, names and scores resolve to inventory keys, a missing clip
   is skipped.
3. **Inventory**: extend `scripts/narration/inventory.ts` with the new lines over the tournament's
   teams, players, groups, rounds and plausible scores (up to 6 goals a side; use parts for scores
   if whole lines blow up). Target: at most ~4,000 clips for the SpaceBar roster. `--stats` prints
   counts per moment and the estimated render time (~5 s a clip on the RTX 3050, ~70 s on the Mac).
   Add `--export lines.json` for the Windows renderer.
4. **Review sheet**: add a "Match day" section to `docs/commentary/phrasebook-review.md` (each line
   with its English meaning) and mark the flagged lines approved. Add new phrases and their sources
   to `docs/commentary/shaiju-vocabulary.md`, without inventing sources. Show the owner the new lines
   to review **before** rendering them in his voice.
5. **Windows renderer**: `scripts/narration/windows/render.ps1` plus a README:
   - setup: check the driver with `nvidia-smi`; install `uv`, Python 3.11 and the CUDA PyTorch wheel
     that matches the driver (cu121 or cu124); install IndicF5 and its dependencies with
     versions pinned. The Mac run failed on "pyarrow requires NumPy 2.0", so pin numpy, pyarrow and
     datasets to versions that work together.
   - Hugging Face token (the `ai4bharat/IndicF5` model is gated; the owner's account has access).
   - Half precision on CUDA, one clip at a time (fits 4 GB).
   - `-Benchmark`: renders 20 clips and prints seconds per clip and the projected total.
   - Full run that resumes (skips keys already rendered), with progress and time left, ending in
     `clips.zip` (opus files plus `results.json`).
   - Make `render_indicf5.py` take `--device cuda`.
6. **Back on the Mac (or any machine)**: an import step (`sync.ts --import clips.zip` or
   documented equivalent) that checks the clips, uploads them to R2 (only on the owner's go) and
   builds the demo bundle.

## Render kit (not in git)

The reference recordings of his voice are never committed. The owner keeps them in a folder
`tourney-render-kit` (copied from the Mac's Desktop) and copies it to the Asus:
`ref_calm.wav`, `ref_rising.wav`, `ref_goal.wav`, `ref_peak1.wav`, `ref_peak2.wav`,
`refs.calm.json`, `refs.json` (reference text per level), `roster.spacebar-live.json`,
`roster.spacebar-test.json`, `roster.demo.json`, `spoken.spacebar-test.json` (Malayalam spellings
of names). Tournament id of the live roster: `dcaeae5e-0364-44ae-85c4-832ac2f17377`. The voice id
used so far: `shaiju-indicf5-calm-v1`.

## Estimates (RTX 3050 laptop, measured by `-Benchmark` before the full run)

| Set | Clips | Asus | Mac |
|---|---|---|---|
| Auction, new demo lines (from `feat/commentary-vocab`, already in `main`) | 335 | ~25–35 min | ~6½ h |
| Auction, full SpaceBar roster | ~1,350 | ~1½–2 h | ~26 h |
| New: draws, fixtures, Road to the Final, champions | ~200–300 | ~15–30 min | ~5 h |
| New: match commentary | ~1,500–2,000 | ~1½–3 h | ~35 h |
| Total | ~3,400–4,000 | ~3½–6 h | ~2½–3 days |

Clip library size: about 3–15 KB a clip (Opus mono 32 kbps), so roughly 20–50 MB in R2. The model
itself (IndicF5, 1.3 GB) only lives on the rendering machine.

## Rules

- Follow `CLAUDE.md`: no push to `main` without the owner's go; full test suite first.
- Never render a line the owner has not reviewed. No free-form text in his voice.
- Never commit the reference audio or rendered clips of his voice to git.
- Malayalam stays off by default.
