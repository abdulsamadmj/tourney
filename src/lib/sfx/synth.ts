/**
 * Synthesis toolkit for SFX packs. Every function is fire-and-forget and silently no-ops when
 * sound is off, locked (no gesture yet) or the voice cap is hit, so packs never need to check.
 *
 * Times are in seconds; `at` is an offset from "now". Envelope: attack `a` → peak `gain`,
 * decay `d` → `s * gain` (sustain level), held for `hold`, release `r` to silence.
 */
import { sfxEngine, type SfxOut } from './engine';

export interface Envelope {
  /** Attack (s). Default 0.004. */
  a?: number;
  /** Decay (s) to the sustain level. Default 0.12. */
  d?: number;
  /** Sustain level as a fraction of `gain` (0..1). Default 0. */
  s?: number;
  /** Sustain hold time (s). Default 0. */
  hold?: number;
  /** Release (s). Default 0.05. */
  r?: number;
}

export interface FilterSpec {
  type: BiquadFilterType;
  f: number;
  /** Sweep the cutoff to this value over the voice. */
  to?: number;
  q?: number;
}

export interface VoiceCommon extends Envelope {
  /** Start offset from now (s). */
  at?: number;
  /** Peak gain (0..1). Default 0.2. */
  gain?: number;
  /** Stereo position -1..1. */
  pan?: number;
  /** Reverb send amount 0..1. */
  verb?: number;
  filter?: FilterSpec;
}

export interface ToneOpts extends VoiceCommon {
  /** Frequency (Hz). */
  f: number;
  /** Pitch sweep target (Hz), reached after `glide` seconds (exponential). */
  to?: number;
  /** Sweep duration (s). Default: the whole voice. */
  glide?: number;
  type?: OscillatorType;
  /** Cents. */
  detune?: number;
}

export interface NoiseOpts extends VoiceCommon {
  /** Playback rate of the noise buffer (lower = darker grain). Default 1. */
  rate?: number;
}

export interface FmOpts extends ToneOpts {
  /** Modulator frequency = f × ratio. Default 2. */
  ratio?: number;
  /** Modulation index (depth in multiples of the modulator frequency). Default 2. */
  index?: number;
  /** Index at the end of the voice (bell-like decay of brightness). Default index × 0.15. */
  indexTo?: number;
}

export interface ChordOpts extends Omit<ToneOpts, 'f' | 'to'> {
  /** Strum: seconds between notes. Default 0.008. */
  strum?: number;
  /** Detune spread in cents applied alternately (+/-) for width. Default 7. */
  spread?: number;
}

const EPS = 0.0001;

function envTimes(o: Envelope) {
  const a = Math.max(0.001, o.a ?? 0.004);
  const d = Math.max(0.005, o.d ?? 0.12);
  const s = Math.min(1, Math.max(0, o.s ?? 0));
  const hold = Math.max(0, o.hold ?? 0);
  const r = Math.max(0.01, o.r ?? 0.05);
  return { a, d, s, hold, r, total: a + d + hold + r };
}

/** Apply an ADSR envelope to a gain param starting at t0; returns the end time. */
function applyEnv(p: AudioParam, t0: number, peak: number, o: Envelope): number {
  const { a, d, s, hold, r } = envTimes(o);
  const sus = Math.max(EPS, peak * s);
  p.setValueAtTime(EPS, t0);
  p.linearRampToValueAtTime(Math.max(EPS, peak), t0 + a);
  p.exponentialRampToValueAtTime(sus, t0 + a + d);
  if (hold > 0) p.setValueAtTime(sus, t0 + a + d + hold);
  const end = t0 + a + d + hold + r;
  p.exponentialRampToValueAtTime(EPS, end);
  return end;
}

