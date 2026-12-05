/**
 * Encoding of the composed frames and the music into a file.
 *
 * 1. WebCodecs (the main path, faster than real time): VideoEncoder H.264 (avc1) and AudioEncoder
 *    AAC (mp4a.40.2, else Opus) into an MP4 (mp4.ts). What Instagram takes: MP4, H.264, AAC.
 * 2. MediaRecorder (fallback, real time): the canvas' captureStream plus the music through a
 *    MediaStreamAudioDestinationNode; MP4 when the browser records it, else WebM.
 *
 * pickPath() chooses from the probed capabilities (pure, unit tested).
 */
import { STORY_H, STORY_W } from '../contract';
import { aacConfig, annexBToAvcc, avcCFromAnnexB, isAnnexB, muxMp4, opusConfig, videoSamples, type Mp4Sample, type Mp4Track } from './mp4';
import type { ClipAudio } from './audio';

export const VIDEO_BITRATE = 6_000_000;
export const AUDIO_BITRATE = 128_000;
/** H.264 High, Main, Baseline at level 4.0 (1080x1920 at 30 fps needs level 4). */
export const AVC_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640032'];
const MR_MP4_AAC = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42e01e,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs="avc1, mp4a"'];
const MR_MP4 = ['video/mp4;codecs=avc1,opus', 'video/mp4'];
const MR_WEBM = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

export interface Caps {
  /** A supported H.264 encoder codec string, or null. */
  h264: string | null;
  aac: boolean;
  opus: boolean;
  /** MediaRecorder mime types it records (first supported of each kind), or null. */
  mrMp4Aac: string | null;
  mrMp4: string | null;
  mrWebm: string | null;
}

export type EncodePath =
  | { path: 'webcodecs'; codec: string; audio: 'aac' | 'opus' | null }
  | { path: 'mediarecorder'; mime: string; container: 'mp4' | 'webm' };

/**
 * The best way to make the video: MP4 with AAC through WebCodecs; else a recorded MP4 with AAC;
 * else WebCodecs with Opus; else any recorded MP4; else a silent WebCodecs MP4; else WebM.
 */
export function pickPath(c: Caps, wantAudio: boolean): EncodePath | null {
  const wc = (audio: 'aac' | 'opus' | null): EncodePath => ({ path: 'webcodecs', codec: c.h264!, audio });
  const mr = (mime: string): EncodePath => ({ path: 'mediarecorder', mime, container: mime.startsWith('video/mp4') ? 'mp4' : 'webm' });
  if (!wantAudio) {
    if (c.h264) return wc(null);
    if (c.mrMp4Aac ?? c.mrMp4) return mr((c.mrMp4Aac ?? c.mrMp4)!);
    return c.mrWebm ? mr(c.mrWebm) : null;
  }
  if (c.h264 && c.aac) return wc('aac');
  if (c.mrMp4Aac) return mr(c.mrMp4Aac);
  if (c.h264 && c.opus) return wc('opus');
  if (c.mrMp4) return mr(c.mrMp4);
  if (c.h264) return wc(null);
  if (c.mrWebm) return mr(c.mrWebm);
  return null;
}

export { videoExportAvailable } from './support';

const mrSupported = (list: string[]): string | null => {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return null;
  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  return list.find(m => MediaRecorder.isTypeSupported(m)) ?? null;
};

let capsPromise: Promise<Caps> | null = null;

/** Probes the encoders once per page. */
export function probeCaps(): Promise<Caps> {
  capsPromise ??= (async () => {
    let h264: string | null = null;
    if (typeof VideoEncoder === 'function' && typeof VideoFrame === 'function') {
      for (const codec of AVC_CODECS) {
        try {
          const r = await VideoEncoder.isConfigSupported({ codec, width: STORY_W, height: STORY_H, bitrate: VIDEO_BITRATE, framerate: 30, avc: { format: 'avc' } });
          if (r.supported) {
            h264 = codec;
            break;
          }
        } catch {
          /* next */
        }
      }
    }
    const audioOk = async (codec: string) => {
      if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') return false;
      try {
        return (await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: AUDIO_BITRATE })).supported === true;
      } catch {
        return false;
      }
    };
    const [aac, opus] = await Promise.all([audioOk('mp4a.40.2'), audioOk('opus')]);
    return { h264, aac, opus, mrMp4Aac: mrSupported(MR_MP4_AAC), mrMp4: mrSupported(MR_MP4), mrWebm: mrSupported(MR_WEBM) };
  })();
  return capsPromise;
}

