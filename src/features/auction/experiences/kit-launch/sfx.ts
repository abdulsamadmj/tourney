/**
 * Kit Launch sound pack: clean, modern, product-film. Soft sub-drops, glassy ticks, a camera
 * shutter on nominate, a bass hit and an airy riser into the price on sold. No crowd, no wood.
 */
import { fm, mtof, noise, semi, tone, type BidSfxCtx, type SfxPack } from '@/lib/sfx';

/** Price → MIDI note: about 4 semitones per doubling from 50 tokens, capped. */
function priceNote(amount: number, base = 88): number {
  const steps = Math.log2(Math.max(1, amount) / 50) * 4;
  return base + Math.max(-2, Math.min(14, Math.round(steps)));
}

/** Soft sub-drop: a sine falling an octave, felt more than heard. */
function subDrop(gain = 1, at = 0, from = 92, to = 46, d = 0.2) {
  tone({ at, f: from, to, glide: d * 0.8, type: 'sine', gain: 0.55 * gain, a: 0.003, d, r: 0.06 });
}

/** Glassy tick: a short, high FM bell with a hint of air. */
function glass(note: number, gain = 1, at = 0, verb = 0.28) {
  const f = mtof(note);
  fm({ at, f, ratio: 3.5, index: 1.4, indexTo: 0.1, type: 'sine', gain: 0.075 * gain, a: 0.001, d: 0.16, r: 0.08, verb });
  tone({ at, f: f * 2, type: 'sine', gain: 0.03 * gain, a: 0.001, d: 0.05, r: 0.03 });
  noise({ at, gain: 0.05 * gain, a: 0.0006, d: 0.008, r: 0.006, filter: { type: 'highpass', f: 7000 } });
}

/** Camera shutter: curtain click, mirror slap, curtain click. */
function shutter(gain = 1, at = 0) {
  noise({ at, gain: 0.32 * gain, a: 0.0006, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 3400, q: 1.8 } });
  noise({ at: at + 0.012, gain: 0.22 * gain, a: 0.001, d: 0.03, r: 0.015, filter: { type: 'lowpass', f: 1400 }, rate: 0.8 });
  tone({ at: at + 0.012, f: 160, to: 90, glide: 0.03, type: 'sine', gain: 0.16 * gain, a: 0.001, d: 0.04, r: 0.02 });
  noise({ at: at + 0.06, gain: 0.26 * gain, a: 0.0006, d: 0.01, r: 0.008, filter: { type: 'bandpass', f: 4200, q: 2 } });
}

export const kitLaunchSfx: Partial<SfxPack> = {
  bid({ amount, burst, isFirst }: BidSfxCtx) {
    subDrop(burst >= 3 ? 0.6 : 1);
    glass(priceNote(amount), 1, 0.01);
    if (isFirst) glass(priceNote(amount) + 7, 0.6, 0.09, 0.4);
  },

  burst(n: number) {
    subDrop(0.45, 0, 80, 48, 0.12);
    glass(91 + Math.min(8, (n - 3) * 2), 0.8, 0.004, 0.15);
  },

  outbid() {
    glass(86, 0.8);
    glass(81, 0.9, 0.11);
  },

  nominate() {
    shutter();
    // The flash: a short bright exhale after the shutter.
    noise({ at: 0.07, gain: 0.07, a: 0.01, d: 0.12, r: 0.12, filter: { type: 'highpass', f: 5200, to: 9000 }, verb: 0.3 });
    glass(96, 0.5, 0.16, 0.45);
  },

  sold({ price }) {
    // The shutter closes: a soft hit.
    subDrop(0.7, 0, 70, 38, 0.24);
    noise({ gain: 0.18, a: 0.001, d: 0.06, r: 0.03, filter: { type: 'lowpass', f: 600 }, rate: 0.6 });
    // Airy riser into the price (lands at 1.5s, when the white block cuts in).
    noise({ at: 0.35, gain: 0.12, a: 1.1, d: 0.05, s: 0.6, r: 0.12, filter: { type: 'bandpass', f: 1600, to: 8800, q: 0.7 }, verb: 0.4, pan: -0.15 });
    noise({ at: 0.45, gain: 0.07, a: 1.0, d: 0.05, s: 0.5, r: 0.1, filter: { type: 'highpass', f: 3000, to: 10000 }, verb: 0.35, pan: 0.15 });
    tone({ at: 0.6, f: mtof(64), to: mtof(76), glide: 0.9, type: 'sine', gain: 0.035, a: 0.8, d: 0.05, r: 0.1, verb: 0.4 });
    // Bass hit on the price, with a clean major shimmer on top.
    const at = 1.5;
    tone({ at, f: 64, to: 36, glide: 0.3, type: 'sine', gain: 0.95, a: 0.002, d: 0.45, r: 0.2 });
    noise({ at, gain: 0.4, a: 0.001, d: 0.09, r: 0.05, filter: { type: 'lowpass', f: 420, to: 120 }, rate: 0.6 });
    noise({ at, gain: 0.12, a: 0.0006, d: 0.02, r: 0.01, filter: { type: 'highpass', f: 6000 } });
    const root = mtof(priceNote(price, 72));
    [0, 7, 12, 16].forEach((n, i) =>
      fm({ at: at + 0.01 + i * 0.012, f: semi(root, n), ratio: 2.01, index: 0.9, indexTo: 0.05, type: 'sine', gain: 0.045, a: 0.004, d: 1.0, r: 0.6, verb: 0.55, pan: (i - 1.5) * 0.2 })
    );
  },

  unsold() {
    tone({ f: mtof(76), type: 'sine', gain: 0.08, a: 0.004, d: 0.22, r: 0.12, verb: 0.3 });
    tone({ at: 0.16, f: mtof(71), type: 'sine', gain: 0.08, a: 0.004, d: 0.4, r: 0.2, verb: 0.35 });
    subDrop(0.35, 0.16, 70, 44, 0.22);
  },

  tick(secondsLeft: number) {
    const urgent = secondsLeft <= 3;
    glass(urgent ? 100 + (3 - secondsLeft) : 96, urgent ? 0.9 : 0.55, 0, 0.1);
  },

  timerEnd() {
    subDrop(0.6, 0, 80, 40, 0.2);
  },

  pause() {
    tone({ f: mtof(79), to: mtof(72), glide: 0.18, type: 'sine', gain: 0.07, a: 0.004, d: 0.24, r: 0.1, verb: 0.3 });
  },

  resume() {
    tone({ f: mtof(72), to: mtof(79), glide: 0.16, type: 'sine', gain: 0.07, a: 0.004, d: 0.22, r: 0.08, verb: 0.3 });
  },

  uiTap() {
    glass(98, 0.5, 0, 0.05);
  },
};
