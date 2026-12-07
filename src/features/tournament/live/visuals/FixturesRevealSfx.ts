/**
 * Sound and vibration of the fixtures reveal. The sound is a score (FixturesRevealScore: a
 * beat-synced cue sheet from the same plan the screen plays) rendered with the synth kit
 * (src/lib/sfx/kit.ts) and played ahead on the audio clock (src/lib/sfx/scorePlayer.ts): no
 * audio files. Sound off / locked: silent until it can play, then it joins at the next bar.
 * Vibration follows the beats the screen shows (title slams, locks, the drop), strong for the
 * captain's own fixtures.
 */
import { claimOnce } from '@/lib/sfx';
import { HEART_GAP, hz, type Kit } from '@/lib/sfx/kit';
import { playScore, type ScorePlayback } from '@/lib/sfx/scorePlayer';
import { haptic } from '@/lib/haptics';
import type { FixturesScore, ScoreNote } from './FixturesRevealScore';

/** One note of the score on the kit at audio time `when` (s). */
export function renderScoreNote(kit: Kit, n: ScoreNote, when: number): void {
  const g = n.g ?? 1;
  const dur = (n.dur ?? 0) / 1000;
  const notes = n.n ?? [];
  const t = when;
  switch (n.v) {
    case 'kick':
      kit.kick(t, g);
      break;
    case 'clap':
      kit.clap(t, g);
      break;
    case 'hat':
      kit.hat(t, g, false, n.pan ?? 0);
      break;
    case 'ohat':
      kit.hat(t, g, true, n.pan ?? 0);
      break;
    case 'tick':
      kit.tick(t, g, (n.x ?? 0) > 0.5);
      break;
    case 'heart':
      kit.heart(t, HEART_GAP, g);
      break;
    case 'impact':
      kit.impact(t, g, (n.x ?? 1) > 0.5);
      break;
    case 'crash':
      kit.crash(t, g);
      break;
    case 'roll':
      kit.roll(t, dur, 60 / 128 / 4, g);
      break;
    case 'riser':
      kit.riser(t, dur, g, (n.x ?? 0) > 0.5);
      break;
    case 'stab':
      kit.stab(t, notes, g, dur || 0.32, n.x ?? 0.6);
      break;
    case 'lead':
      for (const m of notes) kit.lead(t, m, dur || 0.2, g, n.tag === 'hero', n.x ?? 0.7);
      break;
    case 'bass':
      for (const m of notes) kit.bass(t, m, dur || 0.18, g);
      break;
    case 'arp':
      for (const m of notes) kit.pluck(t, m, g, n.x ?? 0.5, n.pan ?? 0);
      break;
    case 'pad':
      kit.pad(t, notes, dur || 2, g);
      break;
    case 'whoosh':
      kit.whoosh(t, dur || 0.4, g);
      break;
    case 'lock': {
      // the two sides meet ON the beat: crack, tonal stab, sub drop (and a sparkle on your own)
      const big = (n.x ?? 0) >= 1;
      kit.noise(t, { gain: 0.3 * g, a: 0.0008, d: 0.05, r: 0.03, filter: { type: 'bandpass', f: 1900, q: 0.9 } }, t * 67);
      kit.subDrop(t, g * (big ? 1.2 : 1), big ? 120 : 150, 36, big ? 0.6 : 0.32);
      if (notes.length > 1) kit.stab(t, notes, g, 0.9, 1);
      for (const m of notes.slice(0, 1)) {
        const f = hz(m);
        kit.tone(t, { f, type: 'square', gain: 0.1 * g, a: 0.001, d: 0.16, r: 0.06, filter: { type: 'lowpass', f: 2600 + 2400 * (n.x ?? 0), to: 900, q: 3 }, verb: 0.25 });
        kit.tone(t, { f: f / 2, type: 'sawtooth', gain: 0.07 * g, a: 0.001, d: 0.12, r: 0.05, filter: { type: 'lowpass', f: 1800, to: 500 } });
        kit.fm(t, { f: f * 2, ratio: 3.5, index: 1.4, gain: 0.04 * g, a: 0.001, d: 0.35, r: 0.2, verb: 0.35 });
      }
      if (n.mine) {
        const top = notes[0] ?? 81;
        [7, 12, 19, 24].forEach((s, i) => kit.bell(t + 0.06 + i * 0.06, top + s, 0.9, -0.3 + i * 0.2));
      }
      break;
    }
    case 'stamp':
      kit.stamp(t, g);
      break;
    case 'whip':
      kit.whip(t, dur || 0.3, g, n.pan ?? 0);
      break;
    case 'cheer':
      kit.cheer(t, dur || 2.5, g);
      break;
    case 'bell':
      for (const m of notes) kit.bell(t, m, g, n.pan ?? 0);
      break;
  }
}

/* ------------------------------------------------------------------ the shared playback */

interface Shared {
  playback: ScorePlayback;
  refs: number;
  release: ReturnType<typeof setTimeout> | null;
}

const playing = new Map<string, Shared>();

/**
 * Play the score of the reveal `key` (one playback per key, however many hosts mount it; a
 * StrictMode remount keeps the same one). Returns the release: the last release stops it, fading
 * over `fadeSec` (a skip cuts it short; the natural end lets the tail ring).
 */
export function startFixturesScore(key: string, score: FixturesScore, elapsed: () => number, lateMs?: number): (fadeSec?: number) => void {
  let s = playing.get(key);
  if (s) {
    s.refs++;
    if (s.release) clearTimeout(s.release);
    s.release = null;
  } else {
    s = { playback: playScore(score, renderScoreNote, { elapsed, lateMs }), refs: 1, release: null };
    playing.set(key, s);
  }
  const mine = s;
  let released = false;
  return (fadeSec = 0.06) => {
    if (released) return;
    released = true;
    mine.refs--;
    if (mine.refs > 0) return;
    // deferred: a remount in the same tick (StrictMode) picks it up again
    mine.release = setTimeout(() => {
      if (mine.refs > 0) return;
      mine.playback.stop(fadeSec);
      if (playing.get(key) === mine) playing.delete(key);
    }, 0);
  };
}

/* ------------------------------------------------------------------ haptics */

export type FxCue = 'intro' | 'title' | 'lock' | 'stamp' | 'final' | 'outro';

/** Phone haptics on the beats: the viewer's own fixtures get the strong ones. */
const HAPTIC: Record<FxCue, { mine: number[]; other: number[] }> = {
  intro: { mine: [30], other: [30] },
  title: { mine: [40], other: [24] },
  lock: { mine: [90, 50, 160], other: [16] },
  stamp: { mine: [30], other: [] },
  final: { mine: [120, 60, 220], other: [40] },
  outro: { mine: [70, 40, 120, 40, 200], other: [50] },
};

export function vibrateFixturesCue(cue: FxCue, key: string, mine: boolean): void {
  if (!claimOnce(`fx:hap:${cue}:${key}`, 60_000)) return;
  const h = HAPTIC[cue];
  const pattern = mine ? h.mine : h.other;
  if (pattern.length) haptic(pattern);
}
