/**
 * Sound and vibration of the Road to the Final, in the family of the draw and pack opening
 * (synth voices from src/lib/sfx; no-ops while sound is off or audio is locked). Each cue is
 * claimed once per celebration and moment, so a remount never doubles it.
 */
import { chord, claimOnce, fm, mtof, noise, semi, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { Cue } from './road';
import { playChampions, playDrawStep } from './sfx';

function voice(c: Cue): void {
  const p = c.power ?? 0.5;
  switch (c.kind) {
    case 'drone': {
      // lights down: a low swell with a dark filter opening
      tone({ f: 41, type: 'sawtooth', gain: 0.12, a: 1.6, d: 1.2, s: 0.6, hold: 1.4, r: 1.4, filter: { type: 'lowpass', f: 180, to: 900 }, verb: 0.5 });
      tone({ f: 61.7, type: 'sine', gain: 0.16, a: 1.8, d: 1, s: 0.6, hold: 1.2, r: 1.4 });
      noise({ gain: 0.05, a: 1.5, d: 1, s: 0.5, hold: 1, r: 1.5, filter: { type: 'bandpass', f: 300, to: 1200, q: 0.8 }, verb: 0.6 });
      break;
    }
    case 'title': {
      // the title lands: boom and a cold bell
      tone({ f: 90, to: 32, glide: 0.5, type: 'sine', gain: 0.7, a: 0.002, d: 0.7, r: 0.2 });
      noise({ gain: 0.18, a: 0.001, d: 0.08, r: 0.1, filter: { type: 'highpass', f: 2600 }, verb: 0.5 });
      fm({ at: 0.02, f: mtof(76), ratio: 3.5, index: 2.5, gain: 0.06, a: 0.002, d: 1.8, r: 0.8, verb: 0.8 });
      break;
    }
    case 'heartbeat': {
      const g = 0.5 + p * 0.3;
      tone({ f: 60, to: 38, glide: 0.12, type: 'sine', gain: g, a: 0.003, d: 0.16, r: 0.05 });
      tone({ at: 0.24, f: 54, to: 34, glide: 0.12, type: 'sine', gain: g * 0.75, a: 0.003, d: 0.16, r: 0.05 });
      break;
    }
    case 'ball':
      playDrawVoice('pick');
      break;
    case 'open':
      playDrawVoice('open');
      break;
    case 'slot':
      playDrawVoice('slot');
      break;
    case 'whoosh':
      noise({ gain: 0.14 + p * 0.1, a: 0.22, d: 0.06, r: 0.08, filter: { type: 'bandpass', f: 600, to: 4200, q: 1.3 }, verb: 0.25, pan: -0.4 });
      if (p > 0.8) noise({ at: 0.05, gain: 0.2, a: 0.22, d: 0.06, r: 0.08, filter: { type: 'bandpass', f: 600, to: 4200, q: 1.3 }, verb: 0.25, pan: 0.4 });
      break;
    case 'tick':
      // the score clicks up (a scoreboard flap)
      noise({ gain: 0.2, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 2400 + p * 900, q: 3 } });
      tone({ f: mtof(84 + Math.round(p * 7)), type: 'square', gain: 0.04, a: 0.001, d: 0.05, r: 0.03, filter: { type: 'lowpass', f: 4000 } });
      break;
    case 'stamp': {
      tone({ f: 200, to: 60, glide: 0.08, type: 'sine', gain: 0.6, a: 0.001, d: 0.18, r: 0.05 });
      noise({ gain: 0.3, a: 0.001, d: 0.06, r: 0.05, filter: { type: 'bandpass', f: 1500, q: 1.1 } });
      const root = mtof(c.result === 'L' ? 50 : c.result === 'D' ? 55 : 60);
      const shape = c.result === 'L' ? [0, 3, 7] : c.result === 'D' ? [0, 5, 7] : [0, 4, 7, 12];
      chord(
        shape.map(n => semi(root, n)),
        { at: 0.03, type: 'sawtooth', gain: c.result === 'W' ? 0.1 : 0.07, a: 0.005, d: 0.6, s: 0.12, r: 0.4, filter: { type: 'lowpass', f: 3800, to: 1100 }, verb: 0.45, strum: 0.01 },
      );
      break;
    }
    case 'points':
      tone({ f: mtof(88), type: 'triangle', gain: 0.07, a: 0.002, d: 0.2, r: 0.15, verb: 0.4 });
      tone({ at: 0.08, f: mtof(93), type: 'triangle', gain: 0.07, a: 0.002, d: 0.25, r: 0.2, verb: 0.4 });
      break;
    case 'rise':
      noise({ gain: 0.12, a: 0.5, d: 0.05, r: 0.1, filter: { type: 'bandpass', f: 400, to: 3000, q: 1 }, verb: 0.3 });
      chord([0, 4, 7, 12].map(n => semi(mtof(67), n)), { at: 0.45, type: 'triangle', gain: 0.07, a: 0.01, d: 0.8, r: 0.6, verb: 0.6, strum: 0.04 });
      break;
    case 'clash': {
      // two crests meet: crack, sub boom, metal ring
      noise({ gain: 0.3 + p * 0.15, a: 0.001, d: 0.07, r: 0.06, filter: { type: 'highpass', f: 1800 } });
      tone({ f: 130, to: 32, glide: 0.4, type: 'sine', gain: 0.6 + p * 0.3, a: 0.002, d: 0.5 + p * 0.4, r: 0.15 });
      fm({ at: 0.01, f: mtof(70), ratio: 2.76, index: 3, gain: 0.05 + p * 0.04, a: 0.002, d: 1.2, r: 0.5, verb: 0.6 });
      break;
    }
    case 'drumroll':
      // a snare roll building to the score
      for (let i = 0; i < 18; i++) {
        noise({ at: i * 0.07, gain: 0.05 + (i / 18) * 0.16, a: 0.001, d: 0.04, r: 0.02, filter: { type: 'bandpass', f: 2600, q: 1.4 }, pan: i % 2 ? 0.2 : -0.2 });
      }
      tone({ f: 48, to: 70, glide: 1.25, type: 'sine', gain: 0.2, a: 0.8, d: 0.3, r: 0.1 });
      break;
    case 'land': {
      tone({ f: 160, to: 34, glide: 0.2, type: 'sine', gain: 0.7 + p * 0.2, a: 0.001, d: 0.4, r: 0.1 });
      noise({ gain: 0.32, a: 0.001, d: 0.09, r: 0.06, filter: { type: 'bandpass', f: 1900, q: 0.9 } });
      noise({ gain: 0.14, a: 0.002, d: 0.35, r: 0.3, filter: { type: 'lowpass', f: 700, to: 120 }, verb: 0.5 });
      break;
    }
    case 'pen':
      // a kick: thump, then the net
      tone({ f: 110, to: 50, glide: 0.06, type: 'sine', gain: 0.4, a: 0.001, d: 0.09, r: 0.04 });
      noise({ at: 0.07, gain: 0.12 + p * 0.08, a: 0.005, d: 0.12, r: 0.08, filter: { type: 'bandpass', f: 900, q: 0.8 } });
      break;
    case 'whistle': {
      // the final whistle: three blasts of a pea whistle (fast vibrato via FM)
      const blasts: [number, number][] = [
        [0, 0.28],
        [0.42, 0.28],
        [0.84, 1.1],
      ];
      for (const [at, hold] of blasts) {
        fm({ at, f: 2900, ratio: 0.009, index: 14, indexTo: 14, type: 'sine', gain: 0.07, a: 0.012, d: 0.05, s: 0.9, hold, r: 0.06, verb: 0.35 });
        noise({ at, gain: 0.025, a: 0.01, d: 0.05, s: 0.8, hold, r: 0.06, filter: { type: 'bandpass', f: 3000, q: 4 } });
      }
      break;
    }
    case 'card': {
      tone({ f: 140 + p * 40, to: 46, glide: 0.12, type: 'sine', gain: 0.45 + p * 0.2, a: 0.001, d: 0.2, r: 0.05 });
      noise({ gain: 0.18 + p * 0.1, a: 0.001, d: 0.05, r: 0.04, filter: { type: 'bandpass', f: 1700, q: 1 } });
      break;
    }
    case 'captain': {
      tone({ f: 170, to: 30, glide: 0.3, type: 'sine', gain: 0.85, a: 0.001, d: 0.5, r: 0.1 });
      noise({ gain: 0.34, a: 0.001, d: 0.08, r: 0.06, filter: { type: 'bandpass', f: 1600, q: 0.9 } });
      chord([0, 7, 12, 16].map(n => semi(mtof(55), n)), { at: 0.03, type: 'sawtooth', gain: 0.1, a: 0.01, d: 0.9, s: 0.2, r: 0.7, filter: { type: 'lowpass', f: 1500, to: 4200 }, verb: 0.55, strum: 0.015 });
      break;
    }
    case 'shutter':
      // the team photo: a camera shutter and the crowd lifting again
      noise({ gain: 0.3, a: 0.001, d: 0.02, r: 0.01, filter: { type: 'highpass', f: 3000 } });
      noise({ at: 0.06, gain: 0.22, a: 0.001, d: 0.03, r: 0.02, filter: { type: 'bandpass', f: 2200, q: 2 } });
      noise({ at: 0.1, gain: 0.14, a: 0.6, d: 0.5, s: 0.5, hold: 0.6, r: 1.6, filter: { type: 'bandpass', f: 700, to: 1100, q: 0.6 }, verb: 0.55 });
      break;
    case 'champions':
      break;
  }
}

