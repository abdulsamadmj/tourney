/**
 * Default auction sound pack: tasteful, punchy, broadcast-ish. Used for every experience;
 * an experience's `sfx` overrides individual sounds on top of this.
 */
import { chord, fm, mtof, noise, semi, tone } from './synth';
import type { BidSfxCtx, SfxPack } from './types';

/** Map a price to a MIDI note: ~5 semitones per doubling from 50 tokens, capped two octaves up. */
function priceNote(amount: number, base = 67): number {
  const steps = Math.log2(Math.max(1, amount) / 50) * 5;
  return base + Math.max(-3, Math.min(24, Math.round(steps)));
}

/** Wooden paddle knock: a short bandpassed click over a quick pitched thump. */
function knock(gain = 1, at = 0, tight = false) {
  noise({ at, gain: 0.42 * gain, a: 0.001, d: tight ? 0.022 : 0.035, r: 0.02, filter: { type: 'bandpass', f: 1900, q: 1.4 } });
  tone({ at, f: 210, to: 92, glide: 0.05, type: 'sine', gain: 0.5 * gain, a: 0.001, d: tight ? 0.05 : 0.085, r: 0.03 });
  tone({ at, f: 2600, type: 'triangle', gain: 0.07 * gain, a: 0.0008, d: 0.012, r: 0.01 });
}

