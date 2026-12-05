/**
 * Deadline Day rounds sound: the transfer-news package. Pack: wipe whoosh + news hit, the deadline
 * clock ticking down, the DONE DEAL sting on the reveal and the studio roar on HERE WE GO.
 * Reveal: a news sting for the team, a whoosh and a broadcast hit per signing (pitch climbing
 * through the squad), and the roar on the lockup. Shared synth helpers only; each cue is claimed
 * once per key; nothing plays (and nothing vibrates) when sound is off.
 */
import { chord, claimOnce, mtof, noise, preloadSamples, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { PackStep } from '../../../rounds/timing';
import { DEADLINE_SAMPLES } from '../sfx';

/** Fetch the sting and roar now (the captain phone never mounts the Stage that usually does). */
export function preloadDeadlineRounds(): void {
  preloadSamples(Object.values(DEADLINE_SAMPLES));
}

function whoosh(at: number, d: number, from: number, to: number, gain = 0.2, pan = 0) {
  noise({ at, gain, a: d * 0.7, d: d * 0.3, r: 0.06, filter: { type: 'bandpass', f: from, to, q: 1.2 }, pan, verb: 0.15 });
}

/** Broadcast hit: sub thump, transient crack and a short tonal stab. */
function hit(at: number, f: number, gain = 1, tight = false) {
  tone({ at, f: 120, to: 48, glide: tight ? 0.07 : 0.12, type: 'sine', gain: 0.62 * gain, a: 0.001, d: tight ? 0.1 : 0.18, r: 0.05 });
  noise({ at, gain: 0.3 * gain, a: 0.0008, d: tight ? 0.02 : 0.035, r: 0.02, filter: { type: 'highpass', f: 2400 } });
  chord([f, semi(f, 7), semi(f, 12)], {
    at: at + 0.004,
    type: 'sawtooth',
    gain: (tight ? 0.12 : 0.18) * gain,
    a: 0.002,
    d: tight ? 0.08 : 0.16,
    r: tight ? 0.06 : 0.12,
    filter: { type: 'lowpass', f: 4200, to: 1400, q: 0.7 },
    verb: tight ? 0.08 : 0.2,
  });
}

/** Clock tick with a sub pulse, heavier towards zero. */
function tick(n: number) {
  const urgent = 1 + (3 - n) * 0.25;
  noise({ gain: 0.22, a: 0.0008, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 4200, q: 2 } });
  tone({ f: n % 2 ? 1500 : 1180, type: 'square', gain: 0.04, a: 0.0008, d: 0.02, r: 0.01, filter: { type: 'lowpass', f: 3000 } });
  tone({ f: 55, to: 44, glide: 0.14, type: 'sine', gain: 0.34 * urgent, a: 0.004, d: 0.18, r: 0.06 });
}

function packVoice(step: PackStep) {
  switch (step) {
    case 'drop':
      // three wipes, then the BREAKING strap slams with a two-note news stab
      whoosh(0, 0.26, 300, 5200, 0.2, -0.3);
      hit(0.26, mtof(57));
      tone({ at: 0.3, f: mtof(81), type: 'square', gain: 0.05, a: 0.002, d: 0.09, r: 0.05, filter: { type: 'lowpass', f: 3600 } });
      tone({ at: 0.42, f: mtof(76), type: 'square', gain: 0.05, a: 0.002, d: 0.16, r: 0.1, filter: { type: 'lowpass', f: 3600 }, verb: 0.25 });
      break;
    case 'charge':
      tick(3);
      // the riser under the countdown
      tone({ f: 140, to: 820, glide: 0.8, type: 'sawtooth', gain: 0.05, a: 0.3, d: 0.5, s: 0.6, r: 0.06, filter: { type: 'lowpass', f: 600, to: 4200, q: 3 }, verb: 0.25 });
      break;
    case 'position':
      tick(0);
      whoosh(0, 0.1, 900, 4800, 0.14, 0.3);
      hit(0.06, mtof(64), 0.85, true);
      break;
    case 'flood':
      whoosh(0, 0.18, 400, 3000, 0.14, 0.4);
      hit(0.14, mtof(55));
      break;
    case 'flip': {
      // the DONE DEAL sting (recorded brass + boom) with a sub and a bright stab on top
      sample(DEADLINE_SAMPLES.sting, { at: 0, gain: 0.78, verb: 0.12 });
      tone({ at: 0.04, f: 90, to: 38, glide: 0.25, type: 'sine', gain: 0.6, a: 0.001, d: 0.3, r: 0.08 });
      const root = mtof(50);
      chord([0, 7, 12, 16].map(n => semi(root, n + 12)), { at: 0.05, type: 'sawtooth', gain: 0.15, a: 0.004, d: 0.3, s: 0.05, r: 0.2, filter: { type: 'lowpass', f: 3600, to: 900 }, verb: 0.3, strum: 0.004 });
      break;
    }
    case 'land':
      // HERE WE GO: the stamp and the studio roar
      hit(0, mtof(62), 1.1);
      sample(DEADLINE_SAMPLES.roar, { at: 0.03, gain: 0.5 });
      tone({ at: 0.08, f: mtof(86), type: 'sine', gain: 0.07, a: 0.002, d: 0.35, r: 0.2, verb: 0.4 });
      break;
  }
}