function playDrawVoice(step: 'pick' | 'open' | 'slot') {
  // The draw beat's ball sounds exactly like the live draw's (sound only: haptics come from the cue).
  playDrawStep(step, `road-voice:${step}:${Date.now()}`, { sound: true, vibrate: false, mine: false, forced: false });
}

/** Phone haptics per cue; the champion's own captain gets the strong ones. */
function hapticOf(c: Cue, mine: boolean): number[] | null {
  switch (c.kind) {
    case 'open':
      return mine ? [60, 40, 120] : [20];
    case 'stamp':
      return mine ? (c.result === 'W' ? [40, 30, 80] : [30]) : [15];
    case 'clash':
      return (c.power ?? 0) > 0.8 ? (mine ? [80, 40, 80] : [40]) : mine ? [40] : null;
    case 'land':
      return mine ? [60] : [25];
    case 'whistle':
      return mine ? [250, 120, 250, 120, 600] : [120, 80, 300];
    case 'captain':
      return mine ? [90, 50, 160] : [40];
    case 'card':
      return mine ? [18] : null;
    default:
      return null;
  }
}

export interface RoadCueOpts {
  sound: boolean;
  vibrate: boolean;
  mine: boolean;
  /** The final's id: the champions board's roar key (so it does not roar again right after). */
  finalKey: string;
}

/** Play one cue of the celebration `key` (claimed once per celebration and moment). */
export function playRoadCue(c: Cue, key: string, opts: RoadCueOpts): void {
  if (!claimOnce(`road:${key}:${c.kind}:${c.at}`, 10 * 60_000)) return;
  if (c.kind === 'champions') {
    // The champions roar (crowd, brass, boom), the board's own cue: the board after the sequence
    // stays quiet. A replay roars again (claimed per celebration).
    claimOnce(`champ:${opts.finalKey}`, 10 * 60_000);
    playChampions(`road:${key}`, opts);
    return;
  }
  if (opts.sound) {
    try {
      voice(c);
    } catch {
      /* sound never breaks the screen */
    }
  }
  const h = opts.vibrate ? hapticOf(c, opts.mine) : null;
  if (h && h.length) haptic(h);
}
