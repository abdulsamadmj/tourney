/**
 * Hammer Price sounds for the randomiser round and the squad reveal: the saleroom's own voice
 * (wood knocks, the CC0 gavel recording, the room's cheer and the brass fanfare from ../sfx).
 * Synth helpers only (src/lib/sfx); each cue claimed once per key so remounts never double it.
 */
import { chord, claimOnce, fm, mtof, noise, preloadSamples, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '@/features/auction/rounds/timing';
import { HAMMER_SAMPLES } from '../sfx';

export const preloadHammerSamples = () => preloadSamples(Object.values(HAMMER_SAMPLES));

/** Wood knock: bandpassed click over a falling thump (the theme's own recipe). */
function knock(at: number, gain = 1, pitch = 0, verb = 0.25) {
  const p = Math.pow(2, pitch / 12);
  noise({ at, gain: 0.45 * gain, a: 0.001, d: 0.035, r: 0.02, filter: { type: 'bandpass', f: 1900 * p, q: 1.4 }, verb });
  tone({ at, f: 210 * p, to: 92 * p, glide: 0.06, gain: 0.55 * gain, a: 0.001, d: 0.085, r: 0.03, verb: verb * 0.6 });
}

/** Card stock sliding over baize, then a soft felt landing. */
function cardSlide(at = 0, gain = 1) {
  noise({ at, gain: 0.12 * gain, a: 0.06, d: 0.2, r: 0.05, filter: { type: 'bandpass', f: 1100, to: 520, q: 1.1 }, verb: 0.2 });
  tone({ at: at + 0.26, f: 130, to: 72, glide: 0.08, gain: 0.32 * gain, a: 0.002, d: 0.12, r: 0.04 });
  noise({ at: at + 0.26, gain: 0.1 * gain, a: 0.002, d: 0.05, r: 0.02, filter: { type: 'lowpass', f: 500 } });
}

/** The gavel on the block: the real recording plus a low boom for weight. */
function gavel(at = 0, gain = 1, rate = 1, boom = 1) {
  sample(HAMMER_SAMPLES.gavel, { at, gain, rate, verb: 0.35 });
  tone({ at, f: 62, to: 38, glide: 0.45, gain: 0.5 * boom, a: 0.002, d: 0.5, r: 0.1 });
}

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      cardSlide();
      break;
    case 'charge':
      // The room hushes; "going once": a light knock.
      noise({ gain: 0.09, a: 0.5, d: 0.3, r: 0.2, filter: { type: 'lowpass', f: 700, to: 220 }, rate: 0.6 });
      tone({ f: 48, to: 58, type: 'sine', gain: 0.18, a: 0.6, d: 0.3, r: 0.2 });
      knock(0.12, 0.55);
      break;
    case 'position':
      // "Going twice": a firmer knock, a step higher; the position tab flicks onto the card.
      knock(0, 0.7, 2);
      noise({ at: 0.03, gain: 0.22, a: 0.0006, d: 0.016, r: 0.01, filter: { type: 'bandpass', f: 2300, q: 1.6 }, verb: 0.2 });
      break;
    case 'flood': {
      // The bidder's paddle snaps up: an air swish, a card-stock flick, a low brass chord.
      noise({ gain: 0.16, a: 0.05, d: 0.08, r: 0.03, filter: { type: 'bandpass', f: 700, to: 2600, q: 1.1 }, pan: 0.2 });
      noise({ at: 0.11, gain: 0.3, a: 0.0006, d: 0.016, r: 0.01, filter: { type: 'bandpass', f: 2300, q: 1.6 }, verb: 0.2 });
      const r = mtof(45);
      chord([0, 7, 12].map(n => semi(r, n)), { at: 0.1, type: 'sawtooth', gain: 0.09, a: 0.08, d: 0.5, s: 0.4, hold: 0.2, r: 0.4, filter: { type: 'lowpass', f: 900, to: 1600 }, verb: 0.4 });
      break;
    }
    case 'flip':
      // Knocked down: the gavel, the room erupts.
      gavel(0, 1);
      noise({ gain: 0.16, a: 0.004, d: 0.25, r: 0.2, filter: { type: 'lowpass', f: 1400, to: 300 }, verb: 0.4 });
      sample(HAMMER_SAMPLES.cheer, { at: 0.05, gain: 0.42, verb: 0.15, duration: 2.6 });
      break;
    case 'land': {
      // The lot plate lands on the strap: a quick quiet knock and one warm chord, a short fanfare.
      sample(HAMMER_SAMPLES.gavel, { gain: 0.3, rate: 1.3, verb: 0.2 });
      const root = mtof(55);
      chord([0, 7, 12, 16].map(n => semi(root, n)), { at: 0.01, type: 'sawtooth', gain: 0.1, a: 0.01, d: 0.5, s: 0.3, hold: 0.2, r: 0.8, filter: { type: 'lowpass', f: 1800, to: 800 }, verb: 0.4 });
      sample(HAMMER_SAMPLES.fanfare, { at: 0.06, gain: 0.4, verb: 0.2, duration: 1.6 });
      break;
    }
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [20],
  charge: [12],
  position: [18],
  flood: [30, 40, 30],
  flip: [110, 50, 160],
  land: [40],
};

