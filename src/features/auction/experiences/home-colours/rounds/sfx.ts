/**
 * Home Colours rounds sound: the terrace. Big toms, a drum roll, the crowd's "ohh", claps on every
 * squad card and the stadium roar with the goal horn for the big moments (the theme's own CC0
 * recordings). Synth helpers only; each cue is claimed once per key; vibration only on phones.
 */
import { claimOnce, mtof, noise, sample, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '@/features/auction/rounds/timing';
import { HOME_SAMPLES } from '../sfx';

/** A floor/rack tom with an arena tail. */
function tom(midi: number, at = 0, gain = 1) {
  const f = mtof(midi);
  noise({ at, gain: 0.22 * gain, a: 0.0006, d: 0.016, r: 0.01, filter: { type: 'highpass', f: 1800 } });
  tone({ at, f: f * 1.55, to: f, glide: 0.06, type: 'sine', gain: 0.7 * gain, a: 0.001, d: 0.32, r: 0.12, verb: 0.35 });
  tone({ at, f: f * 2.3, to: f * 1.6, glide: 0.05, type: 'triangle', gain: 0.12 * gain, a: 0.001, d: 0.09, r: 0.05 });
  noise({ at, gain: 0.2 * gain, a: 0.001, d: 0.14, r: 0.08, rate: 0.7, filter: { type: 'lowpass', f: 900, to: 300 }, verb: 0.4 });
}

/** The crowd's "ohh". */
function ohh(at = 0, gain = 1) {
  noise({ at, gain: 0.2 * gain, a: 0.12, d: 0.25, s: 0.6, hold: 0.25, r: 0.55, rate: 0.85, filter: { type: 'bandpass', f: 420, to: 560, q: 2.2 }, verb: 0.55, pan: -0.35 });
  noise({ at: at + 0.04, gain: 0.14 * gain, a: 0.14, d: 0.25, s: 0.55, hold: 0.22, r: 0.5, filter: { type: 'bandpass', f: 820, to: 700, q: 2.6 }, verb: 0.55, pan: 0.35 });
}

/** A swell of the whole stand (breath of noise rising). */
function swell(at = 0, dur = 1, gain = 1) {
  noise({ at, gain: 0.16 * gain, a: dur, d: 0.2, r: 0.4, filter: { type: 'bandpass', f: 500, to: 900, q: 0.7 }, verb: 0.5, pan: -0.3 });
  noise({ at: at + 0.05, gain: 0.12 * gain, a: dur, d: 0.2, r: 0.4, filter: { type: 'bandpass', f: 1300, to: 1700, q: 0.8 }, verb: 0.5, pan: 0.3 });
}

/** Terrace clap: a few hands, slightly apart. */
function clap(at = 0, gain = 1, pan = 0) {
  for (let i = 0; i < 3; i++) {
    noise({ at: at + i * 0.011, gain: 0.2 * gain, a: 0.0008, d: 0.03, r: 0.03, filter: { type: 'bandpass', f: 1250 + i * 260, q: 1.4 }, verb: 0.35, pan });
  }
}

const crash = (at = 0, gain = 1) => noise({ at, gain: 0.12 * gain, a: 0.002, d: 0.35, r: 0.3, filter: { type: 'highpass', f: 5000 }, verb: 0.4 });

/* ------------------------------------------------------------------ pack opening */

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      sample(HOME_SAMPLES.drum, { gain: 0.7, verb: 0.2 });
      tom(36, 0, 0.7);
      break;
    case 'charge':
      // the drum roll: toms closing in, the crowd leaning forward
      [0, 0.16, 0.3, 0.42, 0.52, 0.6, 0.67, 0.73].forEach((at, i) => tom(41 + Math.floor(i / 2), at, 0.45 + i * 0.05));
      swell(0, 0.75, 0.9);
      break;
    case 'position':
      tom(43, 0, 0.9);
      tom(47, 0.1, 0.9);
      ohh(0.06, 0.8);
      break;
    case 'flood':
      tom(38, 0, 1);
      crash(0, 1);
      swell(0, 0.5, 1.2);
      break;
    case 'flip':
      sample(HOME_SAMPLES.drum, { gain: 0.9, verb: 0.2 });
      sample(HOME_SAMPLES.roar, { at: 0.04, gain: 0.45 });
      crash(0, 1.1);
      break;
    case 'land':
      sample(HOME_SAMPLES.horn, { gain: 0.42, duration: 1.8 });
      tom(43, 0, 0.6);
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [40],
  charge: [15, 60, 15, 50, 15, 40, 15],
  position: [25],
  flood: [60, 40, 60],
  flip: [100, 50, 200],
  land: [40],
};

export function playHomePack(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`hcr-po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/* ------------------------------------------------------------------ squad reveal */

export type HomeRevealCue = { kind: 'intro' } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

function introVoice() {
  // the stand raises its cards: drums on the beat, the crowd building, a roar as it completes
  [0, 0.3, 0.6, 0.9].forEach((at, i) => tom(38 + i * 2, at, 0.8));
  swell(0, 1.1, 1.1);
  sample(HOME_SAMPLES.drum, { at: 1.15, gain: 0.8, verb: 0.2 });
  sample(HOME_SAMPLES.roar, { at: 1.15, gain: 0.32 });
}

function slamVoice(i: number, power: number) {
  tom(40 + Math.round(power * 9), 0, 0.85 + 0.25 * power);
  clap(0.01, 0.8 + 0.4 * power, ((i % 3) - 1) * 0.4);
  if (i % 3 === 2) ohh(0.05, 0.5 + 0.4 * power);
}

function lockupVoice() {
  sample(HOME_SAMPLES.drum, { gain: 0.9, verb: 0.2 });
  sample(HOME_SAMPLES.horn, { at: 0.02, gain: 0.5 });
  sample(HOME_SAMPLES.roar, { at: 0.08, gain: 0.55 });
  crash(0, 1.2);
  tom(36, 0, 0.8);
}

export function playHomeReveal(cue: HomeRevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'slam' ? `slam:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`hcr-sr:${id}:${key}`, 60000)) return;
  try {
    if (cue.kind === 'intro') introVoice();
    else if (cue.kind === 'slam') slamVoice(cue.i, cue.power);
    else lockupVoice();
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate) return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [120, 60, 200] : [60]);
  else if (cue.kind === 'slam') haptic(m ? [Math.round(45 + 35 * cue.power)] : [Math.round(18 + 14 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 260] : [60, 50, 120]);
}
