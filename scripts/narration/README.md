# Malayalam commentary clips

Pipeline for the pre-rendered commentary voice (docs/design/MALAYALAM_COMMENTARY.md, sections 3-4).
Every line the commentary brain may say is rendered once with IndicF5 from the owner's reference
recordings, stored in R2 under `narration/<tournamentId>/`, and played by the clip library on the
big screen (`src/lib/announcer/library/`).

| file | what |
|---|---|
| `inventory.ts` | the lines and their clip keys (`clipKey(voice, ref, text)`): the commentary brain's inventory (`src/lib/commentary`: phrasebook x roster), from the live tournament (API) or `--roster roster.json`, spelt with `--spoken` |
| `render_indicf5.py` | renders missing lines (`space`, `local` or `fake` backend), trims silence, normalises to about -16 LUFS, encodes Ogg Opus mono 48 kHz 32 kbps, writes `<key>.opus` + `results.json` |
| `sync.ts` | inventory, diff against the stored manifest, render, upload clips, upload the manifest |
| `colab.ipynb` | the renderer on a free Colab GPU, for when the Space quota is not enough |
| `demo-roster.ts`, `spoken.demo.json` | the offline demo's roster and Malayalam name spellings, for the demo bundle (`sync.ts --demo --bundle public/narration-demo`, see `DEMO.md`) |

## Inputs

The lines are the brain's inventory: every template of the reviewed phrasebook
(`src/lib/commentary/phrasebook.ml.ts`, review sheet `docs/commentary/phrasebook-review.md`) expanded
over the tournament's teams, players, organisations and price ladder (`buildRoster` +
`buildInventory`). About 1,100 clips for 8-9 teams and 60-70 players with prices to 1,000.

Roster: read from the API (`GET /api/tournaments/<id>/teams|players|auction-players`, settings from
`/api/tournament?slug=`), or offline from `--roster roster.json` (`{ teams, players, auctionPlayers?,
settings? }`, the API shapes).

`spoken.json` (`--spoken`): Malayalam spellings of the names (IndicF5 reads Malayalam script best).
Teams and players by id (or written name), organisations by the text before " · " in the player
notes. Team forms are without "Team" (the lines say "ടീം {team}"). The same map is written into the
manifest (`spoken`), so the big screen builds exactly the roster the clips were rendered for. A name
missing from it is rendered as written.

```json
{ "teams": { "<team id>": "കിരൺ" }, "players": { "<player id>": "ഫ്രാൻസിസ് ജ്യോതിസ്" }, "orgs": { "Cusat": "കുസാറ്റ്" } }
```

Check the size first: `node scripts/narration/inventory.ts --roster roster.json --spoken spoken.json --stats`
(or `--tournament <id> --api <origin>`). `--lines lines.json` (`[{ text, ref }]`) replaces the inventory
with hand-made test lines.

`refs.json`: one reference recording per energy level and its **exact** transcript (8-15 s, one
speaker, no music; WAV or a high-bitrate MP3). Paths are relative to `refs.json`. Keep the
recordings out of the repo (`.narration/` is git-ignored).

```json
{
  "calm":   { "audio": "refs/calm.wav",   "text": "<exact Malayalam transcript>" },
  "rising": { "audio": "refs/rising.wav", "text": "..." },
  "peak":   { "audio": "refs/peak.wav",   "text": "..." }
}
```

Voice id (`--voice`, default `shaiju-indicf5-v1`) is part of every clip key: bump it when the
references or the renderer change, so no old clip is reused.

## Auth

`sync.ts` talks to the Worker as a signed-in owner or co-admin of the tournament. Sign in in a
browser, open DevTools > Network, pick any `/api/...` request and copy its `Cookie` request header:

```sh
export TOURNEY_COOKIE='__Secure-tf.session_token=...; ...'   # never commit or paste it anywhere else
```

The script never prints it. The tournament id is in Settings (or `GET /api/tournament?slug=<slug>`).

## Run: hosted IndicF5 Space (default, nothing heavy on this machine)

Renders through the public `ai4bharat/IndicF5` Hugging Face Space (ZeroGPU) with `gradio_client`;
ffmpeg does trimming, loudness and Opus locally. Needs `uv` and `ffmpeg` (with libopus).