/** Build the per-voice output chain: [filter] → amp → [pan] → dry (+ verb send). Returns the input node and amp. */
function chain(out: SfxOut, o: VoiceCommon, t0: number, dur: number) {
  const { ctx } = out;
  const amp = ctx.createGain();
  amp.gain.value = 0;
  let head: AudioNode = amp;
  let filter: BiquadFilterNode | null = null;
  if (o.filter) {
    filter = ctx.createBiquadFilter();
    filter.type = o.filter.type;
    filter.frequency.setValueAtTime(o.filter.f, t0);
    if (o.filter.to) filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.filter.to), t0 + dur);
    if (o.filter.q != null) filter.Q.value = o.filter.q;
    filter.connect(amp);
    head = filter;
  }
  let tail: AudioNode = amp;
  if (o.pan && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, o.pan));
    amp.connect(p);
    tail = p;
  }
  tail.connect(out.dry);
  if (o.verb && o.verb > 0) {
    const send = ctx.createGain();
    send.gain.value = Math.min(1, o.verb);
    tail.connect(send);
    send.connect(out.verb);
  }
  return { input: head, amp };
}

function begin(o: VoiceCommon): { out: SfxOut; t0: number } | null {
  const engine = sfxEngine();
  const out = engine.output();
  if (!out) return null;
  const t0 = out.ctx.currentTime + 0.005 + Math.max(0, o.at ?? 0);
  return { out, t0 };
}

/** Oscillator voice with ADSR, optional pitch sweep and filter. */
export function tone(o: ToneOpts): void {
  const b = begin(o);
  if (!b) return;
  const { out, t0 } = b;
  const { total } = envTimes(o);
  try {
    const osc = out.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t0 + (o.glide ?? total));
    if (o.detune) osc.detune.value = o.detune;
    const { input, amp } = chain(out, o, t0, total);
    osc.connect(input);
    const end = applyEnv(amp.gain, t0, o.gain ?? 0.2, o);
    osc.start(t0);
    osc.stop(end + 0.02);
    sfxEngine().track(osc, amp);
    sfxEngine().voiceStarted(end - out.ctx.currentTime);
  } catch {
    /* ignore */
  }
}

/** Filtered white-noise burst (use a bandpass/highpass/lowpass `filter` to shape it). */
export function noise(o: NoiseOpts): void {
  const b = begin(o);
  if (!b) return;
  const { out, t0 } = b;
  const { total } = envTimes(o);
  try {
    const src = out.ctx.createBufferSource();
    src.buffer = out.noise;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 1;
    const { input, amp } = chain(out, o, t0, total);
    src.connect(input);
    const end = applyEnv(amp.gain, t0, o.gain ?? 0.2, o);
    src.start(t0, Math.random() * 1.5);
    src.stop(end + 0.02);
    sfxEngine().track(src, amp);
    sfxEngine().voiceStarted(end - out.ctx.currentTime);
  } catch {
    /* ignore */
  }
}

/** Two-operator FM voice (bells, metallic plucks, glassy chimes). */
export function fm(o: FmOpts): void {
  const b = begin(o);
  if (!b) return;
  const { out, t0 } = b;
  const { total } = envTimes(o);
  try {
    const { ctx } = out;
    const car = ctx.createOscillator();
    car.type = o.type ?? 'sine';
    car.frequency.setValueAtTime(o.f, t0);
    if (o.to) car.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t0 + (o.glide ?? total));
    const mod = ctx.createOscillator();
    const mf = o.f * (o.ratio ?? 2);
    mod.frequency.setValueAtTime(mf, t0);
    const depth = ctx.createGain();
    const idx = o.index ?? 2;
    depth.gain.setValueAtTime(mf * idx, t0);
    depth.gain.exponentialRampToValueAtTime(Math.max(1, mf * (o.indexTo ?? idx * 0.15)), t0 + total);
    mod.connect(depth);
    depth.connect(car.frequency);
    const { input, amp } = chain(out, o, t0, total);
    car.connect(input);
    const end = applyEnv(amp.gain, t0, o.gain ?? 0.15, o);
    car.start(t0);
    mod.start(t0);
    car.stop(end + 0.02);
    mod.stop(end + 0.02);
    sfxEngine().track(car, amp);
    sfxEngine().voiceStarted(end - ctx.currentTime);
  } catch {
    /* ignore */
  }
}

/** Several tones at once with a slight strum and detune spread (wide, not 8-bit). */
export function chord(freqs: number[], o: ChordOpts = {}): void {
  const strum = o.strum ?? 0.008;
  const spread = o.spread ?? 7;
  const per = (o.gain ?? 0.2) / Math.sqrt(Math.max(1, freqs.length));
  freqs.forEach((f, i) => {
    tone({ ...o, f, gain: per, at: (o.at ?? 0) + i * strum, detune: (o.detune ?? 0) + (i % 2 ? spread : -spread), pan: (o.pan ?? 0) + (i - (freqs.length - 1) / 2) * 0.12 });
  });
}

