/**
 * A small synth kit for scored music (a reveal's beat-synced score), on any BaseAudioContext: the
 * live one (through the SFX engine, see scorePlayer.ts) or an OfflineAudioContext (to render the
 * score to a file). Unlike synth.ts, every voice takes an absolute context time, so notes are
 * scheduled ahead on the audio clock and never drift; one shared noise buffer per context.
 *
 * Voices: [filter] → amp (ADSR) → [panner] → bus (+ reverb send). Each started source is handed to
 * `track` so a player can stop everything still scheduled.
 */
import type { Envelope, FilterSpec } from './synth';

export interface KitOut {
  ctx: BaseAudioContext;
  /** Where voices go (a score bus). */
  bus: AudioNode;
  /** Reverb send (the engine's room), or null for none. */
  verb: AudioNode | null;
  /** Shared white-noise buffer (≥ 1 s). */
  noise: AudioBuffer;
  /** Every started source (a player stops those still scheduled). */
  track?: (src: AudioScheduledSourceNode) => void;
}

export interface KitVoice extends Envelope {
  /** Peak gain. */
  gain?: number;
  pan?: number;
  verb?: number;
  filter?: FilterSpec & { glide?: number };
}

export interface KitTone extends KitVoice {
  f: number;
  to?: number;
  glide?: number;
  type?: OscillatorType;
  detune?: number;
}

export interface KitNoise extends KitVoice {
  rate?: number;
}

const EPS = 0.0001;

function env(o: Envelope) {
  const a = Math.max(0.001, o.a ?? 0.004);
  const d = Math.max(0.005, o.d ?? 0.12);
  const s = Math.min(1, Math.max(0, o.s ?? 0));
  const hold = Math.max(0, o.hold ?? 0);
  const r = Math.max(0.01, o.r ?? 0.05);
  return { a, d, s, hold, r, total: a + d + hold + r };
}

/** MIDI note → Hz. */
export const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Small deterministic random (same crowd every render). */
export function seeded(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100_000) / 100_000;
  };
}

/**
 * The SFX graph's score bus: glue compressor → limiter → fader, into `dest`. The fader fades the
 * whole score out when it stops.
 */
export function createScoreBus(ctx: BaseAudioContext, dest: AudioNode): { input: GainNode; fader: GainNode } {
  const input = ctx.createGain();
  input.gain.value = 0.75;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -18;
  glue.knee.value = 6;
  glue.ratio.value = 3;
  glue.attack.value = 0.006;
  glue.release.value = 0.12;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -4;
  limit.knee.value = 0;
  limit.ratio.value = 20;
  limit.attack.value = 0.001;
  limit.release.value = 0.06;
  const fader = ctx.createGain();
  fader.gain.value = 1;
  input.connect(glue);
  glue.connect(limit);
  limit.connect(fader);
  fader.connect(dest);
  return { input, fader };
}

export class Kit {
  readonly ctx: BaseAudioContext;
  private o: KitOut;

  constructor(o: KitOut) {
    this.o = o;
    this.ctx = o.ctx;
  }

  /* ---------------------------------------------------------------- primitives */

  /** Reverb sends shared by amount (steps of 0.05): no gain node per voice. */
  private sends = new Map<number, GainNode>();
  private send(amount: number): AudioNode {
    const k = Math.round(Math.min(1, amount) * 20);
    let g = this.sends.get(k);
    if (!g) {
      g = this.ctx.createGain();
      g.gain.value = k / 20;
      g.connect(this.o.verb!);
      this.sends.set(k, g);
    }
    return g;
  }

  /** Pre-rendered one-shots (drums, ticks): one buffer source each instead of a synth voice. */
  private shots: Map<Shot, AudioBuffer> | null = null;

  /** Use pre-rendered one-shots (renderShots) from now on. */
  useShots(shots: Map<Shot, AudioBuffer> | null): this {
    this.shots = shots;
    return this;
  }

