import { fm, mtof, noise, semi, tone, type SfxPack } from '@/lib/sfx';

/**
 * Solari sound pack: the board's own mechanics. Flaps are short, bright, slightly hollow clacks
 * (bandpassed noise + a tiny pitched body), never 8-bit. A departure-board chime announces a lot;
 * a sale is a cascade of flaps landing, then a bright three-note chime.
 */

/** One flap landing. Varied a little per call so a run never sounds like a loop. */
function flap(at: number, gain = 1, bright = 0) {
  const f = 2300 + bright * 900 + Math.random() * 500;
  noise({ at, gain: 0.3 * gain, a: 0.0006, d: 0.014, r: 0.008, filter: { type: 'bandpass', f, q: 2.2 }, pan: (Math.random() - 0.5) * 0.5 });
  tone({ at, f: 900 + Math.random() * 160, to: 520, glide: 0.012, type: 'triangle', gain: 0.07 * gain, a: 0.0005, d: 0.018, r: 0.01 });
}

/** A run of n flaps over `span` seconds (accelerating, like a drum spinning down). */
function clatter(n: number, span: number, gain = 1, at = 0) {
  for (let i = 0; i < n; i++) {
    const t = at + span * Math.pow(i / Math.max(1, n - 1), 0.8);
    flap(t, gain * (0.65 + 0.35 * Math.random()), i / n);
  }
}

/** Departure-board chime: soft FM bells, the classic rising triad. */
function boardChime(at = 0, base = 72, gain = 1) {
  [0, 4, 7].forEach((n, i) => {
    const f = semi(mtof(base), n);
    fm({ at: at + i * 0.16, f, ratio: 3.01, index: 1.4, indexTo: 0.3, gain: 0.075 * gain, a: 0.003, d: 0.85, r: 0.5, verb: 0.5 });
    tone({ at: at + i * 0.16, f: f / 2, type: 'sine', gain: 0.045 * gain, a: 0.004, d: 0.6, r: 0.35, verb: 0.35 });
  });
}

export const solariSfx: Partial<SfxPack> = {
  bid({ amount, isFirst }) {
    // a short clatter (digits turning over), then the value lands with a slightly heavier flap
    clatter(5, 0.11, 0.9);
    flap(0.13, 1.25, 1);
    const f = mtof(76 + Math.min(10, Math.round(Math.log2(Math.max(50, amount) / 50) * 4)));
    tone({ at: 0.13, f, type: 'sine', gain: isFirst ? 0.06 : 0.04, a: 0.003, d: 0.14, r: 0.08, verb: 0.2 });
  },

  burst(n) {
    clatter(3, 0.05, 0.8);
    flap(0.06, 1, Math.min(1, (n - 3) / 4));
  },

  nominate() {
    boardChime(0, 72, 1);
  },

  sold({ price }) {
    // the whole board turns over: a long dense cascade, then a bright chime on the landing
    clatter(26, 0.62, 1);
    noise({ gain: 0.18, a: 0.002, d: 0.08, r: 0.06, filter: { type: 'lowpass', f: 700, to: 220 } });
    const base = 79 + Math.min(5, Math.round(Math.log2(Math.max(50, price) / 50) * 2));
    boardChime(0.62, base, 1.5);
    fm({ at: 0.94, f: semi(mtof(base), 12), ratio: 3.5, index: 2.2, gain: 0.07, a: 0.003, d: 1.1, r: 0.5, verb: 0.6 });
  },

  unsold() {
    clatter(6, 0.16, 0.7);
    const f = mtof(67);
    fm({ at: 0.18, f, ratio: 3.01, index: 1.1, gain: 0.06, a: 0.004, d: 0.6, r: 0.4, verb: 0.45 });
    fm({ at: 0.36, f: semi(f, -5), ratio: 3.01, index: 1.1, gain: 0.06, a: 0.004, d: 0.8, r: 0.5, verb: 0.45 });
  },

  tick(secondsLeft) {
    // a soft single flap per second; a touch brighter for the last three
    const urgent = secondsLeft <= 3;
    noise({ gain: urgent ? 0.2 : 0.13, a: 0.0005, d: 0.01, r: 0.006, filter: { type: 'highpass', f: urgent ? 3200 : 2600 } });
    tone({ f: urgent ? 1500 : 1180, type: 'sine', gain: urgent ? 0.035 : 0.022, a: 0.0006, d: 0.025, r: 0.01 });
  },

  timerEnd() {
    clatter(4, 0.08, 0.8);
  },

  pause() {
    flap(0, 1);
    flap(0.09, 0.8);
  },

  resume() {
    clatter(3, 0.07, 0.9);
  },
};
