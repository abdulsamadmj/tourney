/**
 * Sounds and vibration of the live draws and the champions board, in the family of the pack
 * opening (src/features/auction/rounds/sfx.ts): synth voices from src/lib/sfx (no-ops while sound
 * is off or audio is locked), each cue claimed once per key so remounts never double it.
 */
import { chord, claimOnce, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { DrawStep } from './timing';

function drawVoice(step: DrawStep, forced: boolean) {
  switch (step) {
    case 'shake':
      // balls rattling in the pot: a run of small knocks over a low rumble
      for (let i = 0; i < (forced ? 3 : 9); i++) {
        noise({
          at: i * 0.085 + (i % 3) * 0.012,
          gain: 0.12 + (i % 2) * 0.05,
          a: 0.001,
          d: 0.035,
          r: 0.02,
          filter: { type: 'bandpass', f: 1800 + (i % 4) * 520, q: 4 },
          pan: i % 2 ? 0.35 : -0.35,
        });
      }
      noise({ gain: 0.08, a: 0.2, d: 0.5, r: 0.2, filter: { type: 'lowpass', f: 420 }, verb: 0.3 });
      break;
    case 'pick':
      // the ball lifted out (a rising swoosh), then suspense ticks
      noise({ gain: 0.16, a: 0.25, d: 0.05, r: 0.05, filter: { type: 'bandpass', f: 500, to: 3600, q: 1.2 }, verb: 0.25 });
      for (let i = 0; i < (forced ? 2 : 4); i++) {
        tone({ at: 0.32 + i * 0.16, f: mtof(i % 2 ? 93 : 88), type: 'square', gain: 0.045, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'lowpass', f: 5000 } });
      }
      tone({ at: 0.3, f: 55, to: 82, glide: 0.5, type: 'sine', gain: 0.22, a: 0.3, d: 0.2, r: 0.1 });
      break;
    case 'open': {
      // the ball pops open: crack, boom, a bright chord
      noise({ gain: 0.3, a: 0.001, d: 0.05, r: 0.04, filter: { type: 'highpass', f: 2400 } });
      tone({ f: 120, to: 38, glide: 0.35, type: 'sine', gain: 0.7, a: 0.002, d: 0.45, r: 0.1 });
      const r = mtof(62);
      chord(
        [0, 4, 7, 12, 16].map(n => semi(r, n)),
        { at: 0.02, type: 'sawtooth', gain: 0.13, a: 0.004, d: 0.8, s: 0.15, r: 0.6, filter: { type: 'lowpass', f: 5200, to: 1300 }, verb: 0.5, strum: 0.012 },
      );
      fm({ at: 0.02, f: semi(r, 24), ratio: 3.5, index: 2.2, gain: 0.06, a: 0.003, d: 0.9, r: 0.4, verb: 0.6 });
      break;
    }
    case 'slot':
      // the slot stamped in
      tone({ f: 220, to: 80, glide: 0.07, type: 'sine', gain: 0.5, a: 0.001, d: 0.14, r: 0.04 });
      noise({ gain: 0.28, a: 0.001, d: 0.05, r: 0.04, filter: { type: 'bandpass', f: 1600, q: 1.2 } });
      tone({ at: 0.05, f: mtof(79), type: 'triangle', gain: 0.07, a: 0.002, d: 0.3, r: 0.2, verb: 0.4 });
      break;
    case 'fly':
      noise({ gain: 0.15, a: 0.3, d: 0.05, r: 0.06, filter: { type: 'bandpass', f: 4200, to: 700, q: 1.4 }, verb: 0.2 });
      break;
    case 'land': {
      // into the slot: sub thud, crack, ring tail
      tone({ f: 150, to: 36, glide: 0.16, type: 'sine', gain: 0.75, a: 0.001, d: 0.32, r: 0.08 });
      noise({ gain: 0.36, a: 0.001, d: 0.08, r: 0.05, filter: { type: 'bandpass', f: 1900, q: 0.9 } });
      noise({ gain: 0.16, a: 0.002, d: 0.3, r: 0.25, filter: { type: 'lowpass', f: 700, to: 120 }, verb: 0.45 });
      tone({ at: 0.05, f: mtof(84), type: 'sine', gain: 0.08, a: 0.002, d: 0.35, r: 0.25, verb: 0.45 });
      break;
    }
  }
}

/** Haptics per beat on a phone; the viewer's own team gets the strong ones. */
const DRAW_HAPTIC: Partial<Record<DrawStep, { mine: number[]; other: number[] }>> = {
  pick: { mine: [20], other: [] },
  open: { mine: [90, 50, 180], other: [30] },
  slot: { mine: [40], other: [] },
  land: { mine: [70, 40, 140], other: [25] },
};

export function playDrawStep(step: DrawStep, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean; forced: boolean }): void {
  if (!claimOnce(`dr:${step}:${key}`, 20000)) return;
  if (opts.sound) {
    try {
      drawVoice(step, opts.forced);
    } catch {
      /* sound never breaks the screen */
    }
  }
  const h = DRAW_HAPTIC[step];
  const pattern = h ? (opts.mine ? h.mine : h.other) : null;
  if (opts.vibrate && pattern && pattern.length) haptic(pattern);
}

/** Champions lockup: crowd roar, brass chord, big boom. */
export function playChampions(key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  if (!claimOnce(`champ:${key}`, 10 * 60_000)) return;
  if (opts.sound) {
    try {
      noise({ gain: 0.26, a: 0.7, d: 0.4, s: 0.7, hold: 1.8, r: 2.4, filter: { type: 'bandpass', f: 520, to: 900, q: 0.6 }, verb: 0.55, pan: -0.3 });
      noise({
        at: 0.1,
        gain: 0.2,
        a: 0.8,
        d: 0.4,
        s: 0.7,
        hold: 1.7,
        r: 2.4,
        filter: { type: 'bandpass', f: 1300, to: 1700, q: 0.8 },
        verb: 0.55,
        pan: 0.3,
        rate: 0.8,
      });
      tone({ f: 70, to: 28, glide: 1, type: 'sine', gain: 0.85, a: 0.002, d: 1.2, r: 0.3 });
      const r = mtof(48);
      chord(
        [0, 7, 12, 16, 19, 24].map(n => semi(r, n)),
        { type: 'sawtooth', gain: 0.15, a: 0.06, d: 1.4, s: 0.35, hold: 0.8, r: 1.6, filter: { type: 'lowpass', f: 1200, to: 4200 }, verb: 0.6, strum: 0.02 },
      );
      chord(
        [0, 4, 7, 12].map(n => semi(mtof(60), n)),
        { at: 0.9, type: 'triangle', gain: 0.08, a: 0.02, d: 1.2, s: 0.3, r: 1.2, verb: 0.6, strum: 0.05 },
      );
      fm({ at: 0.05, f: semi(r, 36), ratio: 3.5, index: 2, gain: 0.05, a: 0.003, d: 1.5, r: 0.6, verb: 0.7 });
    } catch {
      /* sound never breaks the screen */
    }
  }
  if (opts.vibrate) haptic(opts.mine ? [120, 60, 200, 60, 320] : [60, 50, 120]);
}
