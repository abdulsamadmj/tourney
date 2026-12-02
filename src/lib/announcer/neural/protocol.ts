/** Messages between the narrator and the Kokoro worker (types only). */

export interface Job {
  /** Cache key (voice|speed|text). */
  key: string;
  text: string;
  voice: string;
  speed: number;
  /** 0 = needed now, 1 = prefetch. */
  prio: 0 | 1;
}

export type WorkerIn =
  | { t: 'load'; prefer: 'auto' | 'wasm' }
  | { t: 'gen'; job: Job }
  | { t: 'prefetch'; jobs: Job[] }
  | { t: 'drop'; key: string };

export type WorkerOut =
  | { t: 'progress'; progress: number }
  | { t: 'ready'; device: 'webgpu' | 'wasm'; dtype: string; loadMs: number }
  | { t: 'error'; message: string }
  | { t: 'log'; message: string }
  | { t: 'audio'; key: string; pcm: Float32Array; sampleRate: number; ms: number; prio: 0 | 1 }
  | { t: 'fail'; key: string; message: string };

/** Kokoro voices offered in the UI (bold male candidates first). */
export const KOKORO_VOICES: Array<{ id: string; label: string }> = [
  { id: 'am_fenrir', label: 'Fenrir (US)' },
  { id: 'bm_george', label: 'George (UK)' },
  { id: 'am_michael', label: 'Michael (US)' },
  { id: 'am_onyx', label: 'Onyx (US)' },
  { id: 'bm_lewis', label: 'Lewis (UK)' },
  { id: 'am_adam', label: 'Adam (US)' },
  { id: 'am_puck', label: 'Puck (US)' },
  { id: 'bm_fable', label: 'Fable (UK)' },
];

/** Default neural voice (chosen by audition; see the narrator README section). */
export const DEFAULT_KOKORO_VOICE = 'am_fenrir';
