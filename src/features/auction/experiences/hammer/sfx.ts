/**
 * Hammer Price sounds. Every cue is scheduled with `at` so it lands on its visual frame:
 * paddle raise peak at 110ms (70ms in a burst), gavel smash at 700ms, crest smash at 1030ms,
 * price plaque at 2900ms. The gavel, the cheer and the fanfare are CC0 recordings
 * (public/assets/sfx/hammer/CREDITS.md); everything else is synthesised.
 * No loops, no ambient bed: the room is quiet between hits.
 */
import { chord, fm, mtof, noise, sample, semi, tone } from '@/lib/sfx/synth';
import type { BidSfxCtx, SfxPack } from '@/lib/sfx/types';
import { T } from './choreo';

const s = (ms: number) => ms / 1000;

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
export const HAMMER_SAMPLES = {
  /** Wooden gavel on a desk: sharp crack, short room tail (Aerny, Freesound 618138, CC0). */
  gavel: `${BASE}assets/sfx/hammer/gavel.mp3`,
  /** Auditorium crowd cheering (ElevatorFan2020, Freesound 852097, CC0). */
  cheer: `${BASE}assets/sfx/hammer/cheer.mp3`,
  /** Trumpet success fanfare (FunWithSound, Freesound 456966, CC0). */
  fanfare: `${BASE}assets/sfx/hammer/fanfare.mp3`,
};

/** Price → MIDI note: ~5 semitones per doubling from 50 tokens, capped two octaves up. */
function priceNote(amount: number, base = 67): number {
  const steps = Math.log2(Math.max(1, amount) / 50) * 5;
  return base + Math.max(-3, Math.min(24, Math.round(steps)));
}

/** Wood knock: bandpassed noise click over a falling sine thump. */
function knock(at: number, gain = 1, opts: { click?: number; pitch?: number; verb?: number } = {}) {
  const p = Math.pow(2, (opts.pitch ?? 0) / 12);
  noise({ at, gain: 0.45 * gain, a: 0.001, d: opts.click ?? 0.035, r: 0.02, filter: { type: 'bandpass', f: 1900, q: 1.4 }, verb: opts.verb ?? 0.25 });
  tone({ at, f: 210 * p, to: 92 * p, glide: 0.06, gain: 0.55 * gain, a: 0.001, d: 0.085, r: 0.03, verb: (opts.verb ?? 0.25) * 0.6 });
}

