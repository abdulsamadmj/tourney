import { chord, fm, mtof, noise, preloadSamples, sample, semi, tone, type SfxPack } from '@/lib/sfx';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
/** CC0 recordings for the sale (public/assets/sfx/pit-wall/CREDITS.md). */
export const PIT_SAMPLES = {
  /** A race car flying past on track (richwise, Goodwood trackday flybys, Freesound 444879, CC0). */
  flyby: `${BASE}assets/sfx/pit-wall/flyby.mp3`,
  /** Grandstand crowd cheering (craigsmith, Freesound 486202, CC0). */
  crowd: `${BASE}assets/sfx/pit-wall/crowd.mp3`,
};

/** Fetch the sale recordings now and decode them once a gesture unlocks audio. Returns a cleanup (useEffect). */
export function preloadPitSamples(): () => void {
  const urls = Object.values(PIT_SAMPLES);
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
 * Pit Wall sound pack: clean telemetry, not engines everywhere.
 * bid      a sharp telemetry blip whose pitch climbs with the price
 * big jump a two-note "fastest lap" chime on top (raise of 3+ increments)
 * nominate a pit-radio click: squelch in, short carrier, squelch out
 * tick     the five lights: one clean pip per second, the last two higher
 * sold     a recorded race-car pass, a victory synth stab, a grandstand roar and a lock pip
 */

/** ~4 semitones per doubling from 50 tokens, capped. */
const priceNote = (amount: number, base: number) => base + Math.max(-2, Math.min(20, Math.round(Math.log2(Math.max(1, amount) / 50) * 4)));

/** Radio squelch: band-limited noise with a hard edge. */
function squelch(at = 0, gain = 0.16) {
  noise({ at, gain, a: 0.001, d: 0.045, r: 0.02, filter: { type: 'bandpass', f: 1700, q: 2.2 } });
  tone({ at, f: 3200, type: 'square', gain: 0.02, a: 0.0005, d: 0.006, r: 0.004 });
}

function blip(amount: number, gain = 1, tight = false) {
  const f = mtof(priceNote(amount, 84));
  // Click transient + a squared-off blip with a fast pitch drop: crisp on a projector speaker.
  noise({ gain: 0.16 * gain, a: 0.0006, d: 0.008, r: 0.006, filter: { type: 'highpass', f: 5200 } });
  tone({ f: f * 1.06, to: f, glide: 0.012, type: 'square', gain: 0.055 * gain, a: 0.0008, d: tight ? 0.045 : 0.07, r: 0.03, filter: { type: 'lowpass', f: 6800 } });
  tone({ f: f / 2, type: 'sine', gain: 0.11 * gain, a: 0.001, d: tight ? 0.05 : 0.09, r: 0.04 });
}

export const pitWallSfx: Partial<SfxPack> = {
  bid({ amount, delta, isFirst }) {
    blip(amount);
    if (isFirst) tone({ at: 0.075, f: mtof(priceNote(amount, 84) + 7), type: 'sine', gain: 0.06, a: 0.002, d: 0.12, r: 0.06, verb: 0.2 });
    // A big jump gets the "fastest" chime: two bell notes a fourth apart.
    if (delta != null && delta >= 30) {
      const f = mtof(88);
      fm({ at: 0.06, f, ratio: 3.5, index: 1.1, gain: 0.07, a: 0.002, d: 0.35, r: 0.2, verb: 0.35 });
      fm({ at: 0.15, f: semi(f, 5), ratio: 3.5, index: 1.1, gain: 0.08, a: 0.002, d: 0.5, r: 0.3, verb: 0.4 });
    }
  },

  burst(n) {
    blip(50 * Math.pow(2, Math.min(4, (n - 2) * 0.5)), 0.8, true);
  },

  nominate() {
    squelch(0, 0.18);
    tone({ at: 0.05, f: 1046, type: 'sine', gain: 0.045, a: 0.004, d: 0.08, s: 0.5, hold: 0.12, r: 0.04, filter: { type: 'bandpass', f: 1100, q: 3 } });
    squelch(0.3, 0.12);
  },

  tick(secondsLeft) {
    const hi = secondsLeft <= 2;
    tone({ f: hi ? 1320 : 990, type: 'sine', gain: hi ? 0.11 : 0.08, a: 0.001, d: 0.05, s: 0.3, hold: 0.04, r: 0.03 });
    tone({ f: (hi ? 1320 : 990) * 2, type: 'triangle', gain: 0.02, a: 0.001, d: 0.03, r: 0.02 });
  },

  timerEnd() {
    tone({ f: 1320, type: 'sine', gain: 0.1, a: 0.001, d: 0.2, s: 0.4, hold: 0.12, r: 0.1 });
  },

  sold({ price }) {
    // Chequered flag: a real race car screams past (the pass peaks at ~0.35s as the panel opens),
    // a bright victory synth stab locks on, the grandstand roars, and the price locks at 1.9s with a
    // clean telemetry pip. Ends by ~2.6s.
    sample(PIT_SAMPLES.flyby, { at: 0, gain: 0.75 });
    noise({ at: 0.2, gain: 0.08, a: 0.14, d: 0.12, r: 0.1, filter: { type: 'bandpass', f: 900, to: 4200, q: 0.9 }, pan: 0.3 });
    const stab = 0.4;
    const root = mtof(priceNote(price, 60));
    chord([0, 7, 12, 16].map(n => semi(root, n)), { at: stab, type: 'sawtooth', gain: 0.17, a: 0.003, d: 0.3, s: 0.12, hold: 0.06, r: 0.2, filter: { type: 'lowpass', f: 5200, to: 1500 }, verb: 0.3, strum: 0.004 });
    tone({ at: stab, f: root / 2, type: 'square', gain: 0.05, a: 0.003, d: 0.25, r: 0.1, filter: { type: 'lowpass', f: 900 } });
    fm({ at: stab + 0.01, f: semi(root, 24), ratio: 3.5, index: 1.4, gain: 0.045, a: 0.002, d: 0.5, r: 0.2, verb: 0.4 });
    sample(PIT_SAMPLES.crowd, { at: 0.32, gain: 0.55 });
    const lock = 1.9;
    tone({ at: lock, f: 1320, type: 'sine', gain: 0.08, a: 0.001, d: 0.06, s: 0.3, hold: 0.03, r: 0.04 });
    tone({ at: lock, f: 2640, type: 'triangle', gain: 0.02, a: 0.001, d: 0.03, r: 0.02 });
  },

  unsold() {
    squelch(0, 0.12);
    tone({ at: 0.04, f: 660, to: 440, glide: 0.2, type: 'triangle', gain: 0.1, a: 0.004, d: 0.24, r: 0.12, filter: { type: 'lowpass', f: 2200 }, verb: 0.25 });
  },

  pause() {
    squelch(0, 0.14);
    tone({ at: 0.03, f: 520, to: 330, glide: 0.16, type: 'sine', gain: 0.08, a: 0.004, d: 0.18, r: 0.08 });
  },

  resume() {
    squelch(0, 0.14);
    tone({ at: 0.03, f: 330, to: 520, glide: 0.14, type: 'sine', gain: 0.08, a: 0.004, d: 0.16, r: 0.08 });
  },
};
