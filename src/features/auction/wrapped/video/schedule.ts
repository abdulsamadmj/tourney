/**
 * Video export timing, pure (unit tested in src/__tests__/wrappedVideo.test.ts).
 *
 * A slide's video: the entrance animation, sampled as a few keyframes (captureTimes) and blended
 * at 30 fps (framePlan: each output frame crossfades two neighbouring keyframes), then the final
 * still held with a slow push-in. The music is the slice of the viewer's loop this slide plays
 * over (slideOffsetMs + songWindow / trackPieces), faded in and out (applyFades).
 */
import { StepClock, stepSeconds, type Song } from '../music/sequencer';
import type { WrappedSlideKind } from '../contract';

/** Viewer time per slide (WrappedPage), ms. */
export const SLIDE_MS = 5000;
export const LONG_SLIDE_MS = 7000;
export const slideMs = (kind: WrappedSlideKind) => (kind === 'squads' || kind === 'summary' ? LONG_SLIDE_MS : SLIDE_MS);

export const VIDEO_FPS = 30;
/** The clip is the slide's viewer time plus this tail. */
export const VIDEO_TAIL_MS = 1000;
/** Longest entrance captured (later motion is cut to the final still). */
export const MAX_ENTRANCE_MS = 3000;
/** Shortest entrance worth capturing; below it the video is the still with the push-in. */
export const MIN_ENTRANCE_MS = 120;
export const MIN_KEYFRAMES = 4;
export const MAX_KEYFRAMES = 10;
/** About one keyframe per this many ms of entrance. */
export const KEYFRAME_SPACING_MS = 140;
/** Push-in over the hold: the final scale (1.06 = 6% closer). */
export const PUSH_IN = 0.06;

export const clipMs = (kind: WrappedSlideKind) => slideMs(kind) + VIDEO_TAIL_MS;

/** Where slide `index` starts on the viewer's music clock (the loop starts with the first slide), ms. */
export function slideOffsetMs(kinds: readonly WrappedSlideKind[], index: number): number {
  let t = 0;
  for (let i = 0; i < index && i < kinds.length; i++) t += slideMs(kinds[i]);
  return t;
}

/**
 * The entrance length to capture: the end of the last finite animation (and a JS clock's end),
 * clamped to MAX_ENTRANCE_MS. Infinite animations (tickers, pulses) do not count.
 */
export function entranceMs(animationEnds: readonly (number | null | undefined)[], clockUntil = 0): number {
  let end = Math.max(0, clockUntil);
  for (const e of animationEnds) if (typeof e === 'number' && Number.isFinite(e)) end = Math.max(end, e);
  return Math.min(MAX_ENTRANCE_MS, Math.round(end));
}

/**
 * Slide times (ms) of the entrance keyframes: evenly spaced from 0, the last one before the end
 * (the final still is shown at `entrance`). Empty when there is no entrance worth capturing.
 */
export function captureTimes(entrance: number): number[] {
  if (!(entrance >= MIN_ENTRANCE_MS)) return [];
  const n = Math.min(MAX_KEYFRAMES, Math.max(MIN_KEYFRAMES, Math.round(entrance / KEYFRAME_SPACING_MS)));
  return Array.from({ length: n }, (_, k) => Math.round((k * entrance) / n));
}

export interface PlannedFrame {
  /** Output frame time, ms. */
  t: number;
  /** Keyframe drawn first, and the one blended over it with alpha `mix` (0..1). */
  a: number;
  b: number;
  mix: number;
  /** Push-in scale about the centre (1 = none). */
  scale: number;
}

const easeInOutSine = (x: number) => 0.5 - Math.cos(Math.PI * Math.min(1, Math.max(0, x))) / 2;

/**
 * Every output frame of the clip. `keyTimes`: the slide time of each keyframe, ascending; the last
 * one is the final still, shown from its time to the end. Frames between two keyframes crossfade
 * them; after the last, the still is held and pushed in slowly (eased, from zero speed).
 */