```sh
export UV_CACHE_DIR=$PWD/.narration/uv-cache        # keep the small gradio_client install in one place
export HF_TOKEN=hf_...                              # optional: a free HF account gets more ZeroGPU quota than anonymous
node scripts/narration/sync.ts --api https://tourney.samadmj4.workers.dev \
  --tournament <id> --spoken spoken.json --refs .narration/refs.json --renderer space
```

Space API (checked 2026-12-05 with `Client("ai4bharat/IndicF5").view_api()`): one endpoint,
`predict(text: str, ref_audio: filepath, ref_text: str, api_name="/synthesize_speech") -> filepath`
(a 24 kHz mono 16-bit WAV). One short line took about 13 s end to end (queue + GPU + transfer), so
about 730 lines is roughly 2.5 hours. ZeroGPU gives each caller a daily GPU-time quota (anonymous
smallest, a free account more, PRO most); when it runs out the Space answers with a quota error,
the renderer stops with exit code 3, and `sync.ts` uploads what was rendered. Run it again later
(or the next day) to continue: rendered lines are kept in `--out` and never rendered twice. For a
faster or unlimited run, use Colab (below) or duplicate the Space to your own account with paid
hardware and pass `--python` / set `INDICF5_SPACE=<you>/IndicF5`.

## Run: Colab (free GPU, the whole inventory in one go)

1. `node scripts/narration/sync.ts --tournament <id> --spoken spoken.json --refs .narration/refs.json --emit-jobs .narration/colab`
   writes `.narration/colab/jobs.json` (the lines not stored yet, not rendered in `--out`), copies
   `refs.json` with its recordings and `render_indicf5.py` next to it, and uploads nothing. Offline:
   add `--roster roster.json` (no cookie needed; then every line not rendered locally is a job).
2. Open `scripts/narration/colab.ipynb` in Colab (File > Upload notebook), Runtime > Change runtime
   type > T4 GPU.
3. Run the cells: it installs IndicF5 (`pip install git+https://github.com/ai4bharat/IndicF5.git`),
   asks you to upload `jobs.json`, `refs.json`, the reference recordings and `render_indicf5.py`,
   renders with `--backend local`, and downloads `clips.zip` (`<key>.opus` + `results.json`).
   The model is gated on Hugging Face: accept its terms on https://huggingface.co/ai4bharat/IndicF5
   and paste an HF token when the notebook asks.
4. Unzip into `.narration/<id>/` and upload: `node scripts/narration/sync.ts --tournament <id> --spoken spoken.json --renderer none`.

## Run: local model (a machine with a GPU and 16 GB+ RAM)

```sh
pip install git+https://github.com/ai4bharat/IndicF5.git soundfile numpy
node scripts/narration/sync.ts --tournament <id> --spoken spoken.json --refs refs.json --renderer local
```

Not on an 8 GB Mac: the model and torch need several GB of RAM and disk.

## Pipeline test without IndicF5

`--renderer fake` makes placeholder clips (macOS `say`, else a tone) through the same ffmpeg
post-processing and upload path. Use it against `npm run cf:dev` or a test Worker, never production.

## After a sync

Admin > Settings > "Malayalam commentary" shows the clip count, voice and render date, the switch
(off until the owner turns it on) and the stage credit. The big screen speaks Malayalam when the
switch is on and the screen asks for it (`?commentary=ml`, or the language choice stored in the
browser); missing clips are skipped, never spoken late or in English.

Options: `--prune` deletes stored clips the new manifest no longer lists; `--limit N` renders at
most N lines this run; `--out <dir>` (default `.narration/<tournament>`).

## Calm voice, offline bundle, upload from the admin (2026-12-05)

The owner chose the calm delivery for every line (the energy layer still rides playback rate and
room on top). `refs.calm.json` maps `calm`, `rising` and `peak` to the same calm reference, so the
manifest keeps its per-level labels and the client is unchanged. Render offline into a bundle and
upload it from Settings > Malayalam commentary > Upload clip library (the owner's own session; no
cookie is copied anywhere):

```bash
node scripts/narration/sync.ts --tournament <id> --roster roster.json --spoken spoken.json \
  --refs .narration/refs.calm.json --voice shaiju-indicf5-calm-v1 --renderer local \
  --out .narration/calm-<id> --bundle .narration/bundle-calm
```

Re-running renders only what is missing in `--out` and rewrites the bundle.
