/**
 * Narrator playback shared by every voice that plays AudioBuffers (Kokoro in neural/client.ts, the
 * pre-rendered commentary clips in library/): the sfx AudioContext, one "auction hall" chain per
 * context (presence EQ, light compression, short room), silence trimming and part joining.
 * Moved here unchanged from neural/client.ts so both voices share one chain and one hall target.
 */
import { sfxEngine } from '@/lib/sfx/engine';

/** Pause between joined clip parts (s). */
export const PART_GAP = 0.06;

/** Trim leading / trailing near-silence (keeps 25ms of air) so joined parts flow. */
export function trimSilence(pcm: Float32Array, sampleRate: number, threshold = 0.012): Float32Array {
  let a = 0;
  let b = pcm.length - 1;
  while (a < b && Math.abs(pcm[a]) < threshold) a++;
  while (b > a && Math.abs(pcm[b]) < threshold) b--;
  const pad = Math.round(sampleRate * 0.025);
  return pcm.subarray(Math.max(0, a - pad), Math.min(pcm.length, b + pad + 1));
}

/** Join clip parts into one buffer with a short breath between them (default 60ms). */
export function joinBuffers(bufs: AudioBuffer[], gapSec = PART_GAP): AudioBuffer {
  if (bufs.length === 1) return bufs[0];
  const sr = bufs[0].sampleRate;
  const gap = Math.round(sr * Math.max(0, gapSec));
  const len = bufs.reduce((n, b) => n + b.length, 0) + gap * (bufs.length - 1);
  const out = new AudioBuffer({ length: len, sampleRate: sr, numberOfChannels: 1 });
  const data = out.getChannelData(0);
  let at = 0;
  bufs.forEach(b => {
    data.set(b.getChannelData(0), at);
    at += b.length + gap;
  });
  return out;
}

/* ---------------------------------------------------------------- hall chain */
let hall: { ctx: AudioContext; input: GainNode; presence: BiquadFilterNode; wet: GainNode } | null = null;
let hallTarget = { presenceDb: 3.5, wet: 0.16 };

function hallFor(ctx: AudioContext): GainNode {
  if (hall && hall.ctx === ctx) return hall.input;
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 85;
  const body = ctx.createBiquadFilter();
  body.type = 'lowshelf';
  body.frequency.value = 180;
  body.gain.value = 2;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3200;
  presence.Q.value = 0.9;
  presence.gain.value = hallTarget.presenceDb;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -22;
  comp.knee.value = 8;
  comp.ratio.value = 3.2;
  comp.attack.value = 0.004;
  comp.release.value = 0.14;
  const dry = ctx.createGain();
  dry.gain.value = 1.15;
  // Short room: generated stereo impulse (~0.7s exponential decay, 14ms pre-delay).
  const len = Math.floor(ctx.sampleRate * 0.7);
  const pre = Math.floor(ctx.sampleRate * 0.014);
  const ir = ctx.createBuffer(2, len + pre, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i + pre] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  const room = ctx.createConvolver();
  room.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = hallTarget.wet;
  input.connect(hp);
  hp.connect(body);
  body.connect(presence);
  presence.connect(comp);
  comp.connect(dry);
  dry.connect(ctx.destination);
  comp.connect(room);
  room.connect(wet);
  wet.connect(ctx.destination);
  hall = { ctx, input, presence, wet };
  return input;
}

/** Hall "lean in": presence EQ gain (dB) and room send, ramped (time constant 0.25s). */
export function setHall(h: { presenceDb: number; wet: number }): void {
  if (!Number.isFinite(h.presenceDb) || !Number.isFinite(h.wet)) return;
  hallTarget = { presenceDb: h.presenceDb, wet: h.wet };
  if (!hall) return;
  const t = hall.ctx.currentTime;
  try {
    hall.presence.gain.setTargetAtTime(h.presenceDb, t, 0.25);
    hall.wet.gain.setTargetAtTime(h.wet, t, 0.25);
  } catch {
    /* context closed */
  }
}

/**
 * Play through the hall chain on the sfx AudioContext; returns a stop function, or null when the
 * context is not running. `onEnd` fires once. `rate` is the playback rate (intensity tempo,
 * 1 = as rendered); a clip keeps the rate it started with.
 */
export function playBuffer(buf: AudioBuffer, onEnd: () => void, volume: number, rate = 1): (() => void) | null {
  const ctx = sfxEngine().context();
  if (!ctx || ctx.state !== 'running') return null;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  if (rate !== 1 && Number.isFinite(rate)) src.playbackRate.value = Math.min(1.2, Math.max(0.8, rate));
  const g = ctx.createGain();
  g.gain.value = Math.max(0, Math.min(1, volume));
  src.connect(g);
  g.connect(hallFor(ctx));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    onEnd();
  };
  src.onended = finish;
  src.start();
  return () => {
    if (done) return;
    done = true;
    src.onended = null;
    const t = ctx.currentTime;
    try {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + 0.04);
      src.stop(t + 0.05);
    } catch {
      /* already stopped */
    }
  };
}
