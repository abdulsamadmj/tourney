/**
 * Tinker draw sounds: the maker's bench again (wooden toks, a marimba, a label maker), in the
 * family of the pack opening (../rounds/sfx.ts). Synth helpers plus the theme's CC0 samples; each
 * cue claimed once per key (remounts never double it); haptics on the captain's phone, strong for
 * their own team.
 */
import { claimOnce, mtof, noise, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { DrawStep } from '@/features/tournament/live/visuals/timing';
import { TINKER_SAMPLES } from '../sfx';

function tok(gain = 1, at = 0, pitch = 1, pan = 0) {
  noise({ at, gain: 0.24 * gain, a: 0.0008, d: 0.018, r: 0.012, filter: { type: 'bandpass', f: 1300 * pitch, q: 3.2 }, pan });
  tone({ at, f: 540 * pitch, to: 380 * pitch, glide: 0.03, type: 'sine', gain: 0.28 * gain, a: 0.001, d: 0.06, r: 0.03, pan });
}

function mallet(f: number, at = 0, gain = 0.13, d = 0.32, pan = 0) {
  tone({ at, f, type: 'sine', gain, a: 0.002, d, r: 0.09, verb: 0.2, pan });
  tone({ at, f: f * 3.98, type: 'sine', gain: gain * 0.2, a: 0.001, d: d * 0.16, r: 0.03, pan });
  noise({ at, gain: gain * 0.45, a: 0.0006, d: 0.007, r: 0.005, filter: { type: 'bandpass', f: Math.min(6500, f * 5), q: 2 }, pan });
}

function voice(step: DrawStep, forced: boolean) {
  switch (step) {
    case 'shake':
      // the parts tray rattles: a run of little wooden knocks
      for (let i = 0; i < (forced ? 3 : 8); i++) tok(0.5 + (i % 2) * 0.25, i * 0.09 + (i % 3) * 0.012, 0.8 + (i % 4) * 0.12, i % 2 ? 0.3 : -0.3);
      break;
    case 'pick':
      // the tag slides out, then suspense ticks on the marimba
      noise({ gain: 0.1, a: 0.08, d: 0.16, r: 0.08, rate: 1.2, filter: { type: 'bandpass', f: 2600, to: 900, q: 0.9 } });
      for (let i = 0; i < (forced ? 2 : 4); i++) mallet(mtof(i % 2 ? 79 : 76), 0.3 + i * 0.16, 0.07, 0.12);
      break;
    case 'open': {
      sample(TINKER_SAMPLES.popper, { gain: 0.5, verb: 0.15 });
      const r = mtof(60);
      [0, 4, 7, 12].forEach((n, i) => mallet(semi(r, n + 12), 0.02 + i * 0.035, 0.15, 0.55, -0.25 + i * 0.17));
      tone({ f: r / 2, type: 'sine', gain: 0.2, a: 0.004, d: 0.45, r: 0.15 });
      break;
    }
    case 'slot':
      // the label maker: a burst of clicks, then the cut
      for (let i = 0; i < 7; i++) noise({ at: i * 0.035, gain: 0.12, a: 0.0005, d: 0.01, r: 0.008, filter: { type: 'bandpass', f: 3400, q: 3 } });
      tok(1, 0.28, 1.4);
      break;
    case 'fly':
      noise({ gain: 0.1, a: 0.12, d: 0.12, r: 0.06, filter: { type: 'bandpass', f: 3600, to: 900, q: 1.1 } });
      break;
    case 'land':
      tone({ f: 120, to: 52, glide: 0.12, type: 'sine', gain: 0.45, a: 0.002, d: 0.2, r: 0.06 });
      tok(0.8, 0, 0.9);
      sample(TINKER_SAMPLES.glock, { at: 0.02, gain: 0.4, pan: 0.2, verb: 0.2 });
      break;
  }
}

const HAPTIC: Partial<Record<DrawStep, { mine: number[]; other: number[] }>> = {
  pick: { mine: [20], other: [] },
  open: { mine: [90, 50, 180], other: [30] },
  slot: { mine: [40], other: [] },
  land: { mine: [70, 40, 140], other: [25] },
};

export function playTinkerDraw(step: DrawStep, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean; forced: boolean }): void {
  if (!claimOnce(`tkt:${step}:${key}`, 20000)) return;
  if (opts.sound) {
    try {
      voice(step, opts.forced);
    } catch {
      /* sound never breaks the screen */
    }
  }
  const h = HAPTIC[step];
  const pattern = h ? (opts.mine ? h.mine : h.other) : null;
  if (opts.vibrate && pattern && pattern.length) haptic(pattern);
}

/** Champions: the whole bench cheers (popper, glock run, crowd). */
export function playTinkerChampions(key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  if (!claimOnce(`tkt-champ:${key}`, 10 * 60_000)) return;
  if (opts.sound) {
    try {
      sample(TINKER_SAMPLES.popper, { gain: 0.6, verb: 0.15 });
      sample(TINKER_SAMPLES.cheer, { at: 0.1, gain: 0.5 });
      const r = mtof(60);
      [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => mallet(semi(r, n), 0.15 + i * 0.07, 0.15, 0.6, -0.3 + i * 0.1));
      tone({ at: 0.15, f: r / 2, type: 'sine', gain: 0.22, a: 0.004, d: 0.8, r: 0.3 });
      sample(TINKER_SAMPLES.glock, { at: 0.7, gain: 0.45, verb: 0.25 });
    } catch {
      /* sound never breaks the screen */
    }
  }
  if (opts.vibrate) haptic(opts.mine ? [120, 60, 200, 60, 320] : [60, 50, 120]);
}
