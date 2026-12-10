/**
 * Sounds and vibration of the live match moments. The big ones (goals, the whistles, cards, misses)
 * play real recordings from their cue sheets (cues.ts: the referee's whistle, the stadium crowd,
 * the theme's goal accent), the same cues the WhatsApp clips mix; the small ones (the sub board,
 * the ticker, a shoot-out kick) stay synth voices from src/lib/sfx. No-ops while sound is off or
 * audio is locked; each moment is claimed once per key so remounts never double it.
 */
import { claimOnce, mtof, noise, preloadSamples, sample, tone } from '@/lib/sfx';
import { haptic } from '@/lib/haptics';
import type { MomentKind } from './model';
import { badmintonSampleUrls, momentCues, momentSampleUrls, type MomentCue } from './cues';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

/** Fetch a theme's match recordings now (decoded once a gesture unlocks audio). */
export function preloadMatchSamples(theme?: string | null): void {
  preloadSamples(momentSampleUrls(theme).map(u => BASE + u));
}

/** The small moments' synth voices (the big ones play recordings: cues.ts). */
function synthVoice(kind: MomentKind, i: number) {
  switch (kind) {
    case 'sub':
      // the board goes up: two soft beeps
      tone({ at: i, f: mtof(84), type: 'square', gain: 0.05, a: 0.002, d: 0.09, r: 0.05, filter: { type: 'lowpass', f: 4000 } });
      tone({ at: i + 0.14, f: mtof(88), type: 'square', gain: 0.05, a: 0.002, d: 0.12, r: 0.05, filter: { type: 'lowpass', f: 4000 } });
      break;
    case 'shootout':
      // the kick
      noise({ at: i, gain: 0.3, a: 0.001, d: 0.06, r: 0.05, filter: { type: 'bandpass', f: 1500, q: 1 } });
      tone({ at: i, f: 140, to: 50, glide: 0.2, type: 'sine', gain: 0.5, a: 0.002, d: 0.3, r: 0.08 });
      break;
    case 'ticker':
      tone({ at: i, f: mtof(79), type: 'sine', gain: 0.06, a: 0.002, d: 0.25, r: 0.15, verb: 0.3 });
      tone({ at: i + 0.09, f: mtof(86), type: 'sine', gain: 0.05, a: 0.002, d: 0.3, r: 0.2, verb: 0.3 });
      break;
  }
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
  /** Seconds from now to the second beat (the scorer card, the full-time result). */
  secondS?: number;
  /** The active theme (its crowd and accent recordings). */
  theme?: string;
}

/**
 * Play a cue sheet (cues.ts) once per key: each recording at the impact + its offset. The badminton
 * moments use it (their sheets: badmintonCues and friends); `haptics` buzzes a phone at the impact.
 */
export function playCueSheet(key: string, cues: MomentCue[], o: { sound: boolean; impactS?: number; haptics?: number[] | null }): void {
  if (!claimOnce(`lm:${key}`, 60_000)) return;
  const i = Math.max(0, o.impactS ?? 0);
  if (o.sound) {
    try {
      for (const c of cues) sample(BASE + c.src, { at: Math.max(0, i + c.at), gain: c.gain, offset: c.offset, duration: c.duration });
    } catch {
      /* sound never breaks the screen */
    }
  }
  if (o.haptics?.length) window.setTimeout(() => haptic(o.haptics!), i * 1000);
}

/** Fetch the badminton moments' recordings now. */
export function preloadBadmintonSamples(theme?: string | null): void {
  preloadSamples(badmintonSampleUrls(theme).map(u => BASE + u));
}

/** Play a moment's sound and haptics once per key. */
export function playMoment(kind: MomentKind, key: string, o: MomentSfxOpts): void {
  if (!claimOnce(`lm:${key}`, 60_000)) return;
  const i = Math.max(0, o.impactS ?? 0);
  if (o.sound) {
    try {
      synthVoice(kind, i);
      const second = o.secondS != null ? o.secondS - i : undefined;
      for (const c of momentCues(kind, { theme: o.theme, second, scored: o.scored })) {
        sample(BASE + c.src, { at: Math.max(0, i + c.at), gain: c.gain, offset: c.offset, duration: c.duration });
      }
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
