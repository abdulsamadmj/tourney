/**
 * Randomiser reveal sounds. The synth voices no-op when the viewer has sound off (or audio is
 * still locked), so these are safe to call; each cue is claimed once (StrictMode, remounts).
 */
import { claimOnce, fm, chord, mtof, noise, semi, tone } from '@/lib/sfx';

export type RevealCue = 'intro' | 'drop' | 'charge' | 'position' | 'flood' | 'flip' | 'land' | 'summary';

function play(cue: RevealCue, speed: number) {
  switch (cue) {
    case 'intro': {
      noise({ gain: 0.2, a: 0.35, d: 0.1, r: 0.3, filter: { type: 'bandpass', f: 240, to: 3200, q: 1.4 }, verb: 0.35 });
      const r = mtof(57);
      chord([0, 7, 12, 16].map(n => semi(r, n)), { at: 0.42, type: 'sawtooth', gain: 0.16, a: 0.01, d: 0.6, s: 0.1, r: 0.6, filter: { type: 'lowpass', f: 3600, to: 900 }, verb: 0.5, strum: 0.02 });
      tone({ at: 0.42, f: 70, to: 40, glide: 0.3, type: 'sine', gain: 0.5, a: 0.002, d: 0.4, r: 0.1 });
      break;
    }
    case 'drop':
      noise({ gain: 0.18, a: 0.12, d: 0.08, r: 0.12, filter: { type: 'bandpass', f: 2600, to: 400, q: 1.2 }, verb: 0.2 });
      tone({ at: 0.28 * speed, f: 120, to: 55, glide: 0.12, type: 'sine', gain: 0.4, a: 0.002, d: 0.16, r: 0.05 });
      break;
    case 'charge':
      tone({ f: 180, to: 720, glide: 0.75 * speed, type: 'sawtooth', gain: 0.05, a: 0.2 * speed, d: 0.5 * speed, s: 0.6, r: 0.1, filter: { type: 'lowpass', f: 900, to: 3800 }, verb: 0.3 });
      noise({ gain: 0.08, a: 0.6 * speed, d: 0.1, r: 0.08, filter: { type: 'highpass', f: 1500, to: 6000 }, verb: 0.25 });
      break;
    case 'position':
      noise({ gain: 0.3, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 1800, q: 1.3 } });
      tone({ f: 220, to: 90, glide: 0.05, type: 'sine', gain: 0.45, a: 0.001, d: 0.09, r: 0.03 });
      break;
    case 'flood':
      tone({ f: 90, to: 38, glide: 0.4, type: 'sine', gain: 0.6, a: 0.003, d: 0.45, r: 0.1 });
      noise({ gain: 0.14, a: 0.01, d: 0.4, r: 0.3, filter: { type: 'lowpass', f: 900, to: 200 }, verb: 0.4 });
      break;
    case 'flip': {
      const r = mtof(64);
      chord([0, 4, 7, 12, 19].map(n => semi(r, n)), { type: 'triangle', gain: 0.2, a: 0.004, d: 0.7, s: 0.12, r: 0.6, filter: { type: 'lowpass', f: 5200, to: 1500 }, verb: 0.5, strum: 0.012 });
      fm({ f: semi(r, 24), ratio: 3.5, index: 2.2, gain: 0.06, a: 0.003, d: 0.9, r: 0.4, verb: 0.55 });
      noise({ at: 0.05, gain: 0.1, a: 0.3, d: 0.3, s: 0.4, hold: 0.2, r: 0.8, filter: { type: 'bandpass', f: 900, to: 1500, q: 0.5 }, verb: 0.55 });
      break;
    }
    case 'land':
      noise({ gain: 0.12, a: 0.06, d: 0.05, r: 0.08, filter: { type: 'bandpass', f: 600, to: 3000, q: 1.5 } });
      tone({ at: 0.42 * speed, f: mtof(88), type: 'sine', gain: 0.08, a: 0.002, d: 0.25, r: 0.15, verb: 0.35 });
      tone({ at: 0.42 * speed, f: 160, to: 80, glide: 0.06, type: 'sine', gain: 0.35, a: 0.001, d: 0.08, r: 0.03 });
      break;
    case 'summary': {
      const r = mtof(60);
      chord([0, 7, 12, 16, 19, 24].map(n => semi(r, n)), { type: 'sawtooth', gain: 0.14, a: 0.01, d: 0.8, s: 0.12, r: 0.8, filter: { type: 'lowpass', f: 4200, to: 1100 }, verb: 0.55, strum: 0.015 });
      break;
    }
  }
}

/** Play a reveal cue once for `key` (e.g. the allocation key). `speed` scales timings (1 = 4.5 s pacing). */
export function playRevealCue(cue: RevealCue, key: string, speed = 1): void {
  if (!claimOnce(`rz:${cue}:${key}`, 15000)) return;
  try {
    play(cue, speed);
  } catch {
    /* sound never breaks the screen */
  }
}
