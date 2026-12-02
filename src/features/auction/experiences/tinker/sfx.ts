import { mtof, noise, semi, tone, type SfxPack } from '@/lib/sfx';

/* ==========================================================================
   TINKER sound: warm, playful, classy. A maker's desk, not a stadium.
   Wooden "tok" for a bid, pencil ticks for the clock, a two-chord marimba
   with a paper flutter on sold, a soft descending pluck on unsold, a page
   slide on nominate. Everything is short and quiet; nothing is a siren.
   ========================================================================== */

/** C major pentatonic, so any price lands on a friendly note. */
const PENTA = [0, 2, 4, 7, 9];
function priceNote(amount: number, base = 69): number {
  const step = Math.max(0, Math.min(12, Math.round(Math.log2(Math.max(1, amount) / 40) * 3)));
  return base + Math.floor(step / 5) * 12 + PENTA[step % 5];
}

/** Soft wooden block: a resonant click over a short pitched body. */
function tok(gain = 1, at = 0, pitch = 1) {
  noise({ at, gain: 0.26 * gain, a: 0.0008, d: 0.018, r: 0.012, filter: { type: 'bandpass', f: 1300 * pitch, q: 3.2 } });
  tone({ at, f: 540 * pitch, to: 380 * pitch, glide: 0.03, type: 'sine', gain: 0.3 * gain, a: 0.001, d: 0.06, r: 0.03 });
  tone({ at, f: 1620 * pitch, type: 'sine', gain: 0.045 * gain, a: 0.0008, d: 0.022, r: 0.01 });
}

/** Marimba-ish mallet: sine body, the bar's 4x overtone, a felt tap. */
function mallet(f: number, at = 0, gain = 0.13, d = 0.32, pan = 0) {
  tone({ at, f, type: 'sine', gain, a: 0.002, d, r: 0.09, verb: 0.2, pan });
  tone({ at, f: f * 3.98, type: 'sine', gain: gain * 0.2, a: 0.001, d: d * 0.16, r: 0.03, pan });
  noise({ at, gain: gain * 0.45, a: 0.0006, d: 0.007, r: 0.005, filter: { type: 'bandpass', f: Math.min(6500, f * 5), q: 2 }, pan });
}

/** Paper flutter: a run of tiny, bright, panned grains. */
function flutter(at: number, grains = 9, gain = 0.07) {
  const fs = [3400, 2600, 4200, 3000, 4800, 2800, 3800, 3200, 4400, 3600, 2900];
  for (let i = 0; i < grains; i++) {
    noise({
      at: at + i * 0.052 + (i % 3) * 0.011,
      gain: gain * (1 - i / (grains * 1.6)),
      a: 0.002,
      d: 0.028,
      r: 0.02,
      rate: 1.4,
      filter: { type: 'bandpass', f: fs[i % fs.length], q: 1.2 },
      pan: i % 2 ? 0.35 : -0.35,
      verb: 0.15,
    });
  }
}

export const tinkerSfx: Partial<SfxPack> = {
  bid({ amount, isFirst }) {
    tok(1);
    const f = mtof(priceNote(amount));
    mallet(f, 0.018, 0.1, 0.26);
    if (isFirst) mallet(semi(f, 7), 0.1, 0.07, 0.34); // a little "and we're off"
  },

  burst(n) {
    tok(0.75, 0, 1 + Math.min(0.3, (n - 3) * 0.06));
    mallet(mtof(76 + PENTA[Math.min(4, n - 3)]), 0.012, 0.06, 0.12);
  },

  tick(secondsLeft) {
    // Pencil on paper: a dry, bright scratch-tick; a soft wooden pip at 3, 2, 1.
    noise({ gain: 0.16, a: 0.0006, d: 0.01, r: 0.008, rate: 1.6, filter: { type: 'highpass', f: 4200 } });
    noise({ gain: 0.05, a: 0.0006, d: 0.02, r: 0.01, filter: { type: 'bandpass', f: 2400, q: 4 } });
    if (secondsLeft <= 3) mallet(mtof(81 - (3 - secondsLeft) * 2), 0.004, 0.06, 0.12);
  },

  sold({ price }) {
    // Hammer: a deeper wooden block.
    tok(1.1, 0, 0.62);
    tone({ f: 150, to: 70, glide: 0.12, type: 'sine', gain: 0.35, a: 0.001, d: 0.16, r: 0.06 });
    // Two cheerful chords on marimba: IV, then I (the root lifts a little with the price).
    const root = mtof(60 + Math.min(5, Math.max(0, Math.round(Math.log2(Math.max(1, price) / 60) * 2))));
    [5, 9, 12].forEach((n, i) => mallet(semi(root, n), 0.09 + i * 0.035, 0.11, 0.4, -0.2 + i * 0.2));
    [0, 4, 7, 12].forEach((n, i) => mallet(semi(root, n + 12), 0.4 + i * 0.04, 0.12, 0.6, -0.25 + i * 0.17));
    tone({ at: 0.4, f: root / 2, type: 'sine', gain: 0.12, a: 0.004, d: 0.5, r: 0.2 });
    flutter(0.52);
  },

  unsold() {
    // A gentle descending pluck: G, E, C.
    [67, 64, 60].forEach((m, i) =>
      tone({ at: i * 0.13, f: mtof(m), type: 'triangle', gain: 0.09 - i * 0.012, a: 0.003, d: 0.22, r: 0.12, filter: { type: 'lowpass', f: 2200 }, verb: 0.3 })
    );
  },

  nominate() {
    // A page slides across the desk, then the photo lands.
    noise({ gain: 0.12, a: 0.09, d: 0.16, r: 0.1, rate: 1.2, filter: { type: 'bandpass', f: 2600, to: 900, q: 0.9 }, pan: -0.3 });
    noise({ at: 0.03, gain: 0.05, a: 0.08, d: 0.14, r: 0.08, filter: { type: 'highpass', f: 5000 }, pan: 0.2 });
    tok(0.5, 0.27, 0.8);
  },

  pause() {
    mallet(mtof(72), 0, 0.08, 0.3);
    mallet(mtof(67), 0.12, 0.08, 0.4);
  },

  resume() {
    mallet(mtof(67), 0, 0.08, 0.3);
    mallet(mtof(72), 0.1, 0.08, 0.4);
  },

  uiTap() {
    noise({ gain: 0.1, a: 0.0006, d: 0.008, r: 0.006, filter: { type: 'highpass', f: 3800 } });
  },
};