const PACK_HAPTIC: Partial<Record<PackStep, number[]>> = {
  drop: [30],
  charge: [14],
  position: [24],
  flood: [50, 40, 50],
  flip: [90, 50, 180],
  land: [40, 30, 70],
};

export function playPackStep(step: PackStep, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (!opts.sound || !claimOnce(`ddpo:${step}:${key}`, 20000)) return;
  try {
    packVoice(step);
  } catch {
    /* sound never breaks the screen */
  }
  const h = PACK_HAPTIC[step];
  if (opts.vibrate && h) haptic(h);
}

/** The deadline clock's 2 and 1 (3 rings with `charge`, 0 with `position`). */
export function playPackTick(n: number, key: string, opts: { sound: boolean; vibrate: boolean }): void {
  if (n < 1 || n > 2 || !opts.sound || !claimOnce(`ddpo:tick${n}:${key}`, 20000)) return;
  try {
    tick(n);
  } catch {
    /* ignore */
  }
  if (opts.vibrate) haptic([14]);
}

/* ------------------------------------------------------------------ squad reveal */

export type RevealCue = { kind: 'intro' } | { kind: 'whoosh'; i: number } | { kind: 'slam'; i: number; power: number } | { kind: 'lockup' };

function revealVoice(cue: RevealCue) {
  if (cue.kind === 'intro') {
    whoosh(0, 0.26, 300, 5200, 0.2, -0.3);
    hit(0.28, mtof(52), 1.1);
    sample(DEADLINE_SAMPLES.sting, { at: 0.55, gain: 0.7, verb: 0.15 });
    tone({ at: 0.6, f: 80, to: 32, glide: 0.6, type: 'sine', gain: 0.7, a: 0.002, d: 0.7, r: 0.2 });
  } else if (cue.kind === 'whoosh') {
    whoosh(0, 0.5, 500 + (cue.i % 3) * 200, 4800, 0.14, cue.i % 2 ? 0.5 : -0.5);
  } else if (cue.kind === 'slam') {
    // pitch climbs through the squad: the cadence and the stakes rise together
    hit(0, mtof(52 + Math.min(14, cue.i)), 0.85 + 0.35 * cue.power);
    noise({ gain: 0.16, a: 0.002, d: 0.26, r: 0.2, filter: { type: 'lowpass', f: 700, to: 120 }, verb: 0.4 });
  } else {
    sample(DEADLINE_SAMPLES.roar, { at: 0, gain: 0.6 });
    hit(0, mtof(50), 1.2);
    const r = mtof(50);
    chord([0, 7, 12, 16, 19, 24].map(n => semi(r, n)), { at: 0.02, type: 'sawtooth', gain: 0.13, a: 0.04, d: 1.2, s: 0.3, hold: 0.4, r: 1.1, filter: { type: 'lowpass', f: 1400, to: 4000 }, verb: 0.5, strum: 0.015 });
    tone({ f: 70, to: 28, glide: 1, type: 'sine', gain: 0.8, a: 0.002, d: 1.1, r: 0.3 });
  }
}

export function playRevealCue(cue: RevealCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  const id = cue.kind === 'whoosh' || cue.kind === 'slam' ? `${cue.kind}:${cue.i}` : cue.kind;
  if (!opts.sound || !claimOnce(`ddsr:${id}:${key}`, 60000)) return;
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
