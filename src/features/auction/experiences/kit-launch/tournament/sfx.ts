/**
 * Kit Launch draw sounds: the studio palette of ../rounds/sfx (hangers on the rail, lamps,
 * camera shutters, glassy ticks, soft sub-drops). Synth voices only (src/lib/sfx: no-ops while
 * sound is off), each cue claimed once per pick so remounts never double it. Haptics as the
 * shared draw (strong for the captain's own team).
 */
import { chord, claimOnce, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { DrawStep } from '@/features/tournament/live/visuals/timing';

function glass(note: number, gain = 1, at = 0, verb = 0.28) {
  const f = mtof(note);
  fm({ at, f, ratio: 3.5, index: 1.4, indexTo: 0.1, type: 'sine', gain: 0.075 * gain, a: 0.001, d: 0.16, r: 0.08, verb });
  noise({ at, gain: 0.05 * gain, a: 0.0006, d: 0.008, r: 0.006, filter: { type: 'highpass', f: 7000 } });
}

function subDrop(gain = 1, at = 0, from = 92, to = 46, d = 0.2) {
  tone({ at, f: from, to, glide: d * 0.8, type: 'sine', gain: 0.55 * gain, a: 0.003, d, r: 0.06 });
}

/** Camera shutter plus the bright exhale of a flashbulb. */
function flashbulb(gain = 1, at = 0) {
  noise({ at, gain: 0.32 * gain, a: 0.0006, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 3400, q: 1.8 } });
  noise({ at: at + 0.012, gain: 0.22 * gain, a: 0.001, d: 0.03, r: 0.015, filter: { type: 'lowpass', f: 1400 }, rate: 0.8 });
  noise({ at: at + 0.06, gain: 0.26 * gain, a: 0.0006, d: 0.01, r: 0.008, filter: { type: 'bandpass', f: 4200, q: 2 } });
  noise({ at: at + 0.05, gain: 0.08 * gain, a: 0.006, d: 0.12, r: 0.1, filter: { type: 'highpass', f: 5200, to: 9000 }, verb: 0.3 });
}

function lamp(at = 0) {
  noise({ at, gain: 0.2, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 900, q: 1.2 } });
  tone({ at, f: 110, to: 70, glide: 0.05, type: 'sine', gain: 0.3, a: 0.001, d: 0.09, r: 0.04 });
}

function voice(step: DrawStep, forced: boolean) {
  switch (step) {
    case 'shake':
      // wire hangers knocking along the rail
      for (let i = 0; i < (forced ? 3 : 8); i++) {
        tone({ at: i * 0.09 + (i % 3) * 0.015, f: 2400 + (i % 4) * 310, type: 'triangle', gain: 0.035, a: 0.001, d: 0.05, r: 0.04, verb: 0.15, pan: i % 2 ? 0.4 : -0.4 });
      }
      noise({ gain: 0.08, a: 0.1, d: 0.4, r: 0.2, filter: { type: 'bandpass', f: 2000, to: 900, q: 0.8 } });
      break;
    case 'pick':
      // lights down: two lamps clunk, then glassy suspense ticks
      lamp(0);
      lamp(0.22);
      for (let i = 0; i < (forced ? 2 : 4); i++) glass(i % 2 ? 93 : 88, 0.6, 0.4 + i * 0.15, 0.2);
      break;
    case 'open': {
      flashbulb(1);
      flashbulb(0.6, 0.12);
      subDrop(1, 0.02, 110, 40, 0.4);
      const r = mtof(64);
      chord(
        [0, 7, 12, 16].map(n => semi(r, n)),
        { at: 0.03, type: 'triangle', gain: 0.1, a: 0.004, d: 0.7, s: 0.15, r: 0.5, filter: { type: 'lowpass', f: 6000, to: 1800 }, verb: 0.45, strum: 0.01 },
      );
      break;
    }
    case 'slot':
      subDrop(0.8, 0, 160, 60, 0.12);
      glass(91, 1, 0.03, 0.35);
      break;
    case 'fly':
      noise({ gain: 0.14, a: 0.22, d: 0.08, r: 0.06, filter: { type: 'bandpass', f: 2600, to: 800, q: 0.9 }, verb: 0.15 });
      break;
    case 'land':
      subDrop(1, 0, 140, 36, 0.3);
      noise({ gain: 0.3, a: 0.001, d: 0.05, r: 0.04, filter: { type: 'bandpass', f: 1800, q: 1 } });
      glass(96, 0.9, 0.04, 0.4);
      break;
  }
}

const HAPTIC: Partial<Record<DrawStep, { mine: number[]; other: number[] }>> = {
  pick: { mine: [20], other: [] },
  open: { mine: [90, 50, 180], other: [30] },
  slot: { mine: [40], other: [] },
  land: { mine: [70, 40, 140], other: [25] },
};

export function playKitDrawStep(step: DrawStep, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean; forced: boolean }): void {
  if (!claimOnce(`kld:${step}:${key}`, 20000)) return;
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
