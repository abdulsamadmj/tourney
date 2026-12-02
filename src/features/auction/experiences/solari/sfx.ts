import { fm, mtof, noise, preloadSamples, sample, semi, tone, type SfxPack } from '@/lib/sfx';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
/** CC0 recordings for the sale (public/assets/sfx/solari/CREDITS.md). */
export const SOLARI_SAMPLES = {
  /** A real split-flap board updating (ngruber, Freesound 261244, CC0). */
  flaps: `${BASE}assets/sfx/solari/flaps.mp3`,
  /** UK station information chime, the bright ding-dong (Liam125, Freesound 442556, CC0). */
  chime: `${BASE}assets/sfx/solari/chime.mp3`,
  /** Short applause burst (soundmary, Freesound 117592, CC0). */
  applause: `${BASE}assets/sfx/solari/applause.mp3`,
};

/** Fetch the sale recordings now and decode them once a gesture unlocks audio. Returns a cleanup (useEffect). */
export function preloadSolariSamples(): () => void {
  const urls = Object.values(SOLARI_SAMPLES);
  preloadSamples(urls);
  const again = () => preloadSamples(urls);
  window.addEventListener('pointerdown', again, { once: true });
  window.addEventListener('keydown', again, { once: true });
  return () => {
    window.removeEventListener('pointerdown', again);
    window.removeEventListener('keydown', again);
  };
}

/**
 * Solari sound pack: the board's own mechanics. Flaps are short, bright, slightly hollow clacks
 * (bandpassed noise + a tiny pitched body), never 8-bit. A departure-board chime announces a lot;
 * a sale is a real flap-board cascade landing into a station ding-dong and a burst of applause.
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

  sold() {
    // The whole board turns over: a real split-flap clatter (its last flaps land at ~0.88s, with the
    // price) thickened by a few synth flaps, a low thump as the drum starts, then the station
    // ding-dong as the price lands and a short burst of applause. Ends by ~2.8s.
    sample(SOLARI_SAMPLES.flaps, { at: 0, gain: 0.75, pan: -0.1 });
    clatter(14, 0.8, 0.5);
    noise({ gain: 0.16, a: 0.002, d: 0.08, r: 0.06, filter: { type: 'lowpass', f: 700, to: 220 } });
    const land = 0.88;
    sample(SOLARI_SAMPLES.chime, { at: land, gain: 0.62, verb: 0.3 });
    sample(SOLARI_SAMPLES.applause, { at: land + 0.04, gain: 0.85 });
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
