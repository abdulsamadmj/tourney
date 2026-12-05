/**
 * Sounds and vibration for the pack opening and the squad reveal. Synth voices (src/lib/sfx)
 * no-op when sound is off or audio is still locked; each cue is claimed once per key so StrictMode
 * and remounts never double it.
 */
import { claimOnce, chord, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from './timing';

/* ------------------------------------------------------------------ pack opening */

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      // whoosh down, then a heavy landing
      noise({ gain: 0.22, a: 0.18, d: 0.08, r: 0.12, filter: { type: 'bandpass', f: 3200, to: 380, q: 1.1 }, verb: 0.25 });
      tone({ at: 0.3, f: 140, to: 42, glide: 0.18, type: 'sine', gain: 0.6, a: 0.002, d: 0.3, r: 0.08 });
      noise({ at: 0.3, gain: 0.25, a: 0.001, d: 0.12, r: 0.05, filter: { type: 'lowpass', f: 1400, to: 200 } });
      break;
    case 'charge':
      // rising energy: saw riser + hiss + a sub swell
      tone({ f: 160, to: 960, glide: 0.8, type: 'sawtooth', gain: 0.06, a: 0.25, d: 0.55, s: 0.7, r: 0.08, filter: { type: 'lowpass', f: 700, to: 4800, q: 4 }, verb: 0.3 });
      tone({ f: 165, to: 990, glide: 0.8, type: 'sawtooth', detune: 14, gain: 0.04, a: 0.25, d: 0.55, s: 0.7, r: 0.08, filter: { type: 'lowpass', f: 700, to: 4800, q: 4 }, verb: 0.3 });
      noise({ gain: 0.1, a: 0.7, d: 0.05, r: 0.08, filter: { type: 'highpass', f: 1800, to: 8000 }, verb: 0.3 });
      tone({ f: 45, to: 70, type: 'sine', gain: 0.25, a: 0.6, d: 0.2, r: 0.1 });
      break;
    case 'position':
      noise({ gain: 0.34, a: 0.001, d: 0.04, r: 0.03, filter: { type: 'bandpass', f: 1900, q: 1.4 } });
      tone({ f: 240, to: 85, glide: 0.06, type: 'sine', gain: 0.55, a: 0.001, d: 0.12, r: 0.04 });
      tone({ at: 0.02, f: mtof(76), type: 'square', gain: 0.05, a: 0.002, d: 0.12, r: 0.06, filter: { type: 'lowpass', f: 3000 } });
      break;
    case 'flood':
      // team colours: a big low boom with a cymbal-ish wash
      tone({ f: 95, to: 32, glide: 0.5, type: 'sine', gain: 0.75, a: 0.003, d: 0.6, r: 0.12 });
      noise({ gain: 0.2, a: 0.004, d: 0.6, r: 0.5, filter: { type: 'highpass', f: 3500, to: 7000 }, verb: 0.5 });
      noise({ gain: 0.16, a: 0.01, d: 0.45, r: 0.3, filter: { type: 'lowpass', f: 900, to: 160 }, verb: 0.4 });
      // reverse swell into the flip
      noise({ at: 0.15, gain: 0.14, a: 0.5, d: 0.02, r: 0.03, filter: { type: 'bandpass', f: 600, to: 5000, q: 0.8 }, verb: 0.2 });
      break;
    case 'flip': {
      const r = mtof(64);
      chord([0, 4, 7, 12, 19, 24].map(n => semi(r, n)), { type: 'sawtooth', gain: 0.16, a: 0.004, d: 0.9, s: 0.15, r: 0.7, filter: { type: 'lowpass', f: 6000, to: 1400 }, verb: 0.55, strum: 0.01 });
      fm({ f: semi(r, 24), ratio: 3.5, index: 2.4, gain: 0.07, a: 0.003, d: 1.1, r: 0.5, verb: 0.6 });
      tone({ f: 110, to: 40, glide: 0.3, type: 'sine', gain: 0.6, a: 0.002, d: 0.4, r: 0.1 });
      noise({ gain: 0.16, a: 0.002, d: 0.5, s: 0.2, hold: 0.2, r: 0.9, filter: { type: 'highpass', f: 5000 }, verb: 0.6 });
      break;
    }
    case 'land':
      // stamp + a bright ping
      tone({ f: 180, to: 60, glide: 0.08, type: 'sine', gain: 0.55, a: 0.001, d: 0.14, r: 0.04 });
      noise({ gain: 0.26, a: 0.001, d: 0.06, r: 0.04, filter: { type: 'bandpass', f: 1200, q: 1 } });
      tone({ at: 0.06, f: mtof(84), type: 'sine', gain: 0.09, a: 0.002, d: 0.35, r: 0.2, verb: 0.45 });
      tone({ at: 0.12, f: mtof(91), type: 'sine', gain: 0.07, a: 0.002, d: 0.35, r: 0.3, verb: 0.45 });
      break;
  }
}

