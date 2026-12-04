/**
 * Tinker rounds sound: a maker's bench, not a stadium. Cardboard, tape, wooden toks and a marimba;
 * each squad card plays the next note of a pentatonic run so the reveal builds a little tune.
 * Synth helpers only (plus the theme's own CC0 sale recordings). Every cue is claimed once per
 * key so StrictMode and remounts never double it; vibration only on phones.
 */
import { claimOnce, mtof, noise, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '@/features/auction/rounds/timing';
import { TINKER_SAMPLES } from '../sfx';

const PENTA = [0, 2, 4, 7, 9];

/** Soft wooden block. */
function tok(gain = 1, at = 0, pitch = 1) {
  noise({ at, gain: 0.26 * gain, a: 0.0008, d: 0.018, r: 0.012, filter: { type: 'bandpass', f: 1300 * pitch, q: 3.2 } });
  tone({ at, f: 540 * pitch, to: 380 * pitch, glide: 0.03, type: 'sine', gain: 0.3 * gain, a: 0.001, d: 0.06, r: 0.03 });
}

/** Marimba-ish mallet. */
function mallet(f: number, at = 0, gain = 0.13, d = 0.32, pan = 0) {
  tone({ at, f, type: 'sine', gain, a: 0.002, d, r: 0.09, verb: 0.2, pan });
  tone({ at, f: f * 3.98, type: 'sine', gain: gain * 0.2, a: 0.001, d: d * 0.16, r: 0.03, pan });
  noise({ at, gain: gain * 0.45, a: 0.0006, d: 0.007, r: 0.005, filter: { type: 'bandpass', f: Math.min(6500, f * 5), q: 2 }, pan });
}

/** A cardboard box landing on the bench. */
function thump(at = 0, gain = 1) {
  tone({ at, f: 120, to: 52, glide: 0.12, type: 'sine', gain: 0.5 * gain, a: 0.002, d: 0.2, r: 0.06 });
  noise({ at, gain: 0.3 * gain, a: 0.001, d: 0.09, r: 0.06, rate: 0.6, filter: { type: 'lowpass', f: 900, to: 240 } });
  noise({ at: at + 0.005, gain: 0.08 * gain, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 2200, q: 1.5 } });
}

/** Paper / card sliding across the desk. */
function slide(at = 0, gain = 1, pan = 0) {
  noise({ at, gain: 0.1 * gain, a: 0.08, d: 0.14, r: 0.08, rate: 1.2, filter: { type: 'bandpass', f: 2600, to: 900, q: 0.9 }, pan });
}

/* ------------------------------------------------------------------ pack opening */

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      slide(0, 0.8, -0.2);
      thump(0.32, 1);
      break;
    case 'charge':
      // the knife runs down the tape, then the two flaps pop open
      noise({ gain: 0.16, a: 0.02, d: 0.34, r: 0.04, rate: 1.5, filter: { type: 'bandpass', f: 1800, to: 5200, q: 2.4 }, pan: 0.1 });
      noise({ at: 0.02, gain: 0.05, a: 0.01, d: 0.32, r: 0.03, filter: { type: 'highpass', f: 6000 } });
      tok(0.55, 0.42, 0.7);
      tok(0.55, 0.5, 0.78);
      slide(0.46, 0.6, 0.3);
      break;
    case 'position':
      tok(0.9, 0, 1);
      mallet(mtof(76), 0.02, 0.1, 0.26);
      break;
    case 'flood': {
      const r = mtof(60);
      [0, 4, 7].forEach((n, i) => mallet(semi(r, n + 12), i * 0.06, 0.12, 0.4, -0.2 + i * 0.2));
      tone({ f: r / 2, type: 'sine', gain: 0.18, a: 0.004, d: 0.5, r: 0.2 });
      break;
    }
    case 'flip': {
      sample(TINKER_SAMPLES.gliss, { offset: 0.2, duration: 0.47, gain: 0.3, verb: 0.15 });
      const r = mtof(58);
      [0, 4, 7, 12].forEach((n, i) => mallet(semi(r, n + 12), 0.4 + i * 0.03, 0.16, 0.55, -0.25 + i * 0.17));
      tone({ at: 0.4, f: r / 2, type: 'sine', gain: 0.2, a: 0.004, d: 0.45, r: 0.15 });
      sample(TINKER_SAMPLES.popper, { at: 0.36, gain: 0.55, verb: 0.15 });
      break;
    }
    case 'land':
      sample(TINKER_SAMPLES.glock, { gain: 0.5, pan: 0.2, verb: 0.2 });
      sample(TINKER_SAMPLES.cheer, { at: 0.06, gain: 0.4 });
      tok(0.7, 0, 0.9);
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [30],
  charge: [12, 40, 12],
  position: [20],
  flood: [40],
  flip: [80, 50, 160],
  land: [30],
};