/** Draws output frame `i` onto the canvas (the caller's composer); may await keyframe captures. */
export type DrawFrame = (i: number) => Promise<void>;

export interface EncodeJob {
  canvas: HTMLCanvasElement;
  frames: number;
  fps: number;
  draw: DrawFrame;
  audio: ClipAudio | null;
  /** MediaRecorder path: a context unlocked by the user's tap (support.ts), else one is created. */
  audioContext?: AudioContext | null;
  signal?: AbortSignal;
  /** 0..1 over the frames. */
  onProgress?: (p: number) => void;
}

export interface Encoded {
  blob: Blob;
  container: 'mp4' | 'webm';
  audio: 'aac' | 'opus' | 'recorded' | null;
  path: EncodePath['path'];
}

const aborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
};

// ---- WebCodecs ----------------------------------------------------------------------------------

/** Resolves when the encoder takes the next frame off its queue (polling where there is no event). */
function dequeued(enc: VideoEncoder): Promise<void> {
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      enc.removeEventListener('dequeue', done);
      resolve();
    };
    const timer = setTimeout(done, 30);
    enc.addEventListener('dequeue', done);
  });
}

export async function encodeWebCodecs(job: EncodeJob, codec: string, audioCodec: 'aac' | 'opus' | null): Promise<Encoded> {
  const { canvas, frames, fps } = job;
  const frameUs = 1e6 / fps;
  const chunks: { data: Uint8Array; timestamp: number; key: boolean }[] = [];
  let avcC: Uint8Array | null = null;
  let annexB: boolean | null = null;
  let failure: unknown = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const desc = meta?.decoderConfig?.description;
      if (desc && !avcC) avcC = toBytes(desc);
      // The format is decided once, by the first chunk: a decoder description means AVCC samples
      // (what avc.format 'avc' asks for). Sniffing each sample would mistake an AVCC sample of
      // 256-511 bytes (length 00 00 01 xx) for an Annex B start code.
      annexB ??= !avcC && isAnnexB(data);
      if (annexB) {
        if (!avcC && chunk.type === 'key') avcC = avcCFromAnnexB(data);
        chunks.push({ data: annexBToAvcc(data), timestamp: chunk.timestamp, key: chunk.type === 'key' });
      } else chunks.push({ data, timestamp: chunk.timestamp, key: chunk.type === 'key' });
    },
    error: e => (failure = e),
  });
  enc.configure({
    codec,
    width: canvas.width,
    height: canvas.height,
    bitrate: VIDEO_BITRATE,
    framerate: fps,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  });
  try {
    for (let i = 0; i < frames; i++) {
      aborted(job.signal);
      if (failure) throw failure;
      await job.draw(i);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * frameUs), duration: Math.round(frameUs) });
      enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      while (enc.encodeQueueSize > 4) await dequeued(enc);
      job.onProgress?.((i + 1) / frames);
    }
    await enc.flush();
    if (failure) throw failure;
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
  if (!avcC) throw new Error('H.264 encoder gave no decoder configuration');
  const timescale = fps * 1000;
  const tracks: Mp4Track[] = [{ type: 'video', width: canvas.width, height: canvas.height, timescale, avcC, samples: videoSamples(chunks, timescale, frameUs) }];
  let audioUsed: Encoded['audio'] = null;
  if (job.audio && audioCodec) {
    aborted(job.signal);
    const a = await encodeAudio(job.audio, audioCodec);
    if (a) {
      tracks.push(a);
      audioUsed = audioCodec;
    }
  }
  const bytes = muxMp4(tracks);
  return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'video/mp4' }), container: 'mp4', audio: audioUsed, path: 'webcodecs' };
}

function toBytes(src: AllowSharedBufferSource): Uint8Array {
  if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0));
  const view = src as ArrayBufferView;
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer);
}