  /** Play a pre-rendered one-shot; false when there is none (synthesise instead). */
  private shot(name: Shot, t: number, g: number, pan = 0): boolean {
    const buf = this.shots?.get(name);
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const amp = this.ctx.createGain();
    amp.gain.value = g;
    src.connect(amp);
    if (pan) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      amp.connect(p);
      p.connect(this.o.bus);
    } else amp.connect(this.o.bus);
    src.start(t);
    this.o.track?.(src);
    return true;
  }

  private chain(t: number, v: KitVoice, dur: number) {
    const { ctx } = this;
    const amp = ctx.createGain();
    amp.gain.value = 0;
    let head: AudioNode = amp;
    if (v.filter) {
      const f = ctx.createBiquadFilter();
      f.type = v.filter.type;
      f.frequency.setValueAtTime(v.filter.f, t);
      if (v.filter.to) f.frequency.exponentialRampToValueAtTime(Math.max(20, v.filter.to), t + (v.filter.glide ?? dur));
      if (v.filter.q != null) f.Q.value = v.filter.q;
      f.connect(amp);
      head = f;
    }
    let tail: AudioNode = amp;
    if (v.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, v.pan));
      amp.connect(p);
      tail = p;
    }
    tail.connect(this.o.bus);
    if (v.verb && this.o.verb) tail.connect(this.send(v.verb));
    return { head, amp };
  }

  private shape(p: AudioParam, t: number, peak: number, o: Envelope): number {
    const { a, d, s, hold, r } = env(o);
    const sus = Math.max(EPS, peak * s);
    p.setValueAtTime(EPS, t);
    p.linearRampToValueAtTime(Math.max(EPS, peak), t + a);
    p.exponentialRampToValueAtTime(sus, t + a + d);
    if (hold > 0) p.setValueAtTime(sus, t + a + d + hold);
    const end = t + a + d + hold + r;
    p.exponentialRampToValueAtTime(EPS, end);
    return end;
  }

  tone(t: number, o: KitTone): void {
    const { total } = env(o);
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + (o.glide ?? total));
    if (o.detune) osc.detune.value = o.detune;
    const { head, amp } = this.chain(t, o, total);
    osc.connect(head);
    const end = this.shape(amp.gain, t, o.gain ?? 0.2, o);
    osc.start(t);
    osc.stop(end + 0.02);
    this.o.track?.(osc);
  }

  /**
   * Several oscillators through ONE filter and envelope (a chord, a layered lead): far fewer
   * nodes than a voice per oscillator.
   */
  stack(t: number, oscs: { f: number; type?: OscillatorType; detune?: number; level?: number }[], o: KitVoice): void {
    const { total } = env(o);
    const { head, amp } = this.chain(t, o, total);
    const end = this.shape(amp.gain, t, o.gain ?? 0.2, o);
    for (const x of oscs) {
      const osc = this.ctx.createOscillator();
      osc.type = x.type ?? 'sawtooth';
      osc.frequency.value = x.f;
      if (x.detune) osc.detune.value = x.detune;
      if (x.level != null && x.level !== 1) {
        const lv = this.ctx.createGain();
        lv.gain.value = x.level;
        osc.connect(lv);
        lv.connect(head);
      } else osc.connect(head);
      osc.start(t);
      osc.stop(end + 0.02);
      this.o.track?.(osc);
    }
  }

  noise(t: number, o: KitNoise, offset = 0): void {
    const { total } = env(o);
    const src = this.ctx.createBufferSource();
    src.buffer = this.o.noise;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 1;
    const { head, amp } = this.chain(t, o, total);
    src.connect(head);
    const end = this.shape(amp.gain, t, o.gain ?? 0.2, o);
    src.start(t, offset % Math.max(0.1, this.o.noise.duration - 0.05));
    src.stop(end + 0.02);
    this.o.track?.(src);
  }

  /** Two-operator FM (bells, metallic plucks). */
  fm(t: number, o: KitTone & { ratio?: number; index?: number; indexTo?: number }): void {
    const { total } = env(o);
    const { ctx } = this;
    const car = ctx.createOscillator();
    car.type = o.type ?? 'sine';
    car.frequency.setValueAtTime(o.f, t);
    const mod = ctx.createOscillator();
    const mf = o.f * (o.ratio ?? 2);
    mod.frequency.setValueAtTime(mf, t);
    const depth = ctx.createGain();
    const idx = o.index ?? 2;
    depth.gain.setValueAtTime(mf * idx, t);
    depth.gain.exponentialRampToValueAtTime(Math.max(1, mf * (o.indexTo ?? idx * 0.15)), t + total);
    mod.connect(depth);
    depth.connect(car.frequency);
    const { head, amp } = this.chain(t, o, total);
    car.connect(head);
    const end = this.shape(amp.gain, t, o.gain ?? 0.15, o);
    car.start(t);
    mod.start(t);
    car.stop(end + 0.02);
    mod.stop(end + 0.02);
    this.o.track?.(car);
    this.o.track?.(mod);
  }

  /* ---------------------------------------------------------------- drums */

  /** Punchy kick: a fast pitch drop and a click. */
  kick(t: number, g = 1): void {
    if (this.shot('kick', t, g)) return;
    this.tone(t, { f: 165, to: 46, glide: 0.075, type: 'sine', gain: 0.9 * g, a: 0.001, d: 0.24, r: 0.06 });
    this.tone(t, { f: 900, to: 120, glide: 0.02, type: 'triangle', gain: 0.18 * g, a: 0.0005, d: 0.018, r: 0.01 });
    this.noise(t, { gain: 0.12 * g, a: 0.0005, d: 0.008, r: 0.006, filter: { type: 'highpass', f: 3500 } }, t * 7);
  }

  /** Clap: three quick bursts and a short tail. */
  clap(t: number, g = 1): void {
    if (this.shot('clap', t, g)) return;
    for (let i = 0; i < 3; i++) this.noise(t + i * 0.011, { gain: 0.32 * g, a: 0.0008, d: 0.012, r: 0.006, filter: { type: 'bandpass', f: 1250, q: 1.3 } }, t * 3 + i);
    this.noise(t + 0.03, { gain: 0.26 * g, a: 0.001, d: 0.11, r: 0.04, filter: { type: 'bandpass', f: 1150, q: 0.9 }, verb: 0.1 }, t * 5);
  }

  /** Snare: noise crack over a short body tone. */
  snare(t: number, g = 1, pan = 0): void {
    if (this.shot('snare', t, g, pan)) return;
    this.noise(t, { gain: 0.3 * g, a: 0.0008, d: 0.075, r: 0.03, filter: { type: 'bandpass', f: 2100, q: 0.8 }, pan }, t * 11);
    this.tone(t, { f: 230, to: 170, glide: 0.04, type: 'triangle', gain: 0.22 * g, a: 0.0008, d: 0.05, r: 0.02, pan });
  }

  hat(t: number, g = 1, open = false, pan = 0): void {
    if (this.shot(open ? 'ohat' : 'hat', t, g, pan)) return;
    this.noise(t, { gain: (open ? 0.12 : 0.1) * g, a: 0.0006, d: open ? 0.11 : 0.026, r: open ? 0.04 : 0.012, filter: { type: 'highpass', f: open ? 7200 : 8500 }, pan }, t * 13);
  }

  /** Crash: long bright wash. */
  crash(t: number, g = 1, len = 1.4): void {
    this.noise(t, { gain: 0.16 * g, a: 0.002, d: len * 0.35, s: 0.35, r: len * 0.6, filter: { type: 'highpass', f: 5000 }, pan: -0.35, verb: 0.35 }, t * 17);
    this.noise(t + 0.004, { gain: 0.16 * g, a: 0.002, d: len * 0.35, s: 0.35, r: len * 0.6, filter: { type: 'highpass', f: 5600 }, pan: 0.35, verb: 0.35 }, t * 19 + 0.5);
  }

  /** Impact: kick + sub boom + low thump + crash. */
  impact(t: number, g = 1, crash = true): void {
    this.kick(t, g);
    this.tone(t, { f: 110, to: 30, glide: 0.55, type: 'sine', gain: 0.72 * g, a: 0.002, d: 0.6, r: 0.18 });
    this.noise(t, { gain: 0.3 * g, a: 0.001, d: 0.16, r: 0.08, filter: { type: 'lowpass', f: 1400, to: 160 } }, t * 23);
    if (crash) this.crash(t, g);
  }

  /** Sub drop under a hit. */
  subDrop(t: number, g = 1, from = 140, to = 38, len = 0.32): void {
    this.tone(t, { f: from, to, glide: len * 0.6, type: 'sine', gain: 0.6 * g, a: 0.001, d: len, r: 0.06 });
  }

  /** Accelerating snare roll from t for `len` s (16ths then 32nds), building in level. */
  roll(t: number, len: number, step: number, g = 1): void {
    const hits: number[] = [];
    let x = 0;
    while (x < len - 1e-4) {
      hits.push(x);
      x += x < len / 2 ? step : step / 2;
    }
    hits.forEach((h, i) => {
      const k = (i + 1) / hits.length;
      this.snare(t + h, g * (0.25 + 0.75 * k * k), i % 2 ? 0.18 : -0.18);
    });
  }

  /** Riser: two wide noise sweeps and a rising saw, ending hard at t + len. */
  riser(t: number, len: number, g = 1, big = false): void {
    const top = big ? 7800 : 5200;
    this.noise(t, { gain: 0.16 * g, a: len * 0.95, d: 0.01, r: 0.02, filter: { type: 'bandpass', f: 380, to: top, q: 1.6 }, pan: -0.85, verb: 0.25 }, t * 29);
    this.noise(t, { gain: 0.16 * g, a: len * 0.95, d: 0.01, r: 0.02, filter: { type: 'bandpass', f: 460, to: top * 1.12, q: 1.6 }, pan: 0.85, verb: 0.25 }, t * 31 + 0.7);
    if (big) {
      for (const det of [-14, 14]) {
        this.tone(t, { f: 110, to: 880, glide: len, type: 'sawtooth', detune: det, gain: 0.045 * g, a: len * 0.9, d: 0.01, r: 0.02, filter: { type: 'lowpass', f: 600, to: 6000, q: 3 }, pan: det < 0 ? -0.6 : 0.6 });
      }
    }
  }

  /* ---------------------------------------------------------------- tonal */

  /** Chord stab: bright detuned saws (a side each), a quick filter fall. */
  stab(t: number, notes: number[], g = 1, len = 0.35, bright = 1): void {
    const per = (0.2 * g) / Math.sqrt(Math.max(1, notes.length));
    for (const [det, pan] of [
      [-9, -0.3],
      [9, 0.3],
    ]) {
      this.stack(
        t,
        notes.map(m => ({ f: hz(m), detune: det })),
        { gain: per * 0.7, a: 0.003, d: len, s: 0.1, r: len * 0.6, filter: { type: 'lowpass', f: 1800 + 4200 * bright, to: 700, glide: len, q: 1.2 }, pan, verb: 0.3 },
      );
    }
  }

  /** Lead: a punchy saw + square pluck (the hook). `hero` stacks an octave and a brassy low double. */
  lead(t: number, m: number, len: number, g = 1, hero = false, bright = 1): void {
    const f = hz(m);
    const cut = 1600 + 3600 * bright;
    const oscs: { f: number; type: OscillatorType; detune: number; level?: number }[] = [
      { f, type: 'sawtooth', detune: -7 },
      { f, type: 'square', detune: 7, level: 0.6 },
    ];
    if (hero) oscs.push({ f: f * 2, type: 'sawtooth', detune: 4, level: 0.45 }, { f: f / 2, type: 'sawtooth', detune: -4, level: 0.6 });
    this.stack(t, oscs, { gain: 0.13 * g, a: hero ? 0.008 : 0.004, d: Math.max(0.08, len * 0.6), s: 0.45, r: hero ? 0.18 : 0.12, filter: { type: 'lowpass', f: cut, to: cut * 0.45, glide: len, q: 2 }, verb: hero ? 0.38 : 0.28 });
  }

  /** Bass: a short saw pluck over a sine sub. */
  bass(t: number, m: number, len: number, g = 1): void {
    this.tone(t, { f: hz(m), type: 'sawtooth', gain: 0.17 * g, a: 0.003, d: len * 0.8, s: 0.2, r: 0.04, filter: { type: 'lowpass', f: 1300, to: 300, glide: len, q: 4 } });
    this.tone(t, { f: hz(m), type: 'sine', gain: 0.2 * g, a: 0.003, d: len * 0.9, s: 0.5, r: 0.04 });
  }

  /** Arp pluck: a square through a filter that opens with `bright`. */
  pluck(t: number, m: number, g = 1, bright = 0.5, pan = 0): void {
    this.tone(t, { f: hz(m), type: 'square', gain: 0.055 * g, a: 0.002, d: 0.09, r: 0.04, filter: { type: 'lowpass', f: 900 + 5200 * bright, q: 3 }, pan, verb: 0.2 });
  }

  /** Bell sparkle (FM). */
  bell(t: number, m: number, g = 1, pan = 0): void {
    this.fm(t, { f: hz(m), ratio: 3.5, index: 1.8, gain: 0.07 * g, a: 0.002, d: 0.5, r: 0.3, pan, verb: 0.5 });
  }

  /** Dark pad: detuned saws through a slowly opening low-pass (a side each). */
  pad(t: number, notes: number[], len: number, g = 1): void {
    const per = (0.12 * g) / Math.sqrt(Math.max(1, notes.length));
    for (const [det, pan] of [
      [-11, -0.45],
      [11, 0.45],
    ]) {
      this.stack(
        t,
        notes.map(m => ({ f: hz(m), detune: det })),
        { gain: per * 0.7, a: len * 0.4, d: len * 0.4, s: 0.6, r: len * 0.25, filter: { type: 'lowpass', f: 280, to: 1400, glide: len, q: 2 }, pan, verb: 0.3 },
      );
    }
  }

  /** Heartbeat: lub, then a softer dub. */
  heart(t: number, gap: number, g = 1): void {
    if (gap === HEART_GAP && this.shot('heart', t, g)) return;
    this.tone(t, { f: 78, to: 44, glide: 0.09, type: 'sine', gain: 0.85 * g, a: 0.002, d: 0.16, r: 0.05 });
    this.noise(t, { gain: 0.1 * g, a: 0.001, d: 0.04, r: 0.02, filter: { type: 'lowpass', f: 600 } }, t * 37);
    this.tone(t + gap, { f: 66, to: 40, glide: 0.08, type: 'sine', gain: 0.6 * g, a: 0.002, d: 0.13, r: 0.05 });
  }

  /** Clock tick (tick / tock). */
  tick(t: number, g = 1, tock = false): void {
    if (this.shot(tock ? 'tock' : 'tick', t, g, tock ? 0.3 : -0.3)) return;
    this.tone(t, { f: tock ? 1350 : 1900, type: 'sine', gain: 0.07 * g, a: 0.0005, d: 0.018, r: 0.01, pan: tock ? 0.3 : -0.3 });
    this.noise(t, { gain: 0.05 * g, a: 0.0005, d: 0.01, r: 0.006, filter: { type: 'bandpass', f: tock ? 3200 : 4600, q: 4 }, pan: tock ? 0.3 : -0.3 }, t * 41);
  }

  /** Whoosh: two sides sweeping in from the edges, peaking at t + len. */
  whoosh(t: number, len: number, g = 1): void {
    this.noise(t, { gain: 0.16 * g, a: len * 0.85, d: 0.03, r: 0.03, filter: { type: 'bandpass', f: 450, to: 3600, q: 1.5 }, pan: -0.75 }, t * 43);
    this.noise(t + 0.015, { gain: 0.16 * g, a: len * 0.82, d: 0.03, r: 0.03, filter: { type: 'bandpass', f: 520, to: 3900, q: 1.5 }, pan: 0.75 }, t * 47 + 0.3);
  }

  /** Whip: a fast falling swish toward `pan`. */
  whip(t: number, len: number, g = 1, pan = 0): void {
    this.noise(t, { gain: 0.17 * g, a: 0.02, d: Math.max(0.05, len * 0.8), r: 0.03, filter: { type: 'bandpass', f: 5200, to: 800, q: 2.2 }, pan }, t * 53);
    this.tone(t, { f: 2400, to: 700, glide: len * 0.7, type: 'sine', gain: 0.03 * g, a: 0.01, d: len * 0.7, r: 0.03, pan });
  }

  /** Stamp tick: a crisp click and a wooden knock. */
  stamp(t: number, g = 1): void {
    if (this.shot('stamp', t, g)) return;
    this.noise(t, { gain: 0.2 * g, a: 0.0005, d: 0.016, r: 0.008, filter: { type: 'bandpass', f: 5200, q: 2.5 } }, t * 59);
    this.tone(t, { f: 2600, type: 'sine', gain: 0.09 * g, a: 0.0005, d: 0.03, r: 0.01 });
    this.tone(t, { f: 520, to: 360, glide: 0.04, type: 'triangle', gain: 0.18 * g, a: 0.0005, d: 0.05, r: 0.02 });
  }

  /** Crowd cheer: a wide roar band plus a scatter of claps and a few whistles. */
  cheer(t: number, len: number, g = 1, seed = 7): void {
    const r = seeded(seed);
    const bands: [number, number][] = [
      [700, -0.7],
      [1100, 0.7],
      [1600, -0.3],
      [2300, 0.3],
    ];
    bands.forEach(([f, pan], i) => {
      this.noise(t + i * 0.02, { gain: 0.07 * g, a: 0.12, d: len * 0.3, s: 0.6, hold: len * 0.2, r: len * 0.5, filter: { type: 'bandpass', f, q: 0.9 }, pan, verb: 0.4 }, t * 61 + i * 0.37);
    });
    const claps = Math.round(len * 22);
    for (let i = 0; i < claps; i++) {
      const at = t + 0.08 + r() * len * 0.75;
      this.noise(at, { gain: (0.05 + r() * 0.05) * g, a: 0.0006, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 900 + r() * 1800, q: 2 }, pan: r() * 1.8 - 0.9 }, r() * 1.5);
    }
    for (let i = 0; i < 3; i++) {
      const at = t + 0.2 + r() * len * 0.5;
      const f = 2100 + r() * 900;
      this.tone(at, { f, to: f * (1.15 + r() * 0.2), glide: 0.25, type: 'sine', gain: 0.018 * g, a: 0.03, d: 0.25, s: 0.6, hold: 0.1, r: 0.12, pan: r() * 1.6 - 0.8, verb: 0.4 });
    }
  }
}

