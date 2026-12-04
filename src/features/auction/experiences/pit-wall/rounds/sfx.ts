/**
 * Pit Wall rounds sounds: clean telemetry and the start gantry, with the recorded car pass and
 * grandstand (CC0, public/assets/sfx/pit-wall) for the big moments. Synth voices no-op when sound
 * is off or audio is locked; each cue is claimed once per key (StrictMode, remounts).
 */
import { chord, claimOnce, fm, mtof, noise, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '../../../rounds/timing';
import { PIT_SAMPLES } from '../sfx';

/** Radio squelch: band-limited noise with a hard edge. */
function squelch(at = 0, gain = 0.16) {
  noise({ at, gain, a: 0.001, d: 0.045, r: 0.02, filter: { type: 'bandpass', f: 1700, q: 2.2 } });
  tone({ at, f: 3200, type: 'square', gain: 0.02, a: 0.0005, d: 0.006, r: 0.004 });
}

/** One start-light pip (the gantry beep). */
function pip(at = 0, hi = false, gain = 1) {
  const f = hi ? 1320 : 990;
  tone({ at, f, type: 'sine', gain: 0.1 * gain, a: 0.001, d: 0.06, s: 0.3, hold: 0.04, r: 0.03 });
  tone({ at, f: f * 2, type: 'triangle', gain: 0.02 * gain, a: 0.001, d: 0.03, r: 0.02 });
}

/** Telemetry blip, pitched by `n` semitones above the base. */
function blip(at = 0, n = 0, gain = 1) {
  const f = mtof(84 + n);
  noise({ at, gain: 0.14 * gain, a: 0.0006, d: 0.008, r: 0.006, filter: { type: 'highpass', f: 5200 } });
  tone({ at, f: f * 1.06, to: f, glide: 0.012, type: 'square', gain: 0.05 * gain, a: 0.0008, d: 0.06, r: 0.03, filter: { type: 'lowpass', f: 6800 } });
  tone({ at, f: f / 2, type: 'sine', gain: 0.1 * gain, a: 0.001, d: 0.08, r: 0.04 });
}

/** "Purple sector": two bell notes a fourth apart. */
function purple(at = 0, gain = 1) {
  const f = mtof(88);
  fm({ at, f, ratio: 3.5, index: 1.1, gain: 0.07 * gain, a: 0.002, d: 0.35, r: 0.2, verb: 0.35 });
  fm({ at: at + 0.09, f: semi(f, 5), ratio: 3.5, index: 1.1, gain: 0.08 * gain, a: 0.002, d: 0.5, r: 0.3, verb: 0.4 });
}

/** A synth car pass: engine buzz gliding down with a doppler pan, plus air. */
function pass(at = 0, gain = 1, dir = 1) {
  tone({ at, f: 260, to: 150, glide: 0.45, type: 'sawtooth', gain: 0.05 * gain, a: 0.12, d: 0.3, r: 0.1, filter: { type: 'lowpass', f: 1400, to: 600 }, pan: -0.6 * dir });
  tone({ at: at + 0.18, f: 150, to: 120, glide: 0.2, type: 'sawtooth', gain: 0.035 * gain, a: 0.02, d: 0.25, r: 0.1, filter: { type: 'lowpass', f: 900 }, pan: 0.6 * dir });
  noise({ at, gain: 0.12 * gain, a: 0.2, d: 0.2, r: 0.1, filter: { type: 'bandpass', f: 700, to: 3800, q: 0.9 }, pan: 0.4 * dir });
}

function thump(at = 0, gain = 1) {
  tone({ at, f: 120, to: 40, glide: 0.18, type: 'sine', gain: 0.6 * gain, a: 0.002, d: 0.3, r: 0.08 });
  noise({ at, gain: 0.18 * gain, a: 0.001, d: 0.08, r: 0.05, filter: { type: 'lowpass', f: 1200, to: 200 } });
}

function stab(at = 0, root = mtof(60), gain = 1) {
  chord([0, 7, 12, 16].map(n => semi(root, n)), { at, type: 'sawtooth', gain: 0.16 * gain, a: 0.003, d: 0.3, s: 0.12, hold: 0.06, r: 0.25, filter: { type: 'lowpass', f: 5200, to: 1500 }, verb: 0.3, strum: 0.004 });
  tone({ at, f: root / 2, type: 'square', gain: 0.05 * gain, a: 0.003, d: 0.25, r: 0.1, filter: { type: 'lowpass', f: 900 } });
  fm({ at: at + 0.01, f: semi(root, 24), ratio: 3.5, index: 1.4, gain: 0.045 * gain, a: 0.002, d: 0.5, r: 0.2, verb: 0.4 });
}

/* ------------------------------------------------------------------ pack opening */

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      squelch(0, 0.18);
      tone({ at: 0.05, f: 1046, type: 'sine', gain: 0.045, a: 0.004, d: 0.08, s: 0.5, hold: 0.22, r: 0.04, filter: { type: 'bandpass', f: 1100, q: 3 } });
      squelch(0.42, 0.12);
      break;
    case 'charge':
      // five lights, one pip each (160 ms apart, as drawn)
      for (let k = 0; k < 5; k++) pip(k * 0.16, false, 0.9);
      break;
    case 'position':
      blip(0, 4);
      purple(0.05);
      break;
    case 'flood':
      // lights out and away: thump, the car leaves the box
      thump(0, 1);
      sample(PIT_SAMPLES.flyby, { gain: 0.6, duration: 1.6 });
      pass(0.02, 0.9, 1);
      break;
    case 'flip':
      stab(0, mtof(62), 1);
      blip(0.02, 9, 0.8);
      purple(0.1, 0.8);
      break;
    case 'land':
      squelch(0, 0.12);
      pip(0.06, true, 1);
      sample(PIT_SAMPLES.crowd, { at: 0.05, gain: 0.45, duration: 1.8 });
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [20],
  position: [30],
  flood: [80, 40, 40],
  flip: [60, 40, 160],
  land: [30],
};

