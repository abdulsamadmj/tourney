/**
 * Matchday Press rounds sound: a print room. Pack: the sheet arrives, the press rolls (a clatter
 * of type over a drum rumble) and STOP PRESS is stamped, a ticket thunk for the position, the
 * riso drum for the team colour, the roller again for the photo and headline, then the SIGNED
 * stamp, the brass fanfare and the cheer. Reveal: the page turn and press for the back page, a
 * paper swish and a sticker slap per player (heavier through the squad), the stamp and fanfare on
 * the lockup. Shared synth helpers plus the theme's CC0 recordings; claimed once per key; nothing
 * plays (and nothing vibrates) when sound is off.
 */
import { claimOnce, mtof, noise, preloadSamples, sample, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '../../../rounds/timing';
import { PRESS_SAMPLES } from '../sfx';

/** The SIGNED stamp's contact sits ~0.13 s into the recording. */
export const STAMP_LEAD = 0.13;

export function preloadPressRounds(): void {
  preloadSamples(Object.values(PRESS_SAMPLES));
}

function thunk(gain = 1, at = 0, pitch = 110) {
  tone({ at, f: pitch, to: pitch * 0.55, glide: 0.06, type: 'sine', gain: 0.6 * gain, a: 0.001, d: 0.09, r: 0.04 });
  noise({ at, gain: 0.34 * gain, a: 0.0008, d: 0.035, r: 0.02, filter: { type: 'lowpass', f: 900 }, rate: 0.7 });
  noise({ at: at + 0.004, gain: 0.16 * gain, a: 0.0005, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 2600, q: 1.2 } });
}

function slam(at = 0, gain = 1) {
  tone({ at, f: 92, to: 44, glide: 0.12, type: 'sine', gain: 0.95 * gain, a: 0.001, d: 0.22, r: 0.1 });
  noise({ at, gain: 0.55 * gain, a: 0.0006, d: 0.07, r: 0.04, filter: { type: 'lowpass', f: 700, to: 180 }, rate: 0.6 });
  noise({ at: at + 0.003, gain: 0.28 * gain, a: 0.0005, d: 0.02, r: 0.012, filter: { type: 'bandpass', f: 1900, q: 1.4 } });
}

/** The press rolling: a run of type clacks over a drum rumble, `d` seconds long. */
function press(at = 0, d = 0.8, gain = 1) {
  const n = Math.round(d / 0.055);
  for (let i = 0; i < n; i++) {
    noise({ at: at + i * 0.055 + (i % 2) * 0.006, gain: (0.12 + (i % 4 === 0 ? 0.06 : 0)) * gain, a: 0.0005, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 2400 + (i % 3) * 500, q: 2 }, pan: (i % 2 ? 0.2 : -0.2) });
  }
  tone({ at, f: 48, to: 56, type: 'sine', gain: 0.3 * gain, a: 0.08, d: d * 0.6, s: 0.6, r: 0.12 });
  noise({ at, gain: 0.07 * gain, a: 0.1, d: d, s: 0.5, r: 0.1, filter: { type: 'lowpass', f: 500 }, rate: 0.5 });
}

function pageTurn(at = 0) {
  noise({ at, gain: 0.16, a: 0.05, d: 0.18, r: 0.06, filter: { type: 'bandpass', f: 900, to: 4200, q: 0.8 }, pan: -0.3 });
  noise({ at: at + 0.06, gain: 0.08, a: 0.03, d: 0.14, r: 0.05, filter: { type: 'highpass', f: 3000, to: 7000 }, pan: 0.2 });
  noise({ at: at + 0.22, gain: 0.18, a: 0.002, d: 0.04, r: 0.03, filter: { type: 'lowpass', f: 1200 }, rate: 0.7 });
}

function swish(i: number) {
  noise({ gain: 0.12, a: 0.42, d: 0.05, r: 0.05, filter: { type: 'bandpass', f: 700 + (i % 3) * 300, to: 5200, q: 0.9 }, pan: i % 2 ? 0.45 : -0.45 });
}

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      pageTurn(0);
      thunk(0.5, 0.32, 90);
      break;
    case 'charge':
      press(0, 0.7);
      // STOP PRESS stamped as the roller clears the page (visual at +0.72 s)
      sample(PRESS_SAMPLES.stamp, { at: 0.72 - STAMP_LEAD, gain: 0.85, verb: 0.12 });
      tone({ at: 0.72, f: 88, to: 44, glide: 0.1, type: 'sine', gain: 0.45, a: 0.001, d: 0.16, r: 0.06 });
      break;
    case 'position':
      thunk(1, 0, 120);
      break;
    case 'flood':
      slam(0, 0.8);
      break;
    case 'flip':
      press(0, 0.5, 0.9);
      thunk(0.7, 0.5, 140);
      break;
    case 'land':
      sample(PRESS_SAMPLES.stamp, { at: 0, gain: 1, verb: 0.15 });
      tone({ at: STAMP_LEAD, f: 90, to: 46, glide: 0.1, type: 'sine', gain: 0.5, a: 0.001, d: 0.18, r: 0.08 });
      sample(PRESS_SAMPLES.fanfare, { at: 0.2, gain: 0.7, verb: 0.2 });
      sample(PRESS_SAMPLES.cheer, { at: 0.22, gain: 0.45, verb: 0.1 });
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [20],
  charge: [10, 40, 10, 40, 10, 40, 60],
  position: [24],
  flood: [50, 40, 50],
  flip: [30, 30, 30, 30, 120],
  land: [90, 50, 180],
};

export function playPackStep(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`mppo:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/* ------------------------------------------------------------------ squad reveal */

export type RevealCue = { kind: 'intro' } | { kind: 'whoosh'; i: number } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

function revealVoice(cue: RevealCue) {
  if (cue.kind === 'intro') {
    pageTurn(0);
    press(0.3, 0.6);
    slam(0.95, 0.9);
    tone({ at: 0.95, f: mtof(43), type: 'triangle', gain: 0.1, a: 0.01, d: 0.6, r: 0.3, verb: 0.3 });
  } else if (cue.kind === 'whoosh') {
    swish(cue.i);
  } else if (cue.kind === 'slam') {
    // the sticker slapped down: a pressed thunk, heavier and lower through the squad
    thunk(0.8 + 0.4 * cue.power, 0, 130 - 30 * cue.power);
    slam(0.004, 0.35 + 0.35 * cue.power);
  } else {
    sample(PRESS_SAMPLES.stamp, { at: 0, gain: 1, verb: 0.15 });
    tone({ at: STAMP_LEAD, f: 80, to: 36, glide: 0.2, type: 'sine', gain: 0.6, a: 0.001, d: 0.3, r: 0.1 });
    sample(PRESS_SAMPLES.fanfare, { at: 0.18, gain: 0.75, verb: 0.2 });
    sample(PRESS_SAMPLES.cheer, { at: 0.2, gain: 0.55, verb: 0.1 });
  }
}

export function playRevealCue(cue: RevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'whoosh' || cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`mpsr:${id}:${key}`, 60000)) return;
  try {
    revealVoice(cue);
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate || cue.kind === 'whoosh') return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [120, 60, 200] : [60]);
  else if (cue.kind === 'slam') haptic(m ? [Math.round(45 + 35 * cue.power)] : [Math.round(18 + 14 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 260] : [60, 50, 120]);
}
