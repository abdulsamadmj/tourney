/// <reference lib="webworker" />
/**
 * Kokoro-82M text-to-speech in a Web Worker (kokoro-js → transformers.js → onnxruntime-web), so
 * synthesis never blocks the UI or animations.
 *
 * - Device: WebGPU (fp32) when an adapter is available, else WASM (q8). A failed WebGPU load
 *   retries on WASM.
 * - The model (onnx-community/Kokoro-82M-v1.0-ONNX) loads from the Hugging Face CDN; the browser
 *   Cache API keeps it after the first load.
 * - One job at a time: "now" jobs (a line about to be spoken) before prefetch jobs. A prefetch
 *   list replaces the previous one (the auction moved on). Results are raw 24kHz mono PCM.
 */
import { KokoroTTS, env } from 'kokoro-js';
import type { WorkerIn, WorkerOut, Job } from './protocol';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

// onnxruntime-web's 21.6 MB wasm (and its .mjs glue) load from jsDelivr, pinned to the
// installed @huggingface/transformers version (vite.config.ts defines the URL and leaves
// the wasm out of dist/), so the static deployments stay small and under the 25 MiB
// per-file limit. transformers.js picks the same URL by default; this keeps it explicit.
env.wasmPaths = __ORT_WASM_BASE__;

// Hugging Face answers model requests whose Referer is a *.workers.dev page with a 404 and no
// CORS headers, which the browser reports as "Failed to fetch" (the deployed site broke while
// localhost worked). Model files need no referrer, so send none to Hugging Face hosts; every
// other request is untouched. Redirect hops inherit the policy.
const HF_HOST = /(^|\.)(huggingface\.co|hf\.co)$/i;
const baseFetch: typeof fetch = self.fetch.bind(self);
self.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  let host = '';
  try {
    host = new URL(input instanceof Request ? input.url : String(input), self.location.href).hostname;
  } catch {
    // not a URL we can parse: leave it alone
  }
  if (!HF_HOST.test(host)) return baseFetch(input, init);
  if (input instanceof Request) return baseFetch(new Request(input, { ...init, referrerPolicy: 'no-referrer' }));
  return baseFetch(input, { ...init, referrerPolicy: 'no-referrer' });
}) as typeof fetch;

type Tts = {
  generate(text: string, o: { voice: string; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }>;
};

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: WorkerOut, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

let tts: Tts | null = null;
let loading: Promise<void> | null = null;
let busy = false;
/** Key of the job being rendered (a request for it just waits for its result). */
let currentKey: string | null = null;
const now: Job[] = [];
let prefetch: Job[] = [];

async function hasWebGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

async function load(prefer: 'auto' | 'wasm') {
  const t0 = performance.now();
  const files = new Map<string, { loaded: number; total: number }>();
  let lastSent = 0;
  const progress_callback = (e: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (e.status !== 'progress' || !e.file || !e.total) return;
    files.set(e.file, { loaded: e.loaded ?? 0, total: e.total });
    const t = performance.now();
    if (t - lastSent < 120) return;
    lastSent = t;
    let l = 0;
    let tot = 0;
    files.forEach(f => {
      l += f.loaded;
      tot += f.total;
    });
    post({ t: 'progress', progress: tot ? l / tot : 0 });
  };
  const tryLoad = async (device: 'webgpu' | 'wasm') => {
    const dtype = device === 'webgpu' ? 'fp32' : 'q8';
    const m = await KokoroTTS.from_pretrained(MODEL_ID, { dtype, device, progress_callback });
    tts = m as unknown as Tts;
    post({ t: 'ready', device, dtype, loadMs: Math.round(performance.now() - t0) });
  };
  if (prefer === 'auto' && (await hasWebGpu())) {
    try {
      await tryLoad('webgpu');
      return;
    } catch (e) {
      post({ t: 'log', message: `WebGPU load failed, using WASM: ${(e as Error).message}` });
    }
  }
  await tryLoad('wasm');
}

async function pump() {
  if (busy || !tts) return;
  const job = now.shift() ?? prefetch.shift();
  if (!job) return;
  busy = true;
  currentKey = job.key;
  try {
    const t0 = performance.now();
    const out = await tts.generate(job.text, { voice: job.voice, speed: job.speed });
    const ms = Math.round(performance.now() - t0);
    const pcm = out.audio;
    post({ t: 'audio', key: job.key, pcm, sampleRate: out.sampling_rate, ms, prio: job.prio }, [pcm.buffer]);
  } catch (e) {
    post({ t: 'fail', key: job.key, message: (e as Error).message });
  } finally {
    busy = false;
    currentKey = null;
    // Yield between jobs so new "now" jobs and cancellations get in.
    setTimeout(pump, 0);
  }
}

ctx.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const m = ev.data;
  switch (m.t) {
    case 'load':
      if (!loading)
        loading = load(m.prefer)
          .then(() => void pump())
          .catch(e => post({ t: 'error', message: (e as Error).message }));
      break;
    case 'gen': {
      // Promote a queued prefetch job with the same key instead of rendering twice.
      prefetch = prefetch.filter(j => j.key !== m.job.key);
      if (m.job.key !== currentKey && !now.some(j => j.key === m.job.key)) now.push({ ...m.job, prio: 0 });
      void pump();
      break;
    }
    case 'prefetch':
      prefetch = m.jobs.filter(j => j.key !== currentKey && !now.some(n => n.key === j.key)).map(j => ({ ...j, prio: 1 }));
      void pump();
      break;
    case 'drop':
      for (let i = now.length - 1; i >= 0; i--) if (now[i].key === m.key) now.splice(i, 1);
      break;
  }
};
