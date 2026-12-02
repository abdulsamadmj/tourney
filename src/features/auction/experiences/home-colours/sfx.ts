/**
 * Home Colours sound pack: a stadium anthem. Every bid is one big tom-drum hit whose pitch climbs
 * with the price; a lead change draws a crowd "ohh"; a sale is a stadium horn over a drum roll
 * that resolves on a final hit. Synthesised with the shared toolkit (no audio files).
 */
import { chord, mtof, noise, semi, tone } from '@/lib/sfx';
import type { BidSfxCtx, SfxPack } from '@/lib/sfx';

/** Tom pitch: ~5 semitones per doubling of the price from 50 tokens (≈ 80Hz → 210Hz). */
function tomNote(amount: number): number {
  const steps = Math.log2(Math.max(1, amount) / 50) * 5;
  return 40 + Math.max(-2, Math.min(17, Math.round(steps)));
}

/** A floor/rack tom: stick click, pitched body that drops a fifth, skin noise, arena tail. */
function tom(midi: number, at = 0, gain = 1) {
  const f = mtof(midi);
  noise({ at, gain: 0.22 * gain, a: 0.0006, d: 0.016, r: 0.01, filter: { type: 'highpass', f: 1800 } });
  tone({ at, f: f * 1.55, to: f, glide: 0.06, type: 'sine', gain: 0.7 * gain, a: 0.001, d: 0.32, r: 0.12, verb: 0.35 });
  tone({ at, f: f * 2.3, to: f * 1.6, glide: 0.05, type: 'triangle', gain: 0.12 * gain, a: 0.001, d: 0.09, r: 0.05 });
  noise({ at, gain: 0.2 * gain, a: 0.001, d: 0.14, r: 0.08, rate: 0.7, filter: { type: 'lowpass', f: 900, to: 300 }, verb: 0.4 });
}

/** Crowd "ohh": a broad vowel formant that rises then sags, two bands panned apart. */
function ohh(at = 0, gain = 1) {
  noise({ at, gain: 0.2 * gain, a: 0.12, d: 0.25, s: 0.6, hold: 0.25, r: 0.55, rate: 0.85, filter: { type: 'bandpass', f: 420, to: 560, q: 2.2 }, verb: 0.55, pan: -0.35 });
  noise({ at: at + 0.04, gain: 0.14 * gain, a: 0.14, d: 0.25, s: 0.55, hold: 0.22, r: 0.5, filter: { type: 'bandpass', f: 820, to: 700, q: 2.6 }, verb: 0.55, pan: 0.35 });
  noise({ at: at + 0.02, gain: 0.06 * gain, a: 0.1, d: 0.2, s: 0.5, hold: 0.2, r: 0.45, filter: { type: 'bandpass', f: 2400, q: 3 }, verb: 0.5 });
}

/** Stadium air horn: three detuned saws through a closing low-pass. */
function horn(midi: number, at: number, len: number, gain = 1) {
  const f = mtof(midi);
  for (const [d, p] of [[-9, -0.3], [0, 0], [8, 0.3]] as const) {
    tone({ at, f, type: 'sawtooth', detune: d, gain: 0.07 * gain, a: 0.025, d: 0.08, s: 0.85, hold: len, r: 0.18, filter: { type: 'lowpass', f: 2600, to: 1400 }, pan: p, verb: 0.45 });
  }
  tone({ at, f: f / 2, type: 'square', gain: 0.04 * gain, a: 0.03, d: 0.1, s: 0.8, hold: len, r: 0.15, filter: { type: 'lowpass', f: 600 } });
}

/** Snare-ish roll: fast noise strokes, swelling. */
function roll(at: number, len: number, gain = 1) {
  const n = Math.round(len / 0.045);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    noise({ at: at + i * 0.045, gain: (0.05 + 0.12 * k) * gain, a: 0.001, d: 0.05, r: 0.02, filter: { type: 'bandpass', f: 1900, q: 0.9 }, pan: i % 2 ? 0.15 : -0.15 });
  }
}