/* ------------------------------------------------------------------------------------------
   Recorded samples (optional): fetched once, decoded once per context, cached by URL.
   ------------------------------------------------------------------------------------------ */

export interface SampleOpts {
  /** Start offset from now (s). */
  at?: number;
  /** Peak gain (0..1). Default 0.8. */
  gain?: number;
  /** Playback rate (pitch and speed). Default 1. */
  rate?: number;
  /** Stereo position -1..1. */
  pan?: number;
  /** Reverb send amount 0..1. */
  verb?: number;
  /** Start this far into the file (s). */
  offset?: number;
  /** Play at most this long (s), with a short fade at the end. */
  duration?: number;
  filter?: FilterSpec;
}

const sampleBytes = new Map<string, Promise<ArrayBuffer | null>>();
const sampleBuffers = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();

function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  let p = sampleBytes.get(url);
  if (!p) {
    p = fetch(url)
      .then(r => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null);
    sampleBytes.set(url, p);
  }
  return p;
}

function decoded(ctx: BaseAudioContext, url: string): Promise<AudioBuffer | null> {
  let m = sampleBuffers.get(ctx);
  if (!m) {
    m = new Map();
    sampleBuffers.set(ctx, m);
  }
  let p = m.get(url);
  if (!p) {
    p = fetchBytes(url).then(bytes => (bytes ? ctx.decodeAudioData(bytes.slice(0)).catch(() => null) : null));
    m.set(url, p);
  }
  return p;
}

/**
 * Warm the cache: fetch now (no gesture needed); decode as soon as an AudioContext exists.
 * Call when an experience that uses samples mounts.
 */
export function preloadSamples(urls: string[]): void {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  urls.forEach(u => void fetchBytes(u));
  const ctx = sfxEngine().context();
  if (ctx) urls.forEach(u => void decoded(ctx, u));
}

/**
 * Play a recorded sample (mp3 / ogg / wav URL). Fire-and-forget like the synth voices: no-ops
 * when sound is off or locked, respects volume and the voice cap, and is cut by
 * `stopAllScheduled()`. If the file is still decoding, it starts late with the right offset
 * (or is dropped if it would be more than half over).
 */
export function sample(url: string, o: SampleOpts = {}): void {
  const b = begin(o);
  if (!b) return;
  const { out, t0 } = b;
  void decoded(out.ctx, url).then(buf => {
    if (!buf) return;
    try {
      const ctx = out.ctx;
      const rate = o.rate ?? 1;
      const offset0 = Math.max(0, o.offset ?? 0);
      const full = (buf.duration - offset0) / rate;
      const dur = Math.max(0.01, Math.min(full, o.duration ?? full));
      const late = Math.max(0, ctx.currentTime + 0.005 - t0);
      if (late > dur * 0.5) return;
      const start = t0 + late;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const { input, amp } = chain(out, o, start, dur - late);
      src.connect(input);
      const g = o.gain ?? 0.8;
      amp.gain.setValueAtTime(g, start);
      const end = t0 + dur;
      if (o.duration != null && o.duration < full) {
        amp.gain.setValueAtTime(g, Math.max(start, end - 0.04));
        amp.gain.linearRampToValueAtTime(0, end);
      }
      src.start(start, offset0 + late * rate);
      src.stop(end + 0.02);
      sfxEngine().track(src, amp);
      sfxEngine().voiceStarted(end - ctx.currentTime);
    } catch {
      /* ignore */
    }
  });
}

/** Stop (with a short fade) every playing or scheduled sound, e.g. when a ceremony is skipped. */
export const stopAllScheduled = (fadeSec?: number) => sfxEngine().stopAllScheduled(fadeSec);

/** MIDI note number → Hz. */
export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Semitone ratio helper: `semi(f, 7)` = a fifth above f. */
export const semi = (f: number, n: number) => f * Math.pow(2, n / 12);

/** True when sounds would currently be heard (packs may skip expensive work otherwise). */
export const audible = () => sfxEngine().audible();
