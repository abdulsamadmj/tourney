/**
 * "Save video": one Wrapped slide as an Instagram story video (1080x1920, 30 fps, the slide's
 * viewer time plus a second): its entrance animation (keyframes blended, capture.ts), then the
 * final still held with a slow push-in (schedule.ts), with the slice of the music the viewer hears
 * on that slide (audio.ts). MP4 H.264/AAC through WebCodecs when the browser has it, else a
 * real-time MediaRecorder recording (encode.ts). Loaded lazily by the Wrapped page.
 */
import { STORY_H, STORY_W, type WrappedSlideKind } from '../contract';
import type { WrappedMusic } from '@/lib/tournament/wrappedSettings';
import { songFor } from '../music/songs';
import { trackSrc } from '../music/api';
import { renderClipMusic, type ClipMusic } from './audio';
import { prepareKeyframes, type FrameHost } from './capture';
import { encodeMediaRecorder, encodeWebCodecs, pickPath, probeCaps, type Caps, type Encoded } from './encode';
import { VIDEO_FPS, clipMs, framePlan, lastUse } from './schedule';

export type { FrameHost } from './capture';
export type { ClipMusic } from './audio';
export { videoExportAvailable, unlockAudioContext } from './support';
export { slideOffsetMs, clipMs } from './schedule';

/** The music of slide `offsetMs` into the story, as the viewer plays it (null when music is off). */
export function musicForClip(setting: WrappedMusic, themeId: string, offsetMs: number): ClipMusic | null {
  if (setting === 'off') return null;
  const song = songFor(themeId);
  if (typeof setting === 'object') return { kind: 'track', url: trackSrc(setting.url), offsetSec: offsetMs / 1000, fallback: song };
  return { kind: 'builtin', song, offsetSec: offsetMs / 1000 };
}

export interface SlideVideo extends Encoded {
  /** Wall time of the whole export, and of the keyframe captures, ms. */
  ms: number;
  captureMs: number;
  keyframes: number;
  durationMs: number;
  /** Where the time went, ms (keyframe render / clone / raster, music render, the encode loop). */
  phases: Record<string, number>;
}

export interface SlideVideoJob {
  host: FrameHost;
  kind: WrappedSlideKind;
  music: ClipMusic | null;
  /** From unlockAudioContext() in the tap's handler (used by the real-time fallback only). */
  audioContext?: AudioContext | null;
  signal?: AbortSignal;
  /** 0..1. */
  onProgress?: (p: number) => void;
}

/**
 * Dev builds only: `window.__wrappedVideoForce = 'mediarecorder' | 'webm' | 'opus' | 'silent'`
 * hides capabilities so the fallbacks can be tried in a browser that has everything.
 */
function devForcedCaps(c: Caps): Caps {
  if (!import.meta.env.DEV) return c;
  const force = (globalThis as { __wrappedVideoForce?: string }).__wrappedVideoForce;
  if (force === 'mediarecorder') return { ...c, h264: null };
  if (force === 'webm') return { ...c, h264: null, mrMp4Aac: null, mrMp4: null };
  if (force === 'opus') return { ...c, aac: false, mrMp4Aac: null };
  if (force === 'silent') return { ...c, aac: false, opus: false, mrMp4Aac: null, mrMp4: null };
  return c;
}

export async function makeSlideVideo(job: SlideVideoJob): Promise<SlideVideo> {
  const t0 = performance.now();
  const durationMs = clipMs(job.kind);
  const caps = devForcedCaps(await probeCaps());
  const path = pickPath(caps, job.music !== null);
  if (!path) throw new Error('This browser cannot make videos');
  const ta = performance.now();
  let audioMs = 0;
  const audioP = (job.music ? renderClipMusic(job.music, durationMs / 1000).catch(e => (console.warn('[wrapped video] music', e), null)) : Promise.resolve(null)).then(a => {
    audioMs = performance.now() - ta;
    return a;
  });

  job.onProgress?.(0.02);
  let captureMs = 0;
  const kf = await prepareKeyframes(job.host);
  const keyCount = kf.times.length;
  const timedGet = async (k: number) => {
    const before = kf.captured();
    const s = performance.now();
    const c = await kf.get(k);
    if (kf.captured() > before) {
      captureMs += performance.now() - s;
      report();
    }
    return c;
  };
  const plan = framePlan(kf.times, durationMs, VIDEO_FPS);
  const lastNeeded = kf.times.map((_, k) => lastUse(plan, k));

  const canvas = document.createElement('canvas');
  canvas.width = STORY_W;
  canvas.height = STORY_H;
  // CPU-backed: VideoFrame and the encoder read every frame back, which costs far more from a GPU canvas
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.imageSmoothingQuality = 'high';

  let framesDone = 0;
  const report = () => job.onProgress?.(Math.min(0.97, (kf.captured() + (framesDone / plan.length) * 3) / (keyCount + 3)));
  const draw = async (i: number) => {
    const f = plan[i];
    const a = await timedGet(f.a);
    const b = f.mix > 0 && f.b !== f.a ? await timedGet(f.b) : null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, STORY_W, STORY_H);
    const s = f.scale;
    ctx.setTransform(s, 0, 0, s, (STORY_W * (1 - s)) / 2, (STORY_H * (1 - s)) / 2);
    ctx.drawImage(a, 0, 0);
    if (b) {
      ctx.globalAlpha = f.mix;
      ctx.drawImage(b, 0, 0);
      ctx.globalAlpha = 1;
    }
    for (let k = 0; k < keyCount; k++) if (lastNeeded[k] <= i && k < Math.min(f.a, f.b)) kf.release(k);
    framesDone = i + 1;
    report();
  };

  let out: Encoded;
  const te = performance.now();
  if (path.path === 'webcodecs') {
    const audio = await audioP;
    out = await encodeWebCodecs({ canvas, frames: plan.length, fps: VIDEO_FPS, draw, audio, signal: job.signal }, path.codec, path.audio);
  } else {
    // real time: every keyframe must be ready before the recording starts
    for (let k = 0; k < keyCount; k++) {
      if (job.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      await timedGet(k);
      report();
    }
    const audio = await audioP;
    out = await encodeMediaRecorder({ canvas, frames: plan.length, fps: VIDEO_FPS, draw, audio, audioContext: job.audioContext, signal: job.signal }, path.mime, path.container);
  }
  const encodeMs = performance.now() - te;
  for (let k = 0; k < keyCount; k++) kf.release(k);
  canvas.width = 0;
  job.onProgress?.(1);
  const phases = { ...kf.timings, audio: audioMs, encodeLoop: encodeMs };
  return { ...out, ms: performance.now() - t0, captureMs, keyframes: keyCount, durationMs, phases };
}