export const homeColoursSfx: Partial<SfxPack> = {
  bid(ctx: BidSfxCtx) {
    const { amount, burst, isFirst } = ctx;
    tom(tomNote(amount), 0, burst >= 3 ? 0.75 : 1);
    // Lead change: the crowd reacts (uses `leadChange` when the host provides it).
    const leadChange = (ctx as BidSfxCtx & { leadChange?: boolean }).leadChange ?? !isFirst;
    if (leadChange && burst < 3) ohh(0.06, 0.9);
    if (isFirst) tom(tomNote(amount) - 5, 0.11, 0.6);
  },

  burst(n: number) {
    // Flam: two quick hits, climbing with the run.
    const m = 46 + Math.min(10, (n - 3) * 2);
    tom(m, 0, 0.6);
    tom(m + 2, 0.035, 0.45);
  },

  outbid() {
    tom(43, 0, 0.8);
    tom(38, 0.12, 0.8);
    ohh(0.05, 0.7);
  },

  sold({ price }) {
    const root = 55 + Math.max(0, Math.min(7, Math.round(Math.log2(Math.max(1, price) / 50) * 2)));
    roll(0, 0.6, 1);
    tom(40, 0.6, 1.1);
    noise({ at: 0.6, gain: 0.16, a: 0.002, d: 0.5, r: 0.6, filter: { type: 'highpass', f: 5000 }, verb: 0.5 }); // crash
    horn(root, 0.62, 0.42, 1);
    horn(root + 5, 1.1, 0.7, 1);
    chord([0, 4, 7].map(s => semi(mtof(root + 5), s)), { at: 1.1, type: 'triangle', gain: 0.06, a: 0.02, d: 0.3, s: 0.6, hold: 0.5, r: 0.5, verb: 0.6 });
    noise({ at: 0.65, gain: 0.16, a: 0.4, d: 0.4, s: 0.7, hold: 0.9, r: 1.1, rate: 0.8, filter: { type: 'bandpass', f: 600, to: 950, q: 0.5 }, verb: 0.6, pan: -0.25 });
    noise({ at: 0.7, gain: 0.1, a: 0.45, d: 0.4, s: 0.65, hold: 0.85, r: 1.0, filter: { type: 'bandpass', f: 1600, to: 2100, q: 0.6 }, verb: 0.6, pan: 0.25 });
  },

  unsold() {
    // A deflating horn and a soft low tom.
    tone({ f: mtof(55), to: mtof(48), glide: 0.45, type: 'sawtooth', gain: 0.06, a: 0.02, d: 0.2, s: 0.7, hold: 0.25, r: 0.25, filter: { type: 'lowpass', f: 1200, to: 500 }, verb: 0.4 });
    tom(36, 0.05, 0.6);
  },

  nominate() {
    tom(43, 0, 0.7);
    tom(47, 0.12, 0.8);
    tone({ at: 0.24, f: mtof(67), type: 'triangle', gain: 0.07, a: 0.01, d: 0.25, r: 0.25, verb: 0.5 });
  },

  tick(s: number) {
    // Kick-like pulse, tighter and higher in the last three.
    tone({ f: s <= 3 ? 150 : 110, to: 55, glide: 0.05, type: 'sine', gain: s <= 3 ? 0.42 : 0.32, a: 0.001, d: 0.11, r: 0.05 });
    noise({ gain: 0.05, a: 0.0005, d: 0.012, r: 0.01, filter: { type: 'highpass', f: 3000 } });
  },

  timerEnd() {
    tom(36, 0, 0.9);
  },

  pause() {
    tone({ f: mtof(60), to: mtof(52), glide: 0.2, type: 'triangle', gain: 0.08, a: 0.01, d: 0.25, r: 0.2, verb: 0.3 });
  },

  resume() {
    tone({ f: mtof(52), to: mtof(60), glide: 0.18, type: 'triangle', gain: 0.08, a: 0.01, d: 0.25, r: 0.2, verb: 0.3 });
  },
};
