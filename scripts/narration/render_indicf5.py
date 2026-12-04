#!/usr/bin/env python3
"""
Render commentary clips with IndicF5 (docs/design/MALAYALAM_COMMENTARY.md section 3-4).

Input:  --jobs jobs.json   [{"key": "<sha1>", "text": "...", "ref": "calm|rising|peak"}, ...]
        --refs refs.json   {"calm":   {"audio": "refs/calm.wav",   "text": "<exact Malayalam transcript>"},
                            "rising": {"audio": "refs/rising.wav", "text": "..."},
                            "peak":   {"audio": "refs/peak.wav",   "text": "..."}}
                           (audio paths are relative to refs.json)
Output: --out DIR          <key>.opus per line (Ogg Opus, mono, 48 kHz, ~32 kbps), trimmed and
                           loudness-normalised to about -16 LUFS, plus DIR/results.json:
                           {"<key>": {"file": "<key>.opus", "ms": 1830, "renderMs": 5120}, ...}

Backends (--backend):
  space  the hosted IndicF5 Space through gradio_client (default `ai4bharat/IndicF5`, ZeroGPU).
         Nothing heavy runs here: the Space returns a 24 kHz WAV, ffmpeg does the rest locally.
         `uv run --python 3.11 --with gradio_client python scripts/narration/render_indicf5.py --backend space ...`
         Set HF_TOKEN (a free Hugging Face account) for a bigger ZeroGPU quota than anonymous use.
  local  the model in this Python process (transformers, trust_remote_code), per the model card.
         For a GPU machine or Colab (see scripts/narration/README.md); not for an 8 GB Mac.
  mlx    IndicF5 on Apple Silicon (MLX, no PyTorch): see MlxBackend. Weights: the ungated MIT copy.
  fake   a placeholder voice (macOS `say`, else a tone) to test the pipeline end to end.

Lines already rendered in --out (the .opus exists and is in results.json) are skipped, so a run
that stops (quota, Ctrl-C) resumes where it left off. results.json is written after every clip.
Needs ffmpeg with libopus on PATH.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

REFS = ("calm", "rising", "peak")


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def run(cmd):
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if p.returncode != 0:
        raise RuntimeError("%s failed: %s" % (cmd[0], p.stderr.strip()[-600:]))
    return p.stdout


def probe_ms(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path])
    return int(round(float(out.strip()) * 1000))


def postprocess(wav, dest, lufs, bitrate):
    """Trim leading / trailing silence (keeps 25 ms, threshold ~ -38 dBFS like trimSilence),
    normalise loudness (EBU R128 loudnorm, two passes: measure, then a linear gain to `lufs`),
    encode Ogg Opus mono 48 kHz."""
    trim = "silenceremove=start_periods=1:start_threshold=-38dB:start_silence=0.025:detection=peak"
    base = ",".join([trim, "areverse", trim, "areverse"])
    target = "I=%s:TP=-1.5:LRA=11" % lufs
    p = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-i", wav, "-af", "%s,loudnorm=%s:print_format=json" % (base, target),
                        "-f", "null", "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    norm = "loudnorm=%s" % target
    try:
        m = json.loads(p.stderr[p.stderr.rindex("{"):p.stderr.rindex("}") + 1])
        if float(m["input_i"]) > -70:
            norm += (":measured_I=%s:measured_TP=%s:measured_LRA=%s:measured_thresh=%s:offset=%s:linear=true"
                     % (m["input_i"], m["input_tp"], m["input_lra"], m["input_thresh"], m["target_offset"]))
    except (ValueError, KeyError):
        pass  # single-pass (dynamic) normalisation
    tmp = dest + ".part.opus"
    run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", wav, "-af", "%s,%s" % (base, norm), "-ac", "1", "-ar", "48000",
         "-c:a", "libopus", "-b:a", bitrate, "-vbr", "on", "-application", "audio", "-map_metadata", "-1", "-f", "ogg", tmp])
    os.replace(tmp, dest)
    return probe_ms(dest)


# ----------------------------------------------------------------------------- backends

class SpaceBackend:
    """IndicF5 on a Hugging Face Space: predict(text, ref_audio, ref_text, api_name="/synthesize_speech") -> wav path."""

    def __init__(self, space, refs):
        from gradio_client import Client, handle_file  # noqa: imported lazily (only this backend needs it)
        self.handle_file = handle_file
        token = os.environ.get("HF_TOKEN") or None
        self.client = Client(space, hf_token=token, verbose=False) if token else Client(space, verbose=False)
        self.refs = refs

    def render(self, text, ref, wav_out):
        r = self.refs[ref]
        attempt = 0
        while True:
            attempt += 1
            try:
                out = self.client.predict(text=text, ref_audio=self.handle_file(r["audio"]), ref_text=r["text"],
                                          api_name="/synthesize_speech")
                shutil.copy(out, wav_out)
                try:
                    os.remove(out)
                except OSError:
                    pass
                return
            except Exception as e:  # gradio AppError on quota / queue errors
                msg = str(e)
                if "quota" in msg.lower():
                    raise QuotaExceeded(msg)
                if attempt >= 3:
                    raise
                log("  space error (%s), retrying in %ds" % (msg[:160], 5 * attempt))
                time.sleep(5 * attempt)


class LocalBackend:
    """IndicF5 in-process (model card: AutoModel.from_pretrained("ai4bharat/IndicF5", trust_remote_code=True))."""

    def __init__(self, refs):
        import numpy as np
        import soundfile as sf
        from transformers import AutoModel
        self.np, self.sf = np, sf
        self.model = AutoModel.from_pretrained("ai4bharat/IndicF5", trust_remote_code=True)
        self.refs = refs

    def render(self, text, ref, wav_out):
        r = self.refs[ref]
        audio = self.model(text, ref_audio_path=r["audio"], ref_text=r["text"])
        np = self.np
        if audio.dtype == np.int16:
            audio = audio.astype(np.float32) / 32768.0
        self.sf.write(wav_out, np.array(audio, dtype=np.float32), samplerate=24000)


class MlxBackend:
    """IndicF5 on Apple Silicon via MLX (yogenghodke/indic-f5-mlx, MIT): no PyTorch, runs on the
    Mac's GPU. Weights from INDICF5_REPO (default: the ungated MIT copy AbhishekDelMundu/IndicF5;
    ai4bharat/IndicF5 itself needs a Hugging Face login). Steps: INDICF5_STEPS (default 32).
    Needs: pip install mlx f5-tts-mlx vocos-mlx soundfile numpy huggingface_hub, and the
    indic_f5_mlx package on PYTHONPATH (from huggingface.co/yogenghodke/indic-f5-mlx)."""

    def __init__(self, refs):
        import soundfile as sf
        from indic_f5_mlx import load_indicf5, generate
        self.sf, self.generate = sf, generate
        repo = os.environ.get("INDICF5_REPO", "AbhishekDelMundu/IndicF5")
        self.steps = int(os.environ.get("INDICF5_STEPS", "32"))
        self.model, _ = load_indicf5(repo_id=repo)
        self.refs = refs

    def render(self, text, ref, wav_out):
        r = self.refs[ref]
        audio = self.generate(self.model, ref_audio_path=r["audio"], ref_text=r["text"], text=text, steps=self.steps)
        self.sf.write(wav_out, audio, 24000)


class FakeBackend:
    """Placeholder voice: macOS `say` (English voice reading the line's key), else a short tone.
    Length grows with the text, so durations look like real lines."""

    def __init__(self, refs):
        self.say = shutil.which("say")
        self.pitch = {"calm": 220, "rising": 330, "peak": 440}

    def render(self, text, ref, wav_out):
        secs = min(4.0, 0.6 + 0.045 * len(text))
        if self.say:
            aiff = wav_out + ".aiff"
            words = "%s, %s." % (ref, " ".join(text.split()[:3]))
            run([self.say, "-r", "210", "-o", aiff, words])
            run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", aiff, "-ar", "24000", "-ac", "1", wav_out])
            os.remove(aiff)
        else:
            run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                 "sine=frequency=%d:duration=%.2f:sample_rate=24000" % (self.pitch[ref], secs), wav_out])


class QuotaExceeded(Exception):
    pass


# ----------------------------------------------------------------------------- main

def load_refs(path, backend):
    if backend == "fake" and not path:
        return {r: {"audio": "", "text": ""} for r in REFS}
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    base = os.path.dirname(os.path.abspath(path))
    refs = {}
    for r in REFS:
        e = raw.get(r)
        if not e:
            continue
        audio = e["audio"] if os.path.isabs(e["audio"]) else os.path.join(base, e["audio"])
        if backend != "fake" and not os.path.exists(audio):
            raise SystemExit("refs.json: %s audio not found: %s" % (r, audio))
        if backend != "fake" and not e.get("text", "").strip():
            raise SystemExit("refs.json: %s needs the exact transcript of its audio" % r)
        refs[r] = {"audio": audio, "text": e.get("text", "")}
    return refs


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--jobs", required=True)
    ap.add_argument("--refs")
    ap.add_argument("--out", required=True)
    ap.add_argument("--backend", choices=("space", "local", "mlx", "fake"), default="space")
    ap.add_argument("--space", default=os.environ.get("INDICF5_SPACE", "ai4bharat/IndicF5"))
    ap.add_argument("--lufs", default="-16")
    ap.add_argument("--bitrate", default="32k")
    ap.add_argument("--limit", type=int, default=0, help="render at most N lines this run (0 = all)")
    a = ap.parse_args()

    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise SystemExit("ffmpeg and ffprobe are required (with libopus)")
    if a.backend != "fake" and not a.refs:
        raise SystemExit("--refs refs.json is required for the %s backend" % a.backend)
    with open(a.jobs, encoding="utf-8") as f:
        jobs = json.load(f)
    refs = load_refs(a.refs, a.backend)
    os.makedirs(a.out, exist_ok=True)
    results_path = os.path.join(a.out, "results.json")
    results = {}
    if os.path.exists(results_path):
        with open(results_path, encoding="utf-8") as f:
            results = json.load(f)

    todo = [j for j in jobs if not (j["key"] in results and os.path.exists(os.path.join(a.out, results[j["key"]]["file"])))]
    missing_refs = sorted({j["ref"] for j in todo if j["ref"] not in refs})
    if missing_refs:
        raise SystemExit("refs.json has no reference for: %s" % ", ".join(missing_refs))
    if a.limit:
        todo = todo[: a.limit]
    log("%d line(s) to render, %d already done (%s backend)" % (len(todo), len(jobs) - len(todo), a.backend))
    if not todo:
        return

    if a.backend == "space":
        # Keep gradio's downloads out of the system temp dir.
        os.environ.setdefault("GRADIO_TEMP_DIR", os.path.join(a.out, ".gradio"))
        backend = SpaceBackend(a.space, refs)
    elif a.backend == "local":
        backend = LocalBackend(refs)
    elif a.backend == "mlx":
        backend = MlxBackend(refs)
    else:
        backend = FakeBackend(refs)

    work = tempfile.mkdtemp(prefix="indicf5-")
    done = failed = 0
    try:
        for i, j in enumerate(todo, 1):
            wav = os.path.join(work, j["key"] + ".wav")
            t0 = time.time()
            try:
                backend.render(j["text"], j["ref"], wav)
                render_ms = int((time.time() - t0) * 1000)
                name = j["key"] + ".opus"
                ms = postprocess(wav, os.path.join(a.out, name), a.lufs, a.bitrate)
                results[j["key"]] = {"file": name, "ms": ms, "renderMs": render_ms}
                with open(results_path + ".tmp", "w", encoding="utf-8") as f:
                    json.dump(results, f, ensure_ascii=False, indent=1)
                os.replace(results_path + ".tmp", results_path)
                done += 1
                log("[%d/%d] %s %s %d ms (render %d ms)" % (i, len(todo), j["ref"], j["key"][:10], ms, render_ms))
            except QuotaExceeded as e:
                log("GPU quota exhausted on the Space: %s" % str(e)[:300])
                log("Rendered %d this run; run again later (or with HF_TOKEN / on Colab) to continue." % done)
                sys.exit(3)
            except Exception as e:
                failed += 1
                log("[%d/%d] FAILED %s: %s" % (i, len(todo), j["key"][:10], str(e)[:300]))
            finally:
                if os.path.exists(wav):
                    os.remove(wav)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        shutil.rmtree(os.path.join(a.out, ".gradio"), ignore_errors=True)
    log("done: %d rendered, %d failed" % (done, failed))
    if failed:
        sys.exit(4)


if __name__ == "__main__":
    main()
