/**
 * Neural narrator client (lazy chunk, loaded only when the narrator is on): owns the Kokoro
 * worker, an LRU of rendered AudioBuffers, idle-time prefetch, and playback through the shared
 * sfx AudioContext with an "auction hall" chain (presence EQ, light compression, short room;
 * ../hall.ts, shared with the commentary clip library).
 */
import { joinBuffers, playBuffer, setHall, trimSilence } from '../hall';
import type { Job, WorkerIn, WorkerOut } from './protocol';

export { trimSilence };

export interface NeuralStatus {
  state: 'loading' | 'ready' | 'error';
  /** Model download progress 0..1. */
  progress: number;
  device: 'webgpu' | 'wasm' | null;
  dtype: string | null;
  loadMs: number | null;
  /** WASM synthesis slower than 1.5x realtime: bids fall back to the browser voice. */
  weak: boolean;
  error: string | null;
}

export interface NeuralStats {
  loadMs: number | null;
  device: string | null;
  /** Per rendered clip: synthesis ms, audio ms, priority. */
  synth: Array<{ ms: number; audioMs: number; prio: 0 | 1; text: string }>;
  hits: number;
  misses: number;
  prefetchQueued: number;
}

const LRU_MAX = 480;
/** Synthesis slower than this fraction of realtime marks the device as slow. */
const SLOW_RTF = 0.6;
const keyOf = (voice: string, speed: number, text: string) => `${voice}|${speed.toFixed(2)}|${text}`;

export interface KokoroClient {
  readonly status: NeuralStatus;
  readonly stats: NeuralStats;
  voice: string;
  /** Rendered clip if cached (counts a hit / miss when `count`). */
  get(text: string, speed: number, count?: boolean): AudioBuffer | null;
  /** Render now (highest priority); resolves with the clip, rejects on failure. */
  request(text: string, speed: number): Promise<AudioBuffer>;
  /** Replace the idle-time prefetch list (most likely first). */
  prefetch(lines: Array<{ text: string; speed: number }>): void;
  /** Drop a "now" render that is no longer needed (skipped / cut line). */
  drop(text: string, speed: number): void;
  /** Join clip parts into one buffer with a short breath between them (default 60ms). */
  join(bufs: AudioBuffer[], gapSec?: number): AudioBuffer;
  /**
   * Play through the hall chain; returns a stop function. `onEnd` fires once. `rate` is the
   * playback rate (intensity tempo, 1 = as rendered); a clip keeps the rate it started with.
   */
  play(buf: AudioBuffer, onEnd: () => void, volume: number, rate?: number): (() => void) | null;
  /** Hall "lean in": presence EQ gain (dB) and room send, ramped (time constant 0.25s). */
  setHall(h: { presenceDb: number; wet: number }): void;
  /** Synthesise directly (dev audition hook): raw PCM. */
  render(text: string, voice: string, speed: number): Promise<{ pcm: Float32Array; sampleRate: number; ms: number }>;
  dispose(): void;
}