export const defaultSfxPack: SfxPack = {
  bid({ amount, burst, isFirst }: BidSfxCtx) {
    knock(1, 0, burst >= 3);
    const f = mtof(priceNote(amount));
    // Short rising "lift" whose pitch scales with the price.
    tone({ at: 0.012, f: f * 0.8, to: f, glide: 0.06, type: 'triangle', gain: 0.13, a: 0.004, d: 0.16, r: 0.08, filter: { type: 'lowpass', f: 5200 }, verb: 0.22 });
    tone({ at: 0.012, f: f * 2, type: 'sine', gain: 0.035, a: 0.004, d: 0.1, r: 0.05, verb: 0.2 });
    if (isFirst) {
      // Opening bid: add a soft fifth on top so the first paddle feels like a start.
      fm({ at: 0.07, f: semi(f, 7), ratio: 3, index: 1.2, gain: 0.06, a: 0.004, d: 0.32, r: 0.18, verb: 0.35 });
    }
  },

  burst(n: number) {
    knock(0.8, 0, true);
    const f = mtof(72 + Math.min(10, (n - 3) * 2));
    tone({ at: 0.008, f: f * 0.85, to: f, glide: 0.035, type: 'triangle', gain: 0.1, a: 0.003, d: 0.07, r: 0.04, filter: { type: 'lowpass', f: 5600 }, verb: 0.12 });
  },

  outbid() {
    // Two falling notes with a little grit: unmistakable but not alarming.
    const f = mtof(70);
    tone({ f, type: 'sawtooth', gain: 0.09, a: 0.004, d: 0.1, s: 0.4, hold: 0.04, r: 0.06, filter: { type: 'lowpass', f: 1800, to: 900 }, verb: 0.15 });
    tone({ at: 0.12, f: semi(f, -3), to: semi(f, -4), type: 'sawtooth', gain: 0.1, a: 0.004, d: 0.16, s: 0.3, hold: 0.06, r: 0.1, filter: { type: 'lowpass', f: 1600, to: 600 }, verb: 0.2 });
    noise({ gain: 0.08, a: 0.001, d: 0.03, filter: { type: 'bandpass', f: 1200, q: 2 } });
  },

  sold({ price }) {
    // Gavel: dense low thump + wood crack.
    noise({ gain: 0.7, a: 0.001, d: 0.12, r: 0.05, filter: { type: 'lowpass', f: 520, to: 180 }, rate: 0.7 });
    tone({ f: 150, to: 44, glide: 0.18, type: 'sine', gain: 0.85, a: 0.001, d: 0.26, r: 0.08 });
    noise({ gain: 0.32, a: 0.0008, d: 0.03, r: 0.015, filter: { type: 'bandpass', f: 2800, q: 1.1 } });
    // Bright chord stab (major add9), root rising a little with the price.
    const root = mtof(priceNote(price, 60) - 12);
    const voicing = [0, 7, 12, 16, 19, 26].map(n => semi(root, n));
    chord(voicing, { at: 0.07, type: 'sawtooth', gain: 0.3, a: 0.006, d: 0.5, s: 0.08, hold: 0.05, r: 0.5, filter: { type: 'lowpass', f: 4800, to: 1100, q: 0.6 }, verb: 0.45, strum: 0.006 });
    fm({ at: 0.07, f: semi(root, 24), ratio: 3.5, index: 2.4, gain: 0.07, a: 0.003, d: 0.9, r: 0.4, verb: 0.5 });
    // Short crowd swell: two band-limited noise layers, rising then fading.
    noise({ at: 0.1, gain: 0.16, a: 0.4, d: 0.3, s: 0.6, hold: 0.25, r: 1.1, filter: { type: 'bandpass', f: 700, to: 1300, q: 0.5 }, verb: 0.55, pan: -0.25 });
    noise({ at: 0.16, gain: 0.1, a: 0.45, d: 0.3, s: 0.5, hold: 0.2, r: 1.0, filter: { type: 'bandpass', f: 1900, to: 2600, q: 0.7 }, verb: 0.55, pan: 0.25 });
  },

  unsold() {
    const f = mtof(69);
    tone({ f, type: 'triangle', gain: 0.12, a: 0.008, d: 0.22, s: 0.2, r: 0.18, filter: { type: 'lowpass', f: 2600 }, verb: 0.35 });
    tone({ at: 0.2, f: semi(f, -5), to: semi(f, -5.6), type: 'triangle', gain: 0.12, a: 0.01, d: 0.4, s: 0.1, r: 0.3, filter: { type: 'lowpass', f: 2000 }, verb: 0.4 });
  },

  nominate() {
    // Whoosh in, then a soft chime.
    noise({ gain: 0.22, a: 0.22, d: 0.08, r: 0.22, filter: { type: 'bandpass', f: 320, to: 3600, q: 1.6 }, verb: 0.3, pan: -0.2 });
    noise({ at: 0.04, gain: 0.08, a: 0.2, d: 0.1, r: 0.2, filter: { type: 'highpass', f: 2400, to: 6000 }, pan: 0.2 });
    const f = mtof(84);
    fm({ at: 0.3, f, ratio: 3.01, index: 1.6, gain: 0.08, a: 0.003, d: 0.9, r: 0.5, verb: 0.55 });
    tone({ at: 0.3, f: semi(f, -12), type: 'sine', gain: 0.07, a: 0.004, d: 0.7, r: 0.4, verb: 0.4 });
  },

  tick(secondsLeft: number) {
    const urgent = secondsLeft <= 3;
    const g = urgent ? 1 : 0.6;
    // Mechanical tick (alternating tick / tock pitch) + a pitched pip at 3-2-1.
    noise({ gain: 0.22 * g, a: 0.0008, d: 0.014, r: 0.01, filter: { type: 'highpass', f: 3200 } });
    tone({ f: secondsLeft % 2 ? 1250 : 1050, type: 'sine', gain: 0.08 * g, a: 0.001, d: 0.03, r: 0.02 });
    if (urgent) tone({ at: 0.005, f: mtof(81 + (3 - secondsLeft) * 2), type: 'triangle', gain: 0.09, a: 0.003, d: 0.09, r: 0.05, verb: 0.15 });
  },

  pause() {
    tone({ f: 520, to: 240, glide: 0.28, type: 'triangle', gain: 0.1, a: 0.006, d: 0.3, r: 0.1, filter: { type: 'lowpass', f: 2200 }, verb: 0.25 });
  },

  resume() {
    tone({ f: 240, to: 520, glide: 0.22, type: 'triangle', gain: 0.1, a: 0.006, d: 0.26, r: 0.08, filter: { type: 'lowpass', f: 2600 }, verb: 0.25 });
  },

  uiTap() {
    tone({ f: 1800, type: 'triangle', gain: 0.06, a: 0.0008, d: 0.018, r: 0.01 });
    noise({ gain: 0.05, a: 0.0008, d: 0.01, filter: { type: 'highpass', f: 4000 } });
  },
};

/** Merge an experience's partial pack over the default (missing sounds use the default). */
export function resolveSfxPack(custom?: Partial<SfxPack> | null): SfxPack {
  if (!custom) return defaultSfxPack;
  const merged: SfxPack = { ...defaultSfxPack };
  (Object.keys(custom) as (keyof SfxPack)[]).forEach(k => {
    const fn = custom[k];
    if (typeof fn === 'function') (merged as unknown as Record<string, unknown>)[k] = fn;
  });
  return merged;
}

/** Call a pack sound safely (a throwing custom sound never breaks the page). */
export function playSfx<K extends keyof SfxPack>(pack: SfxPack, name: K, ...args: Parameters<NonNullable<SfxPack[K]>>): void {
  const fn = pack[name] as ((...a: unknown[]) => void) | undefined;
  if (typeof fn !== 'function') return;
  try {
    fn.apply(pack, args as unknown[]);
  } catch (e) {
    if (import.meta.env?.DEV) console.warn(`[sfx] ${String(name)} failed`, e);
  }
}
