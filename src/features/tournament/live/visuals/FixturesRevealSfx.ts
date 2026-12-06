/**
 * Sounds and vibration of the fixtures reveal, in the family of the draw reveal (./sfx.ts): synth
 * voices from src/lib/sfx (no-ops while sound is off or audio is locked), each cue claimed once per
 * key so a remount never doubles it.
 */
import { chord, claimOnce, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';

export type FxCue = 'intro' | 'title' | 'in' | 'lock' | 'stamp' | 'fly' | 'outro' | 'final';

function voice(cue: FxCue): void {
  switch (cue) {
    case 'intro': {
      // a riser into a boom and a wide chord: "the fixtures are out"
      noise({ gain: 0.18, a: 0.9, d: 0.05, r: 0.08, filter: { type: 'bandpass', f: 300, to: 4200, q: 1.1 }, verb: 0.35 });
      tone({ f: 50, to: 90, glide: 0.9, type: 'sawtooth', gain: 0.06, a: 0.8, d: 0.1, r: 0.1, filter: { type: 'lowpass', f: 900 } });
      tone({ at: 0.95, f: 110, to: 34, glide: 0.5, type: 'sine', gain: 0.8, a: 0.002, d: 0.6, r: 0.15 });
      noise({ at: 0.95, gain: 0.3, a: 0.001, d: 0.09, r: 0.06, filter: { type: 'highpass', f: 1800 } });
      const r = mtof(57);
      chord(
        [0, 7, 12, 16, 19].map(n => semi(r, n)),
        { at: 0.96, type: 'sawtooth', gain: 0.12, a: 0.01, d: 1.1, s: 0.2, r: 0.9, filter: { type: 'lowpass', f: 4800, to: 1200 }, verb: 0.55, strum: 0.015 },
      );
      break;
    }
    case 'title':
      // the matchday title slams in: low thud, crack, a bell
      tone({ f: 180, to: 52, glide: 0.12, type: 'sine', gain: 0.6, a: 0.001, d: 0.24, r: 0.06 });
      noise({ gain: 0.26, a: 0.001, d: 0.06, r: 0.05, filter: { type: 'bandpass', f: 2200, q: 1 } });
      fm({ at: 0.02, f: mtof(81), ratio: 3.5, index: 1.6, gain: 0.05, a: 0.003, d: 0.6, r: 0.3, verb: 0.5 });
      break;
    case 'in':
      // two whooshes from either side
      noise({ gain: 0.14, a: 0.22, d: 0.04, r: 0.05, filter: { type: 'bandpass', f: 600, to: 3200, q: 1.3 }, pan: -0.7 });
      noise({ at: 0.03, gain: 0.14, a: 0.2, d: 0.04, r: 0.05, filter: { type: 'bandpass', f: 700, to: 3400, q: 1.3 }, pan: 0.7 });
      break;
    case 'lock':
      // the two sides meet: sub thud, crack, short ring
      tone({ f: 150, to: 38, glide: 0.15, type: 'sine', gain: 0.72, a: 0.001, d: 0.3, r: 0.08 });
      noise({ gain: 0.34, a: 0.001, d: 0.07, r: 0.05, filter: { type: 'bandpass', f: 1700, q: 0.9 } });
      tone({ at: 0.03, f: mtof(76), type: 'triangle', gain: 0.07, a: 0.002, d: 0.32, r: 0.2, verb: 0.4 });
      break;
    case 'stamp':
      // the kick-off time stamped on
      tone({ f: 260, to: 110, glide: 0.05, type: 'sine', gain: 0.32, a: 0.001, d: 0.09, r: 0.03 });
      noise({ gain: 0.16, a: 0.001, d: 0.04, r: 0.03, filter: { type: 'bandpass', f: 2600, q: 2 } });
      break;
    case 'fly':
      noise({ gain: 0.1, a: 0.16, d: 0.04, r: 0.05, filter: { type: 'bandpass', f: 3800, to: 900, q: 1.4 }, verb: 0.2 });
      tone({ at: 0.24, f: mtof(88), type: 'sine', gain: 0.045, a: 0.002, d: 0.18, r: 0.12, verb: 0.3 });
      break;
    case 'final': {
      // the final's card: a brass hit
      const r = mtof(50);
      chord(
        [0, 7, 12, 16].map(n => semi(r, n)),
        { type: 'sawtooth', gain: 0.13, a: 0.03, d: 0.9, s: 0.3, r: 0.8, filter: { type: 'lowpass', f: 1400, to: 3800 }, verb: 0.55, strum: 0.02 },
      );
      tone({ f: 90, to: 32, glide: 0.6, type: 'sine', gain: 0.7, a: 0.002, d: 0.7, r: 0.2 });
      break;
    }
    case 'outro': {
      // the schedule settles: a warm chord and a shimmer
      const r = mtof(62);
      chord(
        [0, 4, 7, 11, 14].map(n => semi(r, n)),
        { type: 'triangle', gain: 0.09, a: 0.04, d: 1.4, s: 0.25, r: 1.2, verb: 0.6, strum: 0.05 },
      );
      for (let i = 0; i < 6; i++) tone({ at: 0.1 + i * 0.07, f: semi(mtof(86), [0, 4, 7, 12, 16, 19][i]), type: 'sine', gain: 0.035, a: 0.002, d: 0.3, r: 0.3, verb: 0.6 });
      break;
    }
  }
}

/** Phone haptics: the viewer's own fixtures get the strong ones. */
const HAPTIC: Partial<Record<FxCue, { mine: number[]; other: number[] }>> = {
  intro: { mine: [30], other: [30] },
  lock: { mine: [90, 50, 180], other: [14] },
  stamp: { mine: [40], other: [] },
  final: { mine: [120, 60, 220], other: [30] },
  outro: { mine: [60, 40, 120], other: [] },
};

export function playFixturesCue(cue: FxCue, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  if (!claimOnce(`fx:${cue}:${key}`, 60_000)) return;
  if (opts.sound) {
    try {
      voice(cue);
    } catch {
      /* sound never breaks the screen */
    }
  }
  const h = HAPTIC[cue];
  const pattern = h ? (opts.mine ? h.mine : h.other) : null;
  if (opts.vibrate && pattern && pattern.length) haptic(pattern);
}