/* ------------------------------------------------------------------ pre-rendered one-shots */

export type Shot = 'kick' | 'clap' | 'snare' | 'hat' | 'ohat' | 'stamp' | 'tick' | 'tock' | 'heart';

/** The heartbeat's lub-dub gap (s) the pre-rendered one uses. */
export const HEART_GAP = 0.17;

const SHOTS: { name: Shot; len: number; play: (k: Kit) => void }[] = [
  { name: 'kick', len: 0.36, play: k => k.kick(0) },
  { name: 'clap', len: 0.22, play: k => k.clap(0) },
  { name: 'snare', len: 0.14, play: k => k.snare(0) },
  { name: 'hat', len: 0.06, play: k => k.hat(0) },
  { name: 'ohat', len: 0.18, play: k => k.hat(0, 1, true) },
  { name: 'stamp', len: 0.1, play: k => k.stamp(0) },
  { name: 'tick', len: 0.05, play: k => k.tick(0) },
  { name: 'tock', len: 0.05, play: k => k.tick(0, 1, true) },
  { name: 'heart', len: 0.42, play: k => k.heart(0, HEART_GAP) },
];

const shotCache = new Map<number, Promise<Map<Shot, AudioBuffer> | null>>();

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

/**
 * Render the kit's drums and ticks once per sample rate (an OfflineAudioContext, a few ms), so a
 * score plays each hit as one buffer source instead of two or three synth voices. Null where
 * offline rendering is not available (the kit then synthesises them live).
 */
export function renderShots(sampleRate: number): Promise<Map<Shot, AudioBuffer> | null> {
  let p = shotCache.get(sampleRate);
  if (p) return p;
  const g = globalThis as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  const Ctor = g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
  if (!Ctor) return Promise.resolve(null);
  p = (async () => {
    try {
      const out = new Map<Shot, AudioBuffer>();
      for (const s of SHOTS) {
        const ctx = new Ctor(2, Math.ceil(s.len * sampleRate), sampleRate);
        const noise = ctx.createBuffer(1, sampleRate, sampleRate);
        const d = noise.getChannelData(0);
        const rnd = seeded(97 + s.name.length);
        for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
        s.play(new Kit({ ctx, bus: ctx.destination, verb: null, noise }));
        out.set(s.name, await ctx.startRendering());
      }
      return out;
    } catch {
      return null;
    }
  })();
  shotCache.set(sampleRate, p);
  return p;
}
