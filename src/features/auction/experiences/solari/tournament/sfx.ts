/**
 * Solari tournament sounds: the board's own mechanics for the live draws and the champions.
 * Hunting drums (a clatter of flaps), the slow suspense ticks of a drum spinning down, the heavy
 * landing flap, the station chime when a team is allocated, the recorded flap board and applause
 * for the champions (CC0, public/assets/sfx/solari). Each cue claimed once per key.
 */
import { claimOnce, fm, mtof, noise, sample, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { DrawStep } from '@/features/tournament/live/visuals/timing';
import { SOLARI_SAMPLES } from '../sfx';

function flap(at: number, gain = 1, bright = 0) {
  const f = 2300 + bright * 900 + Math.random() * 500;
  noise({ at, gain: 0.3 * gain, a: 0.0006, d: 0.014, r: 0.008, filter: { type: 'bandpass', f, q: 2.2 }, pan: (Math.random() - 0.5) * 0.6 });
  tone({ at, f: 900 + Math.random() * 160, to: 520, glide: 0.012, type: 'triangle', gain: 0.07 * gain, a: 0.0005, d: 0.018, r: 0.01 });
}

function clatter(n: number, span: number, gain = 1, at = 0, curve = 0.8) {
  for (let i = 0; i < n; i++) {
    const t = at + span * Math.pow(i / Math.max(1, n - 1), curve);
    flap(t, gain * (0.6 + 0.4 * Math.random()), i / n);
  }
}

function landFlap(at = 0, gain = 1) {
  noise({ at, gain: 0.34 * gain, a: 0.0006, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 1500, q: 1.4 } });
  tone({ at, f: 220, to: 90, glide: 0.04, type: 'sine', gain: 0.32 * gain, a: 0.001, d: 0.09, r: 0.04 });
}

function chime(at = 0, base = 72, gain = 1) {
  [0, 4, 7].forEach((n, i) => {
    const f = semi(mtof(base), n);
    fm({ at: at + i * 0.16, f, ratio: 3.01, index: 1.4, indexTo: 0.3, gain: 0.08 * gain, a: 0.003, d: 0.85, r: 0.5, verb: 0.5 });
    tone({ at: at + i * 0.16, f: f / 2, type: 'sine', gain: 0.045 * gain, a: 0.004, d: 0.6, r: 0.35, verb: 0.35 });
  });
}

function drawVoice(step: DrawStep, forced: boolean) {
  switch (step) {
    case 'shake':
      // every drum on the row hunting
      clatter(forced ? 10 : 26, forced ? 0.32 : 0.9, 0.75, 0, 1);
      tone({ f: 120, to: 50, glide: 0.12, type: 'sine', gain: 0.3, a: 0.002, d: 0.18, r: 0.06 });
      break;
    case 'pick':
      // the drums spinning down: flaps further and further apart (the suspense)
      for (let i = 0; i < (forced ? 3 : 7); i++) flap(Math.pow(i / 6, 1.6) * (forced ? 0.35 : 0.75), 0.9, 0.2);
      tone({ at: 0.1, f: 55, to: 70, glide: 0.6, type: 'sine', gain: 0.16, a: 0.3, d: 0.25, r: 0.1 });
      break;
    case 'open':
      // the name lands, letter by letter, onto the team's tiles
      clatter(16, 0.5, 0.95);
      landFlap(0.52, 1.4);
      tone({ at: 0.52, f: 110, to: 40, glide: 0.25, type: 'sine', gain: 0.45, a: 0.002, d: 0.3, r: 0.08 });
      break;
    case 'slot':
      landFlap(0, 1.3);
      clatter(5, 0.12, 0.8, 0.02);
      chime(0.08, 72, 1);
      break;
    case 'fly':
      noise({ gain: 0.12, a: 0.28, d: 0.05, r: 0.06, filter: { type: 'bandpass', f: 3800, to: 900, q: 1.4 } });
      break;
    case 'land':
      landFlap(0, 1.6);
      tone({ f: 150, to: 40, glide: 0.14, type: 'sine', gain: 0.6, a: 0.001, d: 0.28, r: 0.08 });
      clatter(6, 0.18, 0.7, 0.04);
      break;
  }
}

const DRAW_HAPTIC: Partial<Record<DrawStep, { mine: number[]; other: number[] }>> = {
  pick: { mine: [20], other: [] },
  open: { mine: [90, 50, 180], other: [30] },
  slot: { mine: [40], other: [] },
  land: { mine: [70, 40, 140], other: [25] },
};

export function playSolariDraw(step: DrawStep, key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean; forced: boolean }): void {
  if (!claimOnce(`sft:${step}:${key}`, 20000)) return;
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

/** The champions: the whole board turning over, the ding-dong, applause. */
export function playSolariChampions(key: string, opts: { sound: boolean; vibrate: boolean; mine: boolean }): void {
  if (!claimOnce(`sft-champ:${key}`, 10 * 60_000)) return;
  if (opts.sound) {
    try {
      sample(SOLARI_SAMPLES.flaps, { gain: 0.6, duration: 1.4 });
      clatter(28, 1.2, 0.8);
      landFlap(1.25, 1.5);
      sample(SOLARI_SAMPLES.chime, { at: 1.3, gain: 0.8 });
      chime(1.35, 67, 1.1);
      sample(SOLARI_SAMPLES.applause, { at: 1.5, gain: 0.9 });
    } catch {
      /* sound never breaks the screen */
    }
  }
  if (opts.vibrate) haptic(opts.mine ? [120, 60, 200, 60, 320] : [60, 50, 120]);
}