export function playTinkerPack(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`tkr-po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/* ------------------------------------------------------------------ squad reveal */

export type TinkerRevealCue = { kind: 'intro' } | { kind: 'slide'; i: number } | { kind: 'place'; i: number; power: number } | { kind: 'lockup' };

function introVoice() {
  slide(0, 1, -0.3);
  tok(0.6, 0.22, 0.8);
  const r = mtof(55);
  [0, 7, 12, 16].forEach((n, i) => mallet(semi(r, n + 12), 0.5 + i * 0.07, 0.13, 0.5, -0.3 + i * 0.2));
  tone({ at: 0.5, f: r / 2, type: 'sine', gain: 0.22, a: 0.004, d: 0.6, r: 0.2 });
}

/** A part clicks into its socket: a wooden tok, a tiny solder hiss and the next note of the run. */
function placeVoice(i: number, power: number) {
  tok(0.8 + 0.3 * power, 0, 0.9 + power * 0.25);
  noise({ at: 0.01, gain: 0.05, a: 0.001, d: 0.06, r: 0.04, rate: 1.8, filter: { type: 'highpass', f: 7000 } });
  const step = Math.min(14, i);
  const note = 64 + Math.floor(step / 5) * 12 + PENTA[step % 5];
  mallet(mtof(note), 0.012, 0.1 + 0.05 * power, 0.3, ((i % 3) - 1) * 0.35);
}

function lockupVoice() {
  const r = mtof(58);
  [0, 4, 7].forEach((n, i) => mallet(semi(r, n + 12), i * 0.012, 0.15, 0.12, -0.2 + i * 0.2));
  [0, 4, 7, 12].forEach((n, i) => mallet(semi(r, n + 12), 0.15 + i * 0.03, 0.17, 0.6, -0.25 + i * 0.17));
  tone({ at: 0.15, f: r / 2, type: 'sine', gain: 0.22, a: 0.004, d: 0.5, r: 0.15 });
  sample(TINKER_SAMPLES.glock, { at: 0.02, gain: 0.55, pan: 0.2, verb: 0.2 });
  sample(TINKER_SAMPLES.cheer, { at: 0.1, gain: 0.6 });
  sample(TINKER_SAMPLES.popper, { at: 0.05, gain: 0.6, verb: 0.15 });
}

export function playTinkerReveal(cue: TinkerRevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'slide' || cue.kind === 'place' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`tkr-sr:${id}:${key}`, 60000)) return;
  try {
    if (cue.kind === 'intro') introVoice();
    else if (cue.kind === 'slide') slide(0, 0.7, cue.i % 2 ? 0.4 : -0.4);
    else if (cue.kind === 'place') placeVoice(cue.i, cue.power);
    else lockupVoice();
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate || cue.kind === 'slide') return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [100, 60, 160] : [50]);
  else if (cue.kind === 'place') haptic(m ? [Math.round(35 + 30 * cue.power)] : [Math.round(15 + 12 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 240] : [60, 50, 120]);
}