export const hammerSfx: Partial<SfxPack> = {
  bid({ amount, isFirst }: BidSfxCtx) {
    // A paddle snapped up: a short air swish into a card-stock flick at the peak, and a faint
    // brass ting whose pitch rises with the price.
    noise({ gain: 0.16, a: 0.04, d: 0.06, r: 0.03, filter: { type: 'bandpass', f: 700, to: 2600, q: 1.1 }, pan: 0.15 });
    const at = s(T.bidTap);
    noise({ at, gain: isFirst ? 0.36 : 0.3, a: 0.0006, d: 0.016, r: 0.01, filter: { type: 'bandpass', f: 2300, q: 1.6 }, verb: 0.2 });
    tone({ at, f: 320, to: 180, glide: 0.04, gain: 0.18, a: 0.001, d: 0.04, r: 0.02 });
    fm({ at: at + 0.004, f: mtof(priceNote(amount)), ratio: 3.5, index: 1.5, gain: 0.05, a: 0.002, d: 0.2, r: 0.05, verb: 0.3 });
  },

  burst(n: number) {
    noise({ gain: 0.11, a: 0.025, d: 0.04, r: 0.02, filter: { type: 'bandpass', f: 900, to: 2800, q: 1.1 } });
    const at = s(T.burstTap);
    noise({ at, gain: 0.26, a: 0.0006, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 2300 * Math.pow(2, Math.min(6, n - 3) / 12), q: 1.6 } });
  },

  sold({ price }) {
    // The room holds its breath, then silence (cut dead at 0.45).
    noise({ at: 0, gain: 0.1, a: 0.4, d: 0.04, r: 0.012, filter: { type: 'lowpass', f: 600, to: 200 }, rate: 0.6 });
    // The gavel smash: the real recording, with a low boom under it for weight.
    const hit = s(T.soldImpact);
    sample(HAMMER_SAMPLES.gavel, { at: hit, gain: 1, verb: 0.35 });
    tone({ at: hit, f: 58, to: 38, glide: 0.5, gain: 0.5, a: 0.002, d: 0.6, r: 0.1 });
    // The club crest smashes in: a deeper, heavier crack (same recording, slowed) and a thump.
    const crest = s(T.crestHit);
    sample(HAMMER_SAMPLES.gavel, { at: crest, gain: 0.85, rate: 0.72, verb: 0.5 });
    tone({ at: crest, f: 90, to: 40, glide: 0.35, gain: 0.55, a: 0.002, d: 0.45, r: 0.1 });
    noise({ at: crest, gain: 0.18, a: 0.004, d: 0.25, r: 0.2, filter: { type: 'lowpass', f: 1400, to: 300 }, verb: 0.4 });
    // Celebration: the room erupts and a short brass fanfare rides on top.
    sample(HAMMER_SAMPLES.cheer, { at: crest + 0.02, gain: 0.55, verb: 0.15 });
    sample(HAMMER_SAMPLES.fanfare, { at: crest + 0.08, gain: 0.6, verb: 0.2 });
    // Price plaque lands: a light knock (the gavel recording, quick and quiet) and one warm chord.
    const plaque = s(T.soldPlaque);
    sample(HAMMER_SAMPLES.gavel, { at: plaque, gain: 0.32, rate: 1.3, verb: 0.2 });
    const root = mtof(priceNote(price, 60) - 12);
    chord([0, 7, 12, 16].map(n => semi(root, n)), { at: plaque + 0.01, type: 'sawtooth', gain: 0.12, a: 0.01, d: 0.5, s: 0.3, hold: 0.2, r: 0.8, filter: { type: 'lowpass', f: 1800, to: 800 }, verb: 0.4 });
  },

  unsold() {
    const at = s(T.unsoldLower);
    // Felt thud.
    tone({ at, f: 120, to: 70, glide: 0.1, gain: 0.35, a: 0.003, d: 0.12, r: 0.04 });
    noise({ at, gain: 0.12, a: 0.002, d: 0.05, r: 0.02, filter: { type: 'lowpass', f: 400 } });
    // Two soft falling sines a minor third apart.
    const f = mtof(64);
    tone({ at: at + 0.12, f, to: semi(f, -1), gain: 0.06, a: 0.02, d: 0.5, r: 0.3, verb: 0.3 });
    tone({ at: at + 0.12, f: semi(f, -3), to: semi(f, -4), gain: 0.06, a: 0.02, d: 0.5, r: 0.3, verb: 0.3 });
  },

  nominate() {
    // Wood slide, then a tock as the card lands.
    noise({ gain: 0.1, a: 0.05, d: 0.2, r: 0.05, filter: { type: 'bandpass', f: 900, to: 500, q: 1.2 }, verb: 0.2, pan: 0.3 });
    knock(s(T.nomSlide), 0.5, { verb: 0.2 });
  },

  tick(secondsLeft: number) {
    const tock = secondsLeft % 2 === 0;
    const g = 1 + (5 - secondsLeft) * 0.08;
    const one = () => {
      noise({ gain: 0.22 * g, a: 0.0008, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: tock ? 2400 : 3200, q: 6 } });
      tone({ f: tock ? 800 : 1100, gain: 0.06 * g, a: 0.001, d: 0.025, r: 0.015 });
    };
    one();
    if (secondsLeft === 1) {
      noise({ at: 0.09, gain: 0.22 * g, a: 0.0008, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 3200, q: 6 } });
      tone({ at: 0.09, f: 1100, gain: 0.06 * g, a: 0.001, d: 0.025, r: 0.015 });
    }
  },

  timerEnd() {
    /* none: the strike follows */
  },

  pause() {
    tone({ f: mtof(57), type: 'triangle', gain: 0.12, a: 0.002, d: 0.09, r: 0.05, filter: { type: 'lowpass', f: 1600 }, verb: 0.2 });
    tone({ at: 0.14, f: mtof(52), type: 'triangle', gain: 0.12, a: 0.002, d: 0.12, r: 0.06, filter: { type: 'lowpass', f: 1400 }, verb: 0.25 });
  },

  resume() {
    tone({ f: mtof(52), type: 'triangle', gain: 0.12, a: 0.002, d: 0.09, r: 0.05, filter: { type: 'lowpass', f: 1600 }, verb: 0.2 });
    tone({ at: 0.14, f: mtof(57), type: 'triangle', gain: 0.12, a: 0.002, d: 0.12, r: 0.06, filter: { type: 'lowpass', f: 1800 }, verb: 0.25 });
  },

  outbid() {
    knock(0, 0.6, { verb: 0.1 });
    tone({ at: 0.02, f: mtof(62), to: mtof(55), glide: 0.18, type: 'triangle', gain: 0.08, a: 0.004, d: 0.2, r: 0.08, filter: { type: 'lowpass', f: 1600 } });
  },

  uiTap() {
    noise({ gain: 0.08, a: 0.0006, d: 0.01, r: 0.005, filter: { type: 'bandpass', f: 2600, q: 2 } });
  },
};