/** Haptic per pack beat on a phone (strong for the reveal moment). */
const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [30],
  position: [20],
  flood: [50, 40, 50],
  flip: [90, 50, 180],
  land: [40],
};

export function playPackStep(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/* ------------------------------------------------------------------ squad reveal */

function introVoice() {
  // sweep up, then the bass hit as the crest lands (0.38 s)
  noise({ gain: 0.2, a: 0.34, d: 0.04, r: 0.05, filter: { type: 'bandpass', f: 300, to: 4200, q: 1.2 }, verb: 0.3 });
  tone({ at: 0.38, f: 75, to: 30, glide: 0.7, type: 'sine', gain: 0.9, a: 0.002, d: 0.9, r: 0.2 });
  tone({ at: 0.38, f: 150, to: 60, glide: 0.25, type: 'triangle', gain: 0.35, a: 0.002, d: 0.3, r: 0.1 });
  noise({ at: 0.38, gain: 0.32, a: 0.001, d: 0.25, r: 0.2, filter: { type: 'lowpass', f: 2400, to: 150 }, verb: 0.5 });
  const r = mtof(45);
  chord([0, 7, 12, 19].map(n => semi(r, n)), { at: 0.4, type: 'sawtooth', gain: 0.14, a: 0.005, d: 1.2, s: 0.2, r: 1, filter: { type: 'lowpass', f: 2600, to: 500 }, verb: 0.6, strum: 0.01 });
}

function whooshVoice(i: number) {
  const f = 500 + (i % 3) * 250;
  noise({ gain: 0.16, a: 0.4, d: 0.06, r: 0.06, filter: { type: 'bandpass', f, to: f * 7, q: 1.6 }, pan: i % 2 ? 0.5 : -0.5, verb: 0.2 });
}

/** A slam: sub thud, a crack, a ring tail. `power` 0..1 grows through the squad. */
function slamVoice(i: number, power: number) {
  const g = 0.55 + 0.3 * power;
  tone({ f: 130 + power * 30, to: 36, glide: 0.16, type: 'sine', gain: g, a: 0.001, d: 0.32, r: 0.08 });
  noise({ gain: 0.32 + 0.12 * power, a: 0.001, d: 0.08, r: 0.05, filter: { type: 'bandpass', f: 1500 + power * 800, q: 0.9 } });
  noise({ gain: 0.18, a: 0.002, d: 0.3, r: 0.25, filter: { type: 'lowpass', f: 700, to: 120 }, verb: 0.45 });
  tone({ f: mtof(72 + (i % 5) * 2), type: 'triangle', gain: 0.05 + 0.04 * power, a: 0.002, d: 0.3, r: 0.25, verb: 0.5 });
}

function lockupVoice() {
  // crowd roar: band-limited noise swelling in, layered; brass-ish chord; big boom
  noise({ gain: 0.26, a: 0.7, d: 0.4, s: 0.7, hold: 1.4, r: 2.2, filter: { type: 'bandpass', f: 520, to: 900, q: 0.6 }, verb: 0.55, pan: -0.3 });
  noise({ at: 0.1, gain: 0.2, a: 0.8, d: 0.4, s: 0.7, hold: 1.3, r: 2.2, filter: { type: 'bandpass', f: 1300, to: 1700, q: 0.8 }, verb: 0.55, pan: 0.3, rate: 0.8 });
  noise({ gain: 0.18, a: 0.6, d: 0.6, s: 0.5, hold: 1.2, r: 2, filter: { type: 'lowpass', f: 260 }, verb: 0.3 });
  tone({ f: 70, to: 28, glide: 1, type: 'sine', gain: 0.85, a: 0.002, d: 1.2, r: 0.3 });
  const r = mtof(48);
  chord([0, 7, 12, 16, 19, 24].map(n => semi(r, n)), { type: 'sawtooth', gain: 0.15, a: 0.06, d: 1.4, s: 0.35, hold: 0.6, r: 1.4, filter: { type: 'lowpass', f: 1200, to: 4200 }, verb: 0.6, strum: 0.02 });
  fm({ at: 0.05, f: semi(r, 36), ratio: 3.5, index: 2, gain: 0.05, a: 0.003, d: 1.5, r: 0.6, verb: 0.7 });
}

export type RevealCue = { kind: 'intro' } | { kind: 'whoosh'; i: number } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

export function playRevealCue(cue: RevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'whoosh' || cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`sr:${id}:${key}`, 60000)) return;
  try {
    if (cue.kind === 'intro') introVoice();
    else if (cue.kind === 'whoosh') whooshVoice(cue.i);
    else if (cue.kind === 'slam') slamVoice(cue.i, cue.power);
    else lockupVoice();
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate || cue.kind === 'whoosh') return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [120, 60, 200] : [60]);
  else if (cue.kind === 'slam') haptic(m ? [Math.round(45 + 35 * cue.power)] : [Math.round(18 + 14 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 260] : [60, 50, 120]);
}