export function createKokoroClient(opts: { voice: string; onStatus: (s: NeuralStatus) => void; prefer?: 'auto' | 'wasm' }): KokoroClient {
  const worker = new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module', name: 'kokoro-tts' });
  const send = (m: WorkerIn) => worker.postMessage(m);
  const status: NeuralStatus = { state: 'loading', progress: 0, device: null, dtype: null, loadMs: null, weak: false, error: null };
  const stats: NeuralStats = { loadMs: null, device: null, synth: [], hits: 0, misses: 0, prefetchQueued: 0 };
  const cache = new Map<string, AudioBuffer>();
  const waiters = new Map<string, Array<{ ok: (b: AudioBuffer) => void; ko: (e: Error) => void }>>();
  const rawWaiters = new Map<string, (r: { pcm: Float32Array; sampleRate: number; ms: number }) => void>();
  const emit = () => opts.onStatus({ ...status });

  const put = (k: string, b: AudioBuffer) => {
    cache.delete(k);
    cache.set(k, b);
    while (cache.size > LRU_MAX) cache.delete(cache.keys().next().value as string);
  };

  worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
    const m = ev.data;
    switch (m.t) {
      case 'progress':
        status.progress = m.progress;
        emit();
        break;
      case 'ready':
        Object.assign(status, { state: 'ready', progress: 1, device: m.device, dtype: m.dtype, loadMs: m.loadMs });
        stats.loadMs = m.loadMs;
        stats.device = `${m.device}/${m.dtype}`;
        emit();
        break;
      case 'error':
        Object.assign(status, { state: 'error', error: m.message });
        emit();
        waiters.forEach(ws => ws.forEach(w => w.ko(new Error(m.message))));
        waiters.clear();
        break;
      case 'log':
        if (import.meta.env?.DEV) console.info('[narrator]', m.message);
        break;
      case 'audio': {
        const audioMs = (m.pcm.length / m.sampleRate) * 1000;
        const text = m.key.split('|').slice(2).join('|');
        stats.synth.push({ ms: m.ms, audioMs: Math.round(audioMs), prio: m.prio, text });
        if (stats.synth.length > 400) stats.synth.splice(0, 100);
        // Slow device: WASM slower than 1.5x realtime, or any device slower than 0.6x realtime
        // (bids land ~1s apart and each needs fresh clips): bids are then called by price only.
        if (!status.weak) {
          const recent = stats.synth.slice(-5);
          const rtf = recent.reduce((a, s) => a + s.ms / Math.max(1, s.audioMs), 0) / recent.length;
          if (recent.length >= 3 && (rtf > SLOW_RTF || (status.device === 'wasm' && rtf > 1.5))) {
            status.weak = true;
            emit();
          }
        }
        const raw = rawWaiters.get(m.key);
        if (raw) {
          rawWaiters.delete(m.key);
          raw({ pcm: m.pcm, sampleRate: m.sampleRate, ms: m.ms });
          break;
        }
        const pcm = trimSilence(m.pcm, m.sampleRate);
        const buf = new AudioBuffer({ length: Math.max(1, pcm.length), sampleRate: m.sampleRate, numberOfChannels: 1 });
        buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
        put(m.key, buf);
        waiters.get(m.key)?.forEach(w => w.ok(buf));
        waiters.delete(m.key);
        break;
      }
      case 'fail':
        waiters.get(m.key)?.forEach(w => w.ko(new Error(m.message)));
        waiters.delete(m.key);
        break;
    }
  };
  worker.onerror = e => {
    Object.assign(status, { state: 'error', error: e.message || 'worker failed' });
    emit();
  };
  send({ t: 'load', prefer: opts.prefer ?? 'auto' });

  const client: KokoroClient = {
    status,
    stats,
    voice: opts.voice,

    get(text, speed, count = false) {
      const k = keyOf(client.voice, speed, text);
      const b = cache.get(k) ?? null;
      if (b) put(k, b);
      if (count) b ? stats.hits++ : stats.misses++;
      return b;
    },

    request(text, speed) {
      const k = keyOf(client.voice, speed, text);
      const hit = cache.get(k);
      if (hit) return Promise.resolve(hit);
      return new Promise<AudioBuffer>((ok, ko) => {
        const list = waiters.get(k) ?? [];
        list.push({ ok, ko });
        waiters.set(k, list);
        const job: Job = { key: k, text, voice: client.voice, speed, prio: 0 };
        send({ t: 'gen', job });
      });
    },

    prefetch(lines) {
      const jobs: Job[] = [];
      for (const l of lines) {
        const k = keyOf(client.voice, l.speed, l.text);
        if (cache.has(k) || waiters.has(k)) continue;
        jobs.push({ key: k, text: l.text, voice: client.voice, speed: l.speed, prio: 1 });
      }
      stats.prefetchQueued += jobs.length;
      send({ t: 'prefetch', jobs });
    },

    drop(text, speed) {
      const k = keyOf(client.voice, speed, text);
      if (cache.has(k)) return;
      send({ t: 'drop', key: k });
      waiters.get(k)?.forEach(w => w.ko(new Error('dropped')));
      waiters.delete(k);
    },

    join(bufs, gapSec) {
      return joinBuffers(bufs, gapSec);
    },

    setHall(h) {
      setHall(h);
    },

    play(buf, onEnd, volume, rate = 1) {
      return playBuffer(buf, onEnd, volume, rate);
    },

    render(text, voice, speed) {
      const k = `raw:${voice}|${speed.toFixed(2)}|${text}|${Math.random()}`;
      return new Promise(ok => {
        rawWaiters.set(k, ok);
        send({ t: 'gen', job: { key: k, text, voice, speed, prio: 0 } });
      });
    },

    dispose() {
      worker.terminate();
      cache.clear();
    },
  };
  return client;
}
