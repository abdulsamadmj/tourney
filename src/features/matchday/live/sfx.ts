/**
 * Sounds and vibration of the live match moments, in the family of the draw and the pack opening
 * (src/features/tournament/live/visuals/sfx.ts): synth voices from src/lib/sfx (no-ops while sound
 * is off or audio is locked), each cue claimed once per key so remounts never double it.
 */
import { chord, claimOnce, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { MomentKind } from './model';

/** The referee's whistle: a pea whistle's trill (FM wobble), `blasts` times. */
function whistle(at: number, blasts: number[], gain = 0.16) {
  let t = at;
  for (const len of blasts) {
    fm({ at: t, f: 2950, ratio: 0.0105, index: 6, indexTo: 5, type: 'sine', gain, a: 0.012, d: 0.05, s: 0.85, hold: len, r: 0.06 });
    noise({ at: t, gain: gain * 0.25, a: 0.01, d: 0.05, s: 0.6, hold: len, r: 0.05, filter: { type: 'bandpass', f: 3000, q: 6 } });
    t += len + 0.16;
  }
}

/** The crowd: a swelling roar (two noise bands, wide), `hold` seconds. */
function crowd(at: number, hold: number, gain = 0.24) {
  noise({ at, gain, a: 0.35, d: 0.4, s: 0.75, hold, r: 2.2, filter: { type: 'bandpass', f: 520, to: 900, q: 0.6 }, verb: 0.55, pan: -0.35 });
  noise({ at: at + 0.06, gain: gain * 0.8, a: 0.4, d: 0.4, s: 0.7, hold, r: 2.2, filter: { type: 'bandpass', f: 1300, to: 1750, q: 0.8 }, verb: 0.55, pan: 0.35, rate: 0.8 });
}

/** A groan from the crowd (a miss, the woodwork): a falling band. */
function groan(at: number) {
  noise({ at, gain: 0.16, a: 0.12, d: 0.3, s: 0.6, hold: 0.5, r: 0.9, filter: { type: 'bandpass', f: 900, to: 380, q: 0.9 }, verb: 0.45 });
}

function boom(at: number, gain = 0.8) {
  tone({ at, f: 130, to: 34, glide: 0.4, type: 'sine', gain, a: 0.002, d: 0.6, r: 0.1 });
  noise({ at, gain: 0.3, a: 0.001, d: 0.06, r: 0.05, filter: { type: 'highpass', f: 2200 } });
}

function voice(kind: MomentKind, impactS: number) {
  const i = impactS;
  switch (kind) {
    case 'goal':
    case 'penalty_goal': {
      // the net bulges: boom, crowd erupts, stadium horn chord
      boom(i);
      crowd(i, 3.2, 0.3);
      const r = mtof(50);
      chord(
        [0, 7, 12, 16, 19].map(n => semi(r, n)),
        { at: i + 0.05, type: 'sawtooth', gain: 0.14, a: 0.05, d: 1.2, s: 0.4, hold: 0.6, r: 1.2, filter: { type: 'lowpass', f: 1400, to: 4200 }, verb: 0.55, strum: 0.015 },
      );
      fm({ at: i + 0.05, f: semi(r, 36), ratio: 3.5, index: 2, gain: 0.05, a: 0.003, d: 1.3, r: 0.5, verb: 0.65 });
      break;
    }
    case 'own_goal': {
      boom(i, 0.6);
      crowd(i, 2, 0.22);
      groan(i + 0.1);
      break;
    }
    case 'penalty_miss':
    case 'woodwork': {
      if (kind === 'woodwork') {
        // a clang off the post
        fm({ at: i, f: 880, ratio: 2.76, index: 3, indexTo: 0.2, type: 'sine', gain: 0.2, a: 0.001, d: 0.9, r: 0.3, verb: 0.4 });
        tone({ at: i, f: 1760, type: 'triangle', gain: 0.06, a: 0.001, d: 0.5, r: 0.2 });
      } else {
        noise({ at: i, gain: 0.2, a: 0.001, d: 0.06, r: 0.05, filter: { type: 'bandpass', f: 1400, q: 1.2 } });
      }
      groan(i + 0.08);
      break;
    }
    case 'yellow':
    case 'red': {
      // the card snaps out: a short swish and a slap; red adds a low hit
      noise({ at: Math.max(0, i - 0.18), gain: 0.14, a: 0.12, d: 0.04, r: 0.04, filter: { type: 'bandpass', f: 900, to: 4200, q: 1.3 } });
      noise({ at: i, gain: 0.3, a: 0.001, d: 0.05, r: 0.04, filter: { type: 'bandpass', f: 2200, q: 1 } });
      whistle(Math.max(0, i - 0.6), [0.32], 0.12);
      if (kind === 'red') {
        tone({ at: i, f: 90, to: 40, glide: 0.3, type: 'sine', gain: 0.55, a: 0.002, d: 0.4, r: 0.1 });
        tone({ at: i + 0.02, f: mtof(46), type: 'sawtooth', gain: 0.07, a: 0.01, d: 0.6, r: 0.3, filter: { type: 'lowpass', f: 900 } });
      }
      break;
    }
    case 'sub': {
      // the board goes up: two soft beeps
      tone({ at: i, f: mtof(84), type: 'square', gain: 0.05, a: 0.002, d: 0.09, r: 0.05, filter: { type: 'lowpass', f: 4000 } });
      tone({ at: i + 0.14, f: mtof(88), type: 'square', gain: 0.05, a: 0.002, d: 0.12, r: 0.05, filter: { type: 'lowpass', f: 4000 } });
      break;
    }
    case 'save': {
      // gloves on the ball, the crowd's "ooh"
      noise({ at: i, gain: 0.34, a: 0.001, d: 0.07, r: 0.05, filter: { type: 'lowpass', f: 900 } });
      tone({ at: i, f: 160, to: 70, glide: 0.1, type: 'sine', gain: 0.4, a: 0.001, d: 0.16, r: 0.05 });
      noise({ at: i + 0.1, gain: 0.12, a: 0.15, d: 0.3, s: 0.5, hold: 0.3, r: 0.6, filter: { type: 'bandpass', f: 700, to: 1000, q: 1 }, verb: 0.4 });
      break;
    }
    case 'chance':
      noise({ at: i, gain: 0.14, a: 0.2, d: 0.3, s: 0.4, hold: 0.2, r: 0.7, filter: { type: 'bandpass', f: 650, to: 1100, q: 0.9 }, verb: 0.4 });
      break;
    case 'kickoff':
      whistle(i, [0.55]);
      crowd(i + 0.2, 0.8, 0.12);
      break;
    case 'half_time':
      whistle(i, [0.28, 0.6]);
      break;
    case 'full_time': {
      whistle(i, [0.3, 0.3, 0.9]);
      crowd(i + 1.6, 1.6, 0.2);
      const r = mtof(55);
      chord(
        [0, 4, 7, 12].map(n => semi(r, n)),
        { at: i + 1.7, type: 'triangle', gain: 0.09, a: 0.03, d: 1.2, s: 0.3, r: 1.2, verb: 0.6, strum: 0.04 },
      );
      break;
    }
    case 'shootout':
      noise({ at: i, gain: 0.3, a: 0.001, d: 0.06, r: 0.05, filter: { type: 'bandpass', f: 1500, q: 1 } });
      tone({ at: i, f: 140, to: 50, glide: 0.2, type: 'sine', gain: 0.5, a: 0.002, d: 0.3, r: 0.08 });
      break;
    case 'ticker':
      tone({ at: i, f: mtof(79), type: 'sine', gain: 0.06, a: 0.002, d: 0.25, r: 0.15, verb: 0.3 });
      tone({ at: i + 0.09, f: mtof(86), type: 'sine', gain: 0.05, a: 0.002, d: 0.3, r: 0.2, verb: 0.3 });
      break;
  }
}

/** The shoot-out kick's own result: a roar for a goal, a groan for a miss. */
function shootoutResult(scored: boolean, i: number) {
  if (scored) crowd(i, 0.9, 0.18);
  else groan(i);
}

/** Phone haptics per moment: strong when it is the viewer's team, light otherwise. */
const HAPTIC: Partial<Record<MomentKind, { mine: number[]; other: number[] }>> = {
  goal: { mine: [120, 60, 200, 60, 320], other: [60, 50, 120] },
  penalty_goal: { mine: [120, 60, 200, 60, 320], other: [60, 50, 120] },
  own_goal: { mine: [90, 50, 180], other: [50, 40, 90] },
  red: { mine: [80, 40, 160], other: [40] },
  yellow: { mine: [40], other: [] },
  full_time: { mine: [60, 60, 60, 60, 240], other: [40, 50, 40] },
  half_time: { mine: [40, 60, 40], other: [20] },
  kickoff: { mine: [60], other: [20] },
  shootout: { mine: [70], other: [20] },
  penalty_miss: { mine: [50], other: [] },
};

export interface MomentSfxOpts {
  sound: boolean;
  vibrate: boolean;
  /** The viewer's team is involved (captain phone): strong haptics. */
  mine: boolean;
  /** Seconds from now to the impact. */
  impactS?: number;
  /** Shoot-out kick result. */
  scored?: boolean;
}

/** Play a moment's sound and haptics once per key. */
export function playMoment(kind: MomentKind, key: string, o: MomentSfxOpts): void {
  if (!claimOnce(`lm:${key}`, 60_000)) return;
  const i = Math.max(0, o.impactS ?? 0);
  if (o.sound) {
    try {
      voice(kind, i);
      if (kind === 'shootout' && o.scored != null) shootoutResult(o.scored, i + 0.15);
    } catch {
      /* sound never breaks the screen */
    }
  }
  const h = HAPTIC[kind];
  const pattern = h ? (o.mine ? h.mine : h.other) : null;
  if (o.vibrate && pattern && pattern.length) {
    if (i > 0) window.setTimeout(() => haptic(pattern), i * 1000);
    else haptic(pattern);
  }
}
