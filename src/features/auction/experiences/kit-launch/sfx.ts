/**
 * Kit Launch sound pack: clean, modern, product-film. Soft sub-drops, glassy ticks, a camera
 * shutter on nominate; on sold a clean riser into a bass hit, a bright shimmer and a short airy cheer.
 */
import { fm, mtof, noise, preloadSamples, sample, tone, type BidSfxCtx, type SfxPack } from '@/lib/sfx';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
/** CC0 recordings for the sale (public/assets/sfx/kit-launch/CREDITS.md). */
export const KIT_SAMPLES = {
  /** Short riser with a hard stop (syntheffects, Freesound 685256, CC0). */
  riser: `${BASE}assets/sfx/kit-launch/riser.mp3`,
  /** Synth bass drop impact (AlexLane, Freesound 475005, CC0). */
  bass: `${BASE}assets/sfx/kit-launch/bass.mp3`,
  /** Shimmering success chime (Philip_Berger, Freesound 648212, CC0). */
  shimmer: `${BASE}assets/sfx/kit-launch/shimmer.mp3`,
  /** Small crowd "yay" and applause (jessepash, Freesound 139972, CC0). */
  cheer: `${BASE}assets/sfx/kit-launch/cheer.mp3`,
};

/** Fetch the sale recordings now and decode them once a gesture unlocks audio. Returns a cleanup (useEffect). */
export function preloadKitSamples(): () => void {
  const urls = Object.values(KIT_SAMPLES);
  preloadSamples(urls);
  const again = () => preloadSamples(urls);
  window.addEventListener('pointerdown', again, { once: true });
  window.addEventListener('keydown', again, { once: true });
  return () => {
    window.removeEventListener('pointerdown', again);
    window.removeEventListener('keydown', again);
  };
}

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

  sold() {
    // The shutter closes: a soft hit.
    subDrop(0.6, 0, 70, 38, 0.2);
    noise({ gain: 0.14, a: 0.001, d: 0.05, r: 0.03, filter: { type: 'lowpass', f: 600 }, rate: 0.6 });
    // A clean riser into the price; the recording stops dead on the cut at 1.5s.
    sample(KIT_SAMPLES.riser, { at: 0.3, gain: 0.32, verb: 0.2 });
    // 1.5: the white block cuts in: a deep bass hit with a crisp transient, a bright E-flat
    // shimmer (the recording's key) and a short, airy cheer. Ends by ~2.9s.
    const at = 1.5;
    sample(KIT_SAMPLES.bass, { at, gain: 0.6, duration: 0.8 });
    tone({ at, f: 64, to: 36, glide: 0.25, type: 'sine', gain: 0.8, a: 0.002, d: 0.35, r: 0.12 });
    noise({ at, gain: 0.3, a: 0.001, d: 0.07, r: 0.04, filter: { type: 'lowpass', f: 420, to: 120 }, rate: 0.6 });
    noise({ at, gain: 0.14, a: 0.0006, d: 0.02, r: 0.01, filter: { type: 'highpass', f: 6000 } });
    sample(KIT_SAMPLES.shimmer, { at: at + 0.01, gain: 0.32, verb: 0.35 });
    [75, 79, 82, 87].forEach((m, i) =>
      fm({ at: at + 0.01 + i * 0.012, f: mtof(m), ratio: 2.01, index: 0.9, indexTo: 0.05, type: 'sine', gain: 0.035, a: 0.004, d: 0.6, r: 0.3, verb: 0.45, pan: (i - 1.5) * 0.2 })
    );
    sample(KIT_SAMPLES.cheer, { at: at + 0.1, gain: 0.3 });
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
