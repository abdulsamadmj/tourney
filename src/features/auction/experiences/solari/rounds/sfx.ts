/**
 * Solari rounds sounds: the board's own mechanics. Flap clatter (bandpassed noise + a tiny pitched
 * body), heavier landing flaps, the departure-board chime, the recorded flap board and applause
 * (CC0, public/assets/sfx/solari). Synth voices no-op when sound is off or audio is locked; each cue
 * is claimed once per key so StrictMode and remounts never double it.
 */
import { claimOnce, fm, mtof, noise, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '../../../rounds/timing';
import { SOLARI_SAMPLES } from '../sfx';

function flap(at: number, gain = 1, bright = 0) {
  const f = 2300 + bright * 900 + Math.random() * 500;
  noise({ at, gain: 0.3 * gain, a: 0.0006, d: 0.014, r: 0.008, filter: { type: 'bandpass', f, q: 2.2 }, pan: (Math.random() - 0.5) * 0.6 });
  tone({ at, f: 900 + Math.random() * 160, to: 520, glide: 0.012, type: 'triangle', gain: 0.07 * gain, a: 0.0005, d: 0.018, r: 0.01 });
}

/** n flaps over `span` s, thinning out like a drum spinning down. */
function clatter(n: number, span: number, gain = 1, at = 0) {
  for (let i = 0; i < n; i++) {
    const t = at + span * Math.pow(i / Math.max(1, n - 1), 0.8);
    flap(t, gain * (0.6 + 0.4 * Math.random()), i / n);
  }
}

/** The last flap of a row: heavier, with a wooden body. */
function landFlap(at = 0, gain = 1) {
  noise({ at, gain: 0.34 * gain, a: 0.0006, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 1500, q: 1.4 } });
  tone({ at, f: 220, to: 90, glide: 0.04, type: 'sine', gain: 0.32 * gain, a: 0.001, d: 0.09, r: 0.04 });
}

/** Departure-board chime: soft FM bells, rising triad. */
function chime(at = 0, base = 72, gain = 1) {
  [0, 4, 7].forEach((n, i) => {
    const f = semi(mtof(base), n);
    fm({ at: at + i * 0.16, f, ratio: 3.01, index: 1.4, indexTo: 0.3, gain: 0.08 * gain, a: 0.003, d: 0.85, r: 0.5, verb: 0.5 });
    tone({ at: at + i * 0.16, f: f / 2, type: 'sine', gain: 0.045 * gain, a: 0.004, d: 0.6, r: 0.35, verb: 0.35 });
  });
}

/* ------------------------------------------------------------------ pack opening */

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      // the board wakes: one sweep of flaps, a housing thump
      clatter(12, 0.38, 0.9);
      tone({ f: 120, to: 50, glide: 0.12, type: 'sine', gain: 0.35, a: 0.002, d: 0.18, r: 0.06 });
      break;
    case 'charge':
      // every drum hunting
      clatter(30, 0.8, 0.75);
      noise({ gain: 0.05, a: 0.5, d: 0.25, r: 0.05, filter: { type: 'bandpass', f: 2600, q: 0.8 } });
      break;
    case 'position':
      landFlap(0, 1.3);
      clatter(4, 0.1, 0.8, 0.02);
      tone({ at: 0.03, f: mtof(79), type: 'sine', gain: 0.05, a: 0.002, d: 0.2, r: 0.1, verb: 0.3 });
      break;
    case 'flood':
      clatter(14, 0.45, 0.9);
      landFlap(0.46, 1.1);
      break;
    case 'flip':
      sample(SOLARI_SAMPLES.flaps, { gain: 0.55, duration: 1 });
      clatter(16, 0.55, 0.9);
      landFlap(0.58, 1.4);
      break;
    case 'land':
      chime(0, 72, 1.1);
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [20],
  position: [30],
  flood: [40, 30, 40],
  flip: [60, 40, 140],
  land: [30],
};

export function playSolariPack(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`sf-po:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/* ------------------------------------------------------------------ squad reveal */

export type SolariRevealCue = { kind: 'intro' } | { kind: 'whoosh'; i: number; len: number } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

function revealVoice(cue: SolariRevealCue) {
  switch (cue.kind) {
    case 'intro':
      sample(SOLARI_SAMPLES.flaps, { gain: 0.6, duration: 1.2 });
      clatter(26, 1.1, 0.8);
      landFlap(1.15, 1.3);
      chime(1.3, 69, 1);
      break;
    case 'whoosh':
      // the row's drums turning over (one flap per letter, a few extra for the status)
      clatter(Math.max(6, cue.len + 4), 0.6, 0.75);
      break;
    case 'slam': {
      landFlap(0, 1 + cue.power * 0.5);
      tone({ f: 150 + cue.power * 30, to: 48, glide: 0.12, type: 'sine', gain: 0.35 + 0.25 * cue.power, a: 0.001, d: 0.2, r: 0.06 });
      tone({ at: 0.02, f: mtof(76 + (cue.i % 5) * 2), type: 'sine', gain: 0.035 + 0.03 * cue.power, a: 0.002, d: 0.25, r: 0.2, verb: 0.4 });
      break;
    }
    case 'lockup':
      sample(SOLARI_SAMPLES.flaps, { gain: 0.6 });
      clatter(20, 0.85, 0.6);
      chime(0.9, 72, 1.2);
      sample(SOLARI_SAMPLES.applause, { at: 0.95, gain: 0.85 });
      break;
  }
}

export function playSolariReveal(cue: SolariRevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'whoosh' || cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`sf-sr:${id}:${key}`, 60000)) return;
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
