/**
 * Deadline Day sound: a sports-news broadcast package. Whoosh-hits for bids (pitch rises with the
 * price), a tight version for bursts, a deep news-sting on DONE DEAL timed to the ceremony frames,
 * a ticking clock with a sub pulse in the last 5s, and a soft down-sweep for no deal.
 * Everything else (nominate, pause, resume, ui taps) uses the default pack.
 */
import { chord, mtof, noise, semi, tone, type BidSfxCtx, type SfxPack } from '@/lib/sfx';

/** ~5 semitones per doubling from 50 tokens, capped two octaves up. */
function priceNote(amount: number, base = 62): number {
  const steps = Math.log2(Math.max(1, amount) / 50) * 5;
  return base + Math.max(-3, Math.min(24, Math.round(steps)));
}

/** Air whoosh: band-passed noise sweeping up (or down). */
function whoosh(at: number, d: number, from: number, to: number, gain = 0.2, pan = 0) {
  noise({ at, gain, a: d * 0.7, d: d * 0.3, r: 0.06, filter: { type: 'bandpass', f: from, to, q: 1.2 }, pan, verb: 0.15 });
}

/** Broadcast hit: sub thump, transient crack and a short tonal stab. */
function hit(at: number, f: number, gain = 1, tight = false) {
  tone({ at, f: 120, to: 48, glide: tight ? 0.07 : 0.12, type: 'sine', gain: 0.62 * gain, a: 0.001, d: tight ? 0.1 : 0.18, r: 0.05 });
  noise({ at, gain: 0.3 * gain, a: 0.0008, d: tight ? 0.02 : 0.035, r: 0.02, filter: { type: 'highpass', f: 2400 } });
  chord([f, semi(f, 7), semi(f, 12)], {
    at: at + 0.004,
    type: 'sawtooth',
    gain: (tight ? 0.12 : 0.18) * gain,
    a: 0.002,
    d: tight ? 0.08 : 0.16,
    r: tight ? 0.06 : 0.12,
    filter: { type: 'lowpass', f: 4200, to: 1400, q: 0.7 },
    verb: tight ? 0.08 : 0.2,
  });
}

export const deadlineSfx: Partial<SfxPack> = {
  bid({ amount, isFirst }: BidSfxCtx) {
    // The slab wipes in (180ms), the amount lands with a hit.
    whoosh(0, 0.12, 500, 4200, 0.22, -0.3);
    const f = mtof(priceNote(amount));
    hit(0.1, f);
    if (isFirst) tone({ at: 0.14, f: semi(f, 19), type: 'triangle', gain: 0.05, a: 0.003, d: 0.25, r: 0.15, verb: 0.35 });
  },

  burst(n: number) {
    // Tighter: shorter air, harder transient, rising a tone per extra bid.
    whoosh(0, 0.05, 900, 4800, 0.14);
    hit(0.04, mtof(70 + Math.min(10, (n - 3) * 2)), 0.85, true);
  },

  sold({ price }) {
    const root = mtof(priceNote(price, 50) - 12);
    // 0: three sheared wipes
    whoosh(0, 0.34, 300, 5200, 0.26, -0.4);
    // 380: DONE DEAL slams in
    tone({ at: 0.38, f: 90, to: 38, glide: 0.25, type: 'sine', gain: 0.7, a: 0.001, d: 0.35, r: 0.1 });
    noise({ at: 0.38, gain: 0.34, a: 0.001, d: 0.06, r: 0.04, filter: { type: 'bandpass', f: 2600, q: 0.9 } });
    chord([0, 7, 12, 15].map(n => semi(root, n + 12)), { at: 0.39, type: 'sawtooth', gain: 0.2, a: 0.004, d: 0.4, s: 0.05, r: 0.3, filter: { type: 'lowpass', f: 3600, to: 900 }, verb: 0.4, strum: 0.004 });
    // 700: the team floods in
    whoosh(0.66, 0.2, 400, 3000, 0.14, 0.4);
    // 2.1 to 2.72: rising synth under the fee count
    tone({ at: 2.1, f: semi(root, 12), to: semi(root, 24), glide: 0.6, type: 'sawtooth', gain: 0.07, a: 0.08, d: 0.5, s: 0.6, hold: 0.05, r: 0.05, filter: { type: 'lowpass', f: 900, to: 5000, q: 2 }, verb: 0.2 });
    noise({ at: 2.12, gain: 0.08, a: 0.55, d: 0.05, r: 0.04, filter: { type: 'highpass', f: 1500, to: 7000 } });
    // 2.72: the fee lands: deep news-sting impact + bright stab
    tone({ at: 2.72, f: 70, to: 30, glide: 0.4, type: 'sine', gain: 0.85, a: 0.001, d: 0.55, r: 0.2 });
    noise({ at: 2.72, gain: 0.45, a: 0.001, d: 0.14, r: 0.1, filter: { type: 'lowpass', f: 900, to: 150 }, rate: 0.6 });
    chord([0, 7, 12, 16, 19].map(n => semi(root, n + 12)), { at: 2.73, type: 'sawtooth', gain: 0.26, a: 0.004, d: 0.7, s: 0.1, hold: 0.05, r: 0.7, filter: { type: 'lowpass', f: 5200, to: 1200, q: 0.6 }, verb: 0.5, strum: 0.006 });
    // crowd swell through the hold
    noise({ at: 2.75, gain: 0.18, a: 0.35, d: 0.3, s: 0.6, hold: 0.5, r: 0.9, filter: { type: 'bandpass', f: 650, to: 1200, q: 0.5 }, verb: 0.55, pan: -0.3 });
    noise({ at: 2.8, gain: 0.11, a: 0.4, d: 0.3, s: 0.5, hold: 0.45, r: 0.8, filter: { type: 'bandpass', f: 1800, to: 2600, q: 0.7 }, verb: 0.55, pan: 0.3 });
    // 4.0: reverse wipes
    whoosh(4.0, 0.3, 4800, 400, 0.18, 0.4);
  },

  unsold() {
    // Soft down-sweep: no drama, no buzzer.
    tone({ f: 520, to: 130, glide: 0.5, type: 'sawtooth', gain: 0.08, a: 0.01, d: 0.5, s: 0.2, r: 0.25, filter: { type: 'lowpass', f: 1400, to: 300 }, verb: 0.35 });
    noise({ gain: 0.08, a: 0.05, d: 0.35, r: 0.1, filter: { type: 'bandpass', f: 2400, to: 500, q: 1 }, verb: 0.2 });
  },

  tick(secondsLeft: number) {
    // Broadcast clock tick + a sub pulse that gets heavier towards zero.
    const urgent = 1 + (5 - secondsLeft) * 0.15;
    noise({ gain: 0.2, a: 0.0008, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 4200, q: 2 } });
    tone({ f: secondsLeft % 2 ? 1500 : 1180, type: 'square', gain: 0.035, a: 0.0008, d: 0.018, r: 0.01, filter: { type: 'lowpass', f: 3000 } });
    tone({ f: 55, to: 46, glide: 0.12, type: 'sine', gain: 0.32 * urgent, a: 0.004, d: 0.16, r: 0.06 });
  },
};
