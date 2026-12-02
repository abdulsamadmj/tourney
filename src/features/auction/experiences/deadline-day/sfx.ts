/**
 * Deadline Day sound: a sports-news broadcast package. Whoosh-hits for bids (pitch rises with the
 * price), a tight version for bursts, a recorded sports-TV hit and crowd roar on DONE DEAL timed
 * to the ceremony frames, a ticking clock with a sub pulse in the last 5s, and a soft down-sweep for no deal.
 * Everything else (nominate, pause, resume, ui taps) uses the default pack.
 */
import { chord, mtof, noise, preloadSamples, sample, semi, tone, type BidSfxCtx, type SfxPack } from '@/lib/sfx';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
/** CC0 recordings for the sale (public/assets/sfx/deadline-day/CREDITS.md). */
export const DEADLINE_SAMPLES = {
  /** Cinematic hit with horns: the DONE DEAL slam (DeVern, Freesound 427803, CC0). */
  sting: `${BASE}assets/sfx/deadline-day/sting.mp3`,
  /** Roaring crowd (benfree, Freesound 130568, CC0). */
  roar: `${BASE}assets/sfx/deadline-day/roar.mp3`,
};

/** Fetch the sale recordings now and decode them once a gesture unlocks audio. Returns a cleanup (useEffect). */
export function preloadDeadlineSamples(): () => void {
  const urls = Object.values(DEADLINE_SAMPLES);
  preloadSamples(urls);
  const again = () => preloadSamples(urls);
  window.addEventListener('pointerdown', again, { once: true });
  window.addEventListener('keydown', again, { once: true });
  return () => {
    window.removeEventListener('pointerdown', again);
    window.removeEventListener('keydown', again);
  };
}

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
    // DONE DEAL, timed to the ceremony: short air for the three wipes, then at 380ms the slam:
    // a recorded sports-TV hit (brass + boom) with a sub thump and a bright synth stab on top, and
    // the studio crowd roars under it. The fee landing at 2.72s gets one tight tick. Ends by ~3s.
    const root = mtof(priceNote(price, 50) - 12);
    whoosh(0, 0.3, 300, 5200, 0.18, -0.4);
    const slam = 0.38;
    // The recording's transient sits ~40ms in, so it starts a touch early to hit the frame.
    sample(DEADLINE_SAMPLES.sting, { at: slam - 0.04, gain: 0.8, verb: 0.12 });
    tone({ at: slam, f: 90, to: 38, glide: 0.25, type: 'sine', gain: 0.6, a: 0.001, d: 0.3, r: 0.08 });
    noise({ at: slam, gain: 0.3, a: 0.001, d: 0.05, r: 0.03, filter: { type: 'bandpass', f: 2600, q: 0.9 } });
    chord([0, 7, 12, 15].map(n => semi(root, n + 12)), { at: slam + 0.01, type: 'sawtooth', gain: 0.16, a: 0.004, d: 0.3, s: 0.05, r: 0.2, filter: { type: 'lowpass', f: 3600, to: 900 }, verb: 0.3, strum: 0.004 });
    sample(DEADLINE_SAMPLES.roar, { at: slam + 0.04, gain: 0.55 });
    // 700: the team floods in
    whoosh(0.66, 0.18, 400, 3000, 0.1, 0.4);
    // 2.72: the fee lands: a tight broadcast tick, no tail
    const fee = 2.72;
    tone({ at: fee, f: 80, to: 44, glide: 0.12, type: 'sine', gain: 0.45, a: 0.001, d: 0.16, r: 0.05 });
    noise({ at: fee, gain: 0.2, a: 0.0008, d: 0.025, r: 0.015, filter: { type: 'highpass', f: 2400 } });
    chord([0, 7, 12, 16].map(n => semi(root, n + 12)), { at: fee + 0.004, type: 'sawtooth', gain: 0.1, a: 0.002, d: 0.12, r: 0.08, filter: { type: 'lowpass', f: 4200, to: 1400 }, verb: 0.15, strum: 0.003 });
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