export function playHammerPack(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`hmr-po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

export type HammerRevealCue =
  | { kind: 'intro' }
  | { kind: 'curtain' }
  | { kind: 'whoosh'; i: number }
  | { kind: 'slam'; i: number; power: number }
  | { kind: 'lockup' };

function revealVoice(cue: HammerRevealCue) {
  switch (cue.kind) {
    case 'intro':
      // The catalogue plate drops on its chains: a knock and a low swell.
      knock(0.2, 0.8, -3, 0.4);
      tone({ at: 0.2, f: 70, to: 36, glide: 0.6, type: 'sine', gain: 0.6, a: 0.003, d: 0.7, r: 0.2 });
      break;
    case 'curtain':
      // Velvet drawn back.
      noise({ gain: 0.16, a: 0.25, d: 0.35, r: 0.2, filter: { type: 'bandpass', f: 500, to: 1400, q: 0.7 }, verb: 0.3, pan: -0.4 });
      noise({ gain: 0.16, a: 0.25, d: 0.35, r: 0.2, filter: { type: 'bandpass', f: 520, to: 1500, q: 0.7 }, verb: 0.3, pan: 0.4 });
      fm({ at: 0.4, f: mtof(69), ratio: 3.5, index: 1.2, gain: 0.04, a: 0.004, d: 0.6, r: 0.3, verb: 0.5 });
      break;
    case 'whoosh': {
      const f = 700 + (cue.i % 3) * 220;
      noise({ gain: 0.12, a: 0.18, d: 0.05, r: 0.04, filter: { type: 'bandpass', f, to: f * 3.4, q: 1.3 }, pan: cue.i % 2 ? 0.4 : -0.4, verb: 0.15 });
      break;
    }
    case 'slam':
      gavel(0, 0.55 + 0.4 * cue.power, 1.12 - 0.22 * cue.power, 0.6 + 0.5 * cue.power);
      noise({ gain: 0.12, a: 0.002, d: 0.06, r: 0.03, filter: { type: 'lowpass', f: 600 } });
      break;
    case 'lockup': {
      gavel(0, 1, 0.8, 1.4);
      sample(HAMMER_SAMPLES.cheer, { at: 0.04, gain: 0.55, verb: 0.15 });
      sample(HAMMER_SAMPLES.fanfare, { at: 0.1, gain: 0.55, verb: 0.2 });
      const r = mtof(48);
      chord([0, 7, 12, 16, 19].map(n => semi(r, n)), { at: 0.05, type: 'sawtooth', gain: 0.1, a: 0.05, d: 1.2, s: 0.35, hold: 0.5, r: 1.2, filter: { type: 'lowpass', f: 1200, to: 3000 }, verb: 0.5 });
      break;
    }
  }
}

export function playHammerReveal(cue: HammerRevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'whoosh' || cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`hmr-sr:${id}:${key}`, 60000)) return;
  try {
    revealVoice(cue);
  } catch {
    /* sound never breaks the screen */
  }
  if (!opts.vibrate || cue.kind === 'whoosh' || cue.kind === 'curtain') return;
  const m = opts.mine;
  if (cue.kind === 'intro') haptic(m ? [120, 60, 200] : [60]);
  else if (cue.kind === 'slam') haptic(m ? [Math.round(45 + 35 * cue.power)] : [Math.round(18 + 14 * cue.power)]);
  else haptic(m ? [80, 40, 160, 50, 260] : [60, 50, 120]);
}
