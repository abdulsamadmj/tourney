/**
 * Pit Wall draw sounds: the start gantry and the team radio (same voices as the pit stop in
 * rounds/sfx.ts). Synth voices no-op while sound is off or audio is locked; each cue is claimed once
 * per key so remounts never double it. Haptics on the captain's phone (strong for their own team).
 */
import { chord, claimOnce, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { DrawStep } from '@/features/tournament/live/visuals/timing';

function squelch(at = 0, gain = 0.16) {
  noise({ at, gain, a: 0.001, d: 0.045, r: 0.02, filter: { type: 'bandpass', f: 1700, q: 2.2 } });
  tone({ at, f: 3200, type: 'square', gain: 0.02, a: 0.0005, d: 0.006, r: 0.004 });
}

function pip(at = 0, gain = 1) {
  tone({ at, f: 990, type: 'sine', gain: 0.1 * gain, a: 0.001, d: 0.06, s: 0.3, hold: 0.04, r: 0.03 });
  tone({ at, f: 1980, type: 'triangle', gain: 0.02 * gain, a: 0.001, d: 0.03, r: 0.02 });
}

function purple(at = 0, gain = 1) {
  const f = mtof(88);
  fm({ at, f, ratio: 3.5, index: 1.1, gain: 0.07 * gain, a: 0.002, d: 0.35, r: 0.2, verb: 0.35 });
  fm({ at: at + 0.09, f: semi(f, 5), ratio: 3.5, index: 1.1, gain: 0.08 * gain, a: 0.002, d: 0.5, r: 0.3, verb: 0.4 });
}

function thump(at = 0, gain = 1) {
  tone({ at, f: 120, to: 40, glide: 0.18, type: 'sine', gain: 0.6 * gain, a: 0.002, d: 0.3, r: 0.08 });
  noise({ at, gain: 0.18 * gain, a: 0.001, d: 0.08, r: 0.05, filter: { type: 'lowpass', f: 1200, to: 200 } });
}

function voice(step: DrawStep, forced: boolean) {
  switch (step) {
    case 'shake':
      // the gantry lights up, one pip per light
      squelch(0, 0.14);
      for (let k = 0; k < 5; k++) pip(forced ? k * 0.06 : 0.04 + k * 0.17, 0.9);
      break;
    case 'pick':
      // hold: telemetry ticks under a low hum
      tone({ f: 55, to: 70, glide: 0.6, type: 'sine', gain: 0.18, a: 0.2, d: 0.3, r: 0.1 });
      for (let i = 0; i < (forced ? 2 : 4); i++) tone({ at: 0.12 + i * 0.16, f: mtof(i % 2 ? 93 : 88), type: 'square', gain: 0.04, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'lowpass', f: 5000 } });
      break;
    case 'open': {
      // lights out: thump, a car away, the team chord
      thump(0, 1);
      tone({ at: 0.02, f: 260, to: 150, glide: 0.45, type: 'sawtooth', gain: 0.05, a: 0.1, d: 0.3, r: 0.1, filter: { type: 'lowpass', f: 1400, to: 600 }, pan: -0.5 });
      noise({ at: 0.02, gain: 0.1, a: 0.18, d: 0.2, r: 0.1, filter: { type: 'bandpass', f: 700, to: 3800, q: 0.9 }, pan: 0.4 });
      const r = mtof(62);
      chord([0, 7, 12, 16].map(n => semi(r, n)), { at: 0.04, type: 'sawtooth', gain: 0.13, a: 0.003, d: 0.4, s: 0.12, r: 0.3, filter: { type: 'lowpass', f: 5200, to: 1500 }, verb: 0.3, strum: 0.004 });
      purple(0.08, 0.8);
      break;
    }
    case 'slot':
      // the box call on the radio, then the purple sector
      squelch(0, 0.2);
      tone({ at: 0.04, f: 1046, type: 'sine', gain: 0.045, a: 0.004, d: 0.08, s: 0.5, hold: 0.18, r: 0.04, filter: { type: 'bandpass', f: 1100, q: 3 } });
      purple(0.12, 1);
      squelch(0.4, 0.12);
      break;
    case 'fly':
      noise({ gain: 0.13, a: 0.25, d: 0.05, r: 0.06, filter: { type: 'bandpass', f: 4200, to: 700, q: 1.4 }, verb: 0.2 });
      break;
    case 'land':
      thump(0, 1.1);
      noise({ gain: 0.3, a: 0.001, d: 0.07, r: 0.05, filter: { type: 'bandpass', f: 1900, q: 0.9 } });
      tone({ at: 0.04, f: mtof(84), type: 'sine', gain: 0.07, a: 0.002, d: 0.3, r: 0.2, verb: 0.4 });
      break;
  }
}

const HAPTIC: Partial<Record<DrawStep, { mine: number[]; other: number[] }>> = {
  pick: { mine: [20], other: [] },
  open: { mine: [90, 50, 180], other: [30] },
  slot: { mine: [40], other: [] },
  land: { mine: [70, 40, 140], other: [25] },
};

export function playPitDraw(step: DrawStep, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean; forced: boolean }): void {
  if (!claimOnce(`pw-dr:${step}:${key}`, 20000)) return;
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