async function encodeAudio(audio: ClipAudio, codec: 'aac' | 'opus'): Promise<Mp4Track | null> {
  const { sampleRate, channels } = audio;
  const nch = channels.length;
  const samples: { data: Uint8Array; timestamp: number; duration: number }[] = [];
  let desc: Uint8Array | null = null;
  let failure: unknown = null;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const d = meta?.decoderConfig?.description;
      if (d && !desc) desc = toBytes(d);
      samples.push({ data, timestamp: chunk.timestamp, duration: chunk.duration ?? 0 });
    },
    error: e => (failure = e),
  });
  enc.configure({ codec: codec === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate, numberOfChannels: nch, bitrate: AUDIO_BITRATE });
  try {
    const block = 4800;
    const total = channels[0].length;
    for (let at = 0; at < total; at += block) {
      const n = Math.min(block, total - at);
      const planar = new Float32Array(n * nch);
      for (let c = 0; c < nch; c++) planar.set(channels[c].subarray(at, at + n), c * n);
      const data = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: n, numberOfChannels: nch, timestamp: Math.round((at / sampleRate) * 1e6), data: planar });
      enc.encode(data);
      data.close();
    }
    await enc.flush();
    if (failure) throw failure;
  } catch (e) {
    console.warn('[wrapped video] audio encoding failed, the video stays silent', e);
    return null;
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
  // the encoder pads the last frame: keep the track no longer than the clip
  const clipUs = (channels[0].length / sampleRate) * 1e6;
  while (samples.length > 1 && samples[samples.length - 1].timestamp >= clipUs) samples.pop();
  if (!samples.length) return null;
  // durations from the timestamps (AAC: 1024 frames, Opus: 960 at 48 kHz)
  const frameLen = codec === 'aac' ? 1024 : Math.round(sampleRate * 0.02);
  const mp4Samples: Mp4Sample[] = samples.map((s, i) => {
    const next = samples[i + 1];
    const d = next ? Math.round(((next.timestamp - s.timestamp) * sampleRate) / 1e6) : Math.round((s.duration * sampleRate) / 1e6) || frameLen;
    return { data: s.data, duration: d > 0 ? d : frameLen, key: true };
  });
  const config = codec === 'aac' ? (desc && (desc as Uint8Array).length >= 2 ? desc : aacConfig(sampleRate, nch)) : opusConfig(sampleRate, nch, desc);
  return { type: 'audio', codec, sampleRate, channels: nch, config, samples: mp4Samples, bitrate: AUDIO_BITRATE };
}

// ---- MediaRecorder ------------------------------------------------------------------------------

/**
 * Real-time recording: every frame is drawn ahead (the composer needs the keyframes anyway), then
 * played onto the canvas at `fps` while the recorder runs, with the music played into the stream.
 */
export async function encodeMediaRecorder(job: EncodeJob, mime: string, container: 'mp4' | 'webm'): Promise<Encoded> {
  const { canvas, frames, fps } = job;
  // render every frame first into bitmaps would cost too much memory: draw live, the composer is
  // fast once the keyframes are captured (capture them all up front)
  await job.draw(0);
  const stream = canvas.captureStream(fps);
  let audioCtx: AudioContext | null = null;
  let ownCtx: AudioContext | null = null;
  let source: AudioBufferSourceNode | null = null;
  if (job.audio) {
    try {
      if (job.audioContext && job.audioContext.state !== 'closed') audioCtx = job.audioContext;
      else {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        audioCtx = ownCtx = new AC({ sampleRate: job.audio.sampleRate });
      }
      await audioCtx.resume().catch(() => undefined);
      const buf = audioCtx.createBuffer(job.audio.channels.length, job.audio.channels[0].length, job.audio.sampleRate);
      job.audio.channels.forEach((ch, c) => buf.getChannelData(c).set(ch));
      const dest = audioCtx.createMediaStreamDestination();
      source = audioCtx.createBufferSource();
      source.buffer = buf;
      source.connect(dest);
      for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    } catch (e) {
      console.warn('[wrapped video] no audio in the recording', e);
    }
  }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: VIDEO_BITRATE, audioBitsPerSecond: AUDIO_BITRATE });
  const parts: Blob[] = [];
  rec.ondataavailable = e => e.data.size && parts.push(e.data);
  const stopped = new Promise<void>(r => (rec.onstop = () => r()));
  rec.start(500);
  source?.start();
  const t0 = performance.now();
  try {
    let shown = 0;
    while (shown < frames) {
      aborted(job.signal);
      const due = Math.min(frames - 1, Math.floor(((performance.now() - t0) / 1000) * fps));
      if (due >= shown) {
        await job.draw(due);
        shown = due + 1;
        job.onProgress?.(shown / frames);
      }
      await new Promise(r => requestAnimationFrame(() => r(null)));
    }
    // hold the last frame for one more frame time so the recorder catches it
    await new Promise(r => setTimeout(r, 1000 / fps));
  } finally {
    if (rec.state !== 'inactive') rec.stop();
    await stopped;
    source?.stop();
    stream.getTracks().forEach(t => t.stop());
    void ownCtx?.close().catch(() => undefined);
  }
  const type = (rec.mimeType || mime).split(';')[0];
  return { blob: new Blob(parts, { type }), container, audio: job.audio ? 'recorded' : null, path: 'mediarecorder' };
}