export function playPitPack(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`pw-po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/* ------------------------------------------------------------------ squad reveal */

export type PitRevealCue = { kind: 'intro' } | { kind: 'whoosh'; i: number } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

/** Intro beats (s): lights on from 0.5 s every 0.3 s, out at 2.1 s (the reveal's introEnd is 2.6 s). */
export const INTRO_LIGHTS = { first: 0.5, every: 0.3, out: 2.1 } as const;

function revealVoice(cue: PitRevealCue) {
  switch (cue.kind) {
    case 'intro':
      squelch(0, 0.16);
      for (let k = 0; k < 5; k++) pip(INTRO_LIGHTS.first + k * INTRO_LIGHTS.every, false, 1);
      thump(INTRO_LIGHTS.out, 1.1);
      sample(PIT_SAMPLES.flyby, { at: INTRO_LIGHTS.out - 0.05, gain: 0.65, duration: 1.8 });
      break;
    case 'whoosh':
      pass(0.1, 0.8, cue.i % 2 ? -1 : 1);
      break;
    case 'slam':
      blip(0, Math.min(14, cue.i), 1);
      tone({ f: 140 + cue.power * 30, to: 44, glide: 0.14, type: 'sine', gain: 0.4 + 0.3 * cue.power, a: 0.001, d: 0.22, r: 0.06 });
      break;
    case 'lockup':
      stab(0, mtof(60), 1.1);
      purple(0.12);
      sample(PIT_SAMPLES.crowd, { at: 0.05, gain: 0.6 });
      pip(0.9, true, 0.9);
      break;
  }
}

export function playPitReveal(cue: PitRevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'whoosh' || cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`pw-sr:${id}:${key}`, 60000)) return;
  try {
    revealVoice(cue);
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate || cue.kind === 'whoosh') return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [120, 60, 200] : [60]);
  else if (cue.kind === 'slam') haptic(m ? [Math.round(40 + 30 * cue.power)] : [Math.round(16 + 12 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 260] : [60, 50, 120]);
}
