/**
 * Home Colours sound pack: a stadium anthem. Every bid is one big tom-drum hit whose pitch climbs
 * with the price; a lead change draws a crowd "ohh"; a sale is a goal celebration: drum hit, arena
 * horn and a stadium roar (CC0 recordings, see public/assets/sfx/home-colours/CREDITS.md).
 */
import { mtof, noise, preloadSamples, sample, tone } from '@/lib/sfx';
import type { BidSfxCtx, SfxPack } from '@/lib/sfx';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
/** CC0 recordings for the sale (public/assets/sfx/home-colours/CREDITS.md). */
export const HOME_SAMPLES = {
  /** Big drum hit (robertmcdonald, Freesound 139507, CC0). */
  drum: `${BASE}assets/sfx/home-colours/drum.mp3`,
  /** Arena goal horn with the crowd (SEF7, Freesound 702099, CC0). */
  horn: `${BASE}assets/sfx/home-colours/horn.mp3`,
  /** Stadium goal roar (freesound, Freesound 25304, CC0). */
  roar: `${BASE}assets/sfx/home-colours/roar.mp3`,
};

/** Fetch the sale recordings now and decode them once a gesture unlocks audio. Returns a cleanup (useEffect). */
export function preloadHomeSamples(): () => void {
  const urls = Object.values(HOME_SAMPLES);
  preloadSamples(urls);
  const again = () => preloadSamples(urls);
  window.addEventListener('pointerdown', again, { once: true });
  window.addEventListener('keydown', again, { once: true });
  return () => {
    window.removeEventListener('pointerdown', again);
    window.removeEventListener('keydown', again);
  };
}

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

  sold() {
    // Goal! As the band rises: a big drum hit, the arena goal horn with the crowd behind it, a
    // stadium roar, and a crash; a second drum hit as the team lands (1.0s). Ends by ~2.7s.
    sample(HOME_SAMPLES.drum, { at: 0, gain: 0.9, verb: 0.2 });
    tom(38, 0, 0.7);
    noise({ gain: 0.12, a: 0.002, d: 0.35, r: 0.3, filter: { type: 'highpass', f: 5000 }, verb: 0.4 }); // crash
    sample(HOME_SAMPLES.horn, { at: 0.02, gain: 0.55 });
    sample(HOME_SAMPLES.roar, { at: 0.08, gain: 0.5 });
    sample(HOME_SAMPLES.drum, { at: 1.0, gain: 0.6, rate: 1.12, verb: 0.2 });
    tom(43, 1.0, 0.5);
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
