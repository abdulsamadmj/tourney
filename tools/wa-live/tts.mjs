/**
 * The narrator's voice for the clips: Kokoro-82M (kokoro-js, the same model and default voice as the
 * big screen's neural narrator, src/lib/announcer/neural), run here on the CPU. The model (~90 MB,
 * q8) downloads from Hugging Face on first use and is cached. English only; never used for
 * Shaiju Damodaran's voice.
 */
import { writeFileSync } from 'node:fs';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
/** The big screen's default (src/lib/announcer/neural/protocol.ts DEFAULT_KOKORO_VOICE). */
export const DEFAULT_VOICE = 'am_fenrir';

let tts = null;
function model() {
  if (!tts)
    tts = import('kokoro-js').then(({ KokoroTTS }) => KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'cpu' })).catch(e => {
      tts = null;
      throw e;
    });
  return tts;
}

/** Load the model now (the first clip of a match should not wait for the download). */
export const warmUp = () => model().then(() => true, () => false);

/** Speak `text` into a WAV file. Returns its length in ms. */
export async function speak(text, file, o = {}) {
  const t = await model();
  const audio = await t.generate(text, { voice: o.voice || DEFAULT_VOICE, speed: o.speed ?? 1 });
  writeFileSync(file, Buffer.from(audio.toWav()));
  return Math.round((audio.audio.length / audio.sampling_rate) * 1000);
}
