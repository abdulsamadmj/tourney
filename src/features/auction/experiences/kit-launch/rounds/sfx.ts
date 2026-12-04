/**
 * Kit Launch sounds for the randomiser round and the squad reveal: the product-film palette of
 * ../sfx (soft sub-drops, glassy ticks, the camera shutter, the CC0 riser / bass / shimmer /
 * cheer). Synth helpers only (src/lib/sfx); each cue claimed once per key.
 */
import { claimOnce, fm, mtof, noise, preloadSamples, sample, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '@/features/auction/rounds/timing';
import { KIT_SAMPLES } from '../sfx';

export const preloadKitRoundSamples = () => preloadSamples(Object.values(KIT_SAMPLES));

function subDrop(gain = 1, at = 0, from = 92, to = 46, d = 0.2) {
  tone({ at, f: from, to, glide: d * 0.8, type: 'sine', gain: 0.55 * gain, a: 0.003, d, r: 0.06 });
}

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

/** A flashbulb: the shutter plus the bright exhale of the flash. */
function flashbulb(gain = 1, at = 0) {
  shutter(gain, at);
  noise({ at: at + 0.05, gain: 0.08 * gain, a: 0.006, d: 0.12, r: 0.1, filter: { type: 'highpass', f: 5200, to: 9000 }, verb: 0.3 });
}

/** Studio lamp switching on: a heavy clunk with a short hum. */
function lamp(at = 0) {
  noise({ at, gain: 0.2, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 900, q: 1.2 } });
  tone({ at, f: 110, to: 70, glide: 0.05, type: 'sine', gain: 0.3, a: 0.001, d: 0.09, r: 0.04 });
  tone({ at: at + 0.02, f: 100, type: 'sawtooth', gain: 0.012, a: 0.02, d: 0.3, r: 0.2, filter: { type: 'lowpass', f: 600 } });
}

/** Fabric swish (the shirt dyed / turned). */
function fabric(at = 0, gain = 1) {
  noise({ at, gain: 0.14 * gain, a: 0.06, d: 0.22, r: 0.08, filter: { type: 'bandpass', f: 2200, to: 900, q: 0.8 }, verb: 0.15 });
}

function packVoice(step: PackStep, riserS: number) {
  switch (step) {
    case 'drop':
      shutter(0.8);
      fabric(0.05, 0.8);
      glass(93, 0.5, 0.32, 0.2);
      subDrop(0.5, 0.32, 80, 44, 0.16);
      break;
    case 'charge':
      lamp(0);
      lamp(0.22);
      break;
    case 'position':
      noise({ gain: 0.18, a: 0.0008, d: 0.015, r: 0.01, filter: { type: 'bandpass', f: 2600, q: 1.6 } });
      glass(88, 0.8, 0.02);
      sample(KIT_SAMPLES.riser, { at: 0.05, gain: 0.3, verb: 0.2, duration: riserS });
      break;
    case 'flood':
      fabric(0, 1.2);
      subDrop(0.8, 0.05, 86, 42, 0.24);
      [76, 80, 83].forEach((m, i) => glass(m, 0.5, 0.06 + i * 0.03, 0.4));
      break;
    case 'flip':
      flashbulb(1);
      flashbulb(0.7, 0.16);
      sample(KIT_SAMPLES.bass, { gain: 0.6, duration: 0.8 });
      tone({ f: 64, to: 36, glide: 0.25, type: 'sine', gain: 0.8, a: 0.002, d: 0.35, r: 0.12 });
      sample(KIT_SAMPLES.shimmer, { at: 0.01, gain: 0.3, verb: 0.35 });
      break;
    case 'land':
      glass(91, 0.8);
      glass(98, 0.5, 0.08, 0.4);
      sample(KIT_SAMPLES.cheer, { at: 0.04, gain: 0.26, duration: 1.4 });
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [20],
  charge: [12, 60, 12],
  position: [18],
  flood: [40, 40, 40],
  flip: [90, 50, 180],
  land: [40],
};

export function playKitPack(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean; riserS: number }): void {
  if (!opts.sound || !claimOnce(`klr-po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step, opts.riserS);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

export type KitRevealCue = { kind: 'intro' } | { kind: 'open' } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

function revealVoice(cue: KitRevealCue) {
  switch (cue.kind) {
    case 'intro':
      shutter(0.9);
      subDrop(1, 0.02, 70, 34, 0.5);
      break;
    case 'open':
      shutter(0.7);
      lamp(0.12);
      glass(91, 0.6, 0.12, 0.3);
      break;
    case 'slam':
      flashbulb(0.7 + 0.3 * cue.power);
      subDrop(0.6 + 0.4 * cue.power, 0, 80 + cue.power * 10, 40, 0.18);
      glass(84 + (cue.i % 5) * 2, 0.5 + 0.3 * cue.power, 0.02, 0.25);
      break;
    case 'lockup':
      shutter(1);
      sample(KIT_SAMPLES.bass, { at: 0.2, gain: 0.65, duration: 0.8 });
      tone({ at: 0.2, f: 64, to: 34, glide: 0.3, type: 'sine', gain: 0.85, a: 0.002, d: 0.4, r: 0.12 });
      sample(KIT_SAMPLES.shimmer, { at: 0.21, gain: 0.32, verb: 0.35 });
      sample(KIT_SAMPLES.cheer, { at: 0.3, gain: 0.4 });
      flashbulb(0.8, 0.5);
      flashbulb(0.6, 0.75);
      break;
  }
}

export function playKitReveal(cue: KitRevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`klr-sr:${id}:${key}`, 60000)) return;
  try {
    revealVoice(cue);
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate || cue.kind === 'open') return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [120, 60, 200] : [60]);
  else if (cue.kind === 'slam') haptic(m ? [Math.round(45 + 35 * cue.power)] : [Math.round(18 + 14 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 260] : [60, 50, 120]);
}