export function framePlan(keyTimes: readonly number[], durationMs: number, fps = VIDEO_FPS, push = PUSH_IN): PlannedFrame[] {
  if (!keyTimes.length) throw new Error('framePlan needs at least one keyframe');
  const count = Math.max(1, Math.round((durationMs / 1000) * fps));
  const last = keyTimes.length - 1;
  const hold = keyTimes[last];
  const out: PlannedFrame[] = [];
  let k = 0;
  for (let i = 0; i < count; i++) {
    const t = (i * 1000) / fps;
    const scale = 1 + push * easeInOutSine(durationMs > hold ? (t - hold) / (durationMs - hold) : 0);
    if (t >= hold) {
      out.push({ t, a: last, b: last, mix: 0, scale });
      continue;
    }
    while (k < last - 1 && t >= keyTimes[k + 1]) k++;
    if (t < keyTimes[0]) {
      out.push({ t, a: 0, b: 0, mix: 0, scale });
      continue;
    }
    const span = keyTimes[k + 1] - keyTimes[k];
    const mix = span > 0 ? Math.min(1, Math.max(0, (t - keyTimes[k]) / span)) : 1;
    out.push({ t, a: k, b: k + 1, mix, scale });
  }
  return out;
}

/** The last frame (index into the plan) that still needs keyframe `k`; -1 when none does. */
export function lastUse(plan: readonly PlannedFrame[], k: number): number {
  for (let i = plan.length - 1; i >= 0; i--) if (plan[i].a === k || (plan[i].b === k && plan[i].mix > 0)) return i;
  return -1;
}

// ---- audio --------------------------------------------------------------------------------------

/** Seconds of song rendered before the clip starts, so held pads and the reverb are already sounding. */
export const AUDIO_PREROLL = 2.5;
export const AUDIO_FADE_IN = 0.25;
export const AUDIO_FADE_OUT = 0.9;

export interface SongWindow {
  /** Song time (s) at the start of the offline render (>= 0). */
  renderStart: number;
  /** Seconds into the render where the clip starts. */
  clipAt: number;
  /** Render length, s (clipAt + the clip). */
  length: number;
  /** The steps to schedule: global step number and its time in the render, s. */
  steps: { step: number; at: number }[];
}

/**
 * The part of a song to render offline for a clip of `durSec` starting at song time `offsetSec`:
 * from up to AUDIO_PREROLL before it (never before the song's start) to its end.
 */
export function songWindow(song: Song, offsetSec: number, durSec: number, preroll = AUDIO_PREROLL): SongWindow {
  const offset = Math.max(0, offsetSec);
  const renderStart = Math.max(0, offset - preroll);
  const clipAt = offset - renderStart;
  const length = clipAt + durSec;
  const clock = new StepClock(song.bpm, song.swing ?? 0, 0);
  const d = stepSeconds(song.bpm);
  const steps: { step: number; at: number }[] = [];
  for (let step = Math.max(0, Math.floor(renderStart / d) - 1); ; step++) {
    const time = clock.timeOf(step);
    if (time >= renderStart + length) break;
    if (time >= renderStart) steps.push({ step, at: time - renderStart });
  }
  return { renderStart, clipAt, length, steps };
}

/**
 * An uploaded track loops in the viewer: the pieces (source start and length, s) that make up the
 * clip [offsetSec, offsetSec + durSec) of the looped track, in order.
 */
export function trackPieces(trackSec: number, offsetSec: number, durSec: number): { from: number; length: number }[] {
  if (!(trackSec > 0) || !(durSec > 0)) return [];
  const out: { from: number; length: number }[] = [];
  let from = ((offsetSec % trackSec) + trackSec) % trackSec;
  let left = durSec;
  for (let guard = 0; left > 1e-9 && guard < 10_000; guard++) {
    const length = Math.min(left, trackSec - from);
    out.push({ from, length });
    left -= length;
    from = 0;
  }
  return out;
}

/** Linear fade in over `inSec` and out over `outSec`, in place. */
export function applyFades(channels: Float32Array[], sampleRate: number, inSec = AUDIO_FADE_IN, outSec = AUDIO_FADE_OUT): void {
  for (const ch of channels) {
    const n = ch.length;
    const fi = Math.min(n, Math.round(inSec * sampleRate));
    const fo = Math.min(n, Math.round(outSec * sampleRate));
    for (let i = 0; i < fi; i++) ch[i] *= i / fi;
    for (let i = 0; i < fo; i++) ch[n - 1 - i] *= i / fo;
  }
}

/** Scales the clip down when it peaks above `ceiling` (the encoder would clip it), in place. */
export function limitPeak(channels: Float32Array[], ceiling = 0.95): number {
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
  if (peak <= ceiling) return 1;
  const k = ceiling / peak;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= k;
  return k;
}
