/**
 * The music of one slide's video, rendered offline: the slice of what the viewer hears while the
 * slide is on screen (the loop starts with the first slide). Built-in music: the theme's song
 * through the player's own voices in an OfflineAudioContext. Uploaded track: decoded, the matching
 * (looped) segment. Faded in and out. Null when there is no music or no Web Audio.
 */
import { MASTER, chain, voices } from '../music/player';
import { eventsAt, stepSeconds, type Song } from '../music/sequencer';
import { applyFades, limitPeak, songWindow, trackPieces } from './schedule';

export const AUDIO_RATE = 48000;
export const AUDIO_CHANNELS = 2;

export interface ClipAudio {
  sampleRate: number;
  /** One Float32Array per channel, all the clip's length. */
  channels: Float32Array[];
}

export type ClipMusic =
  | { kind: 'builtin'; song: Song; offsetSec: number }
  | { kind: 'track'; url: string; offsetSec: number; fallback: Song };

type OfflineCtor = typeof OfflineAudioContext;

function offlineCtor(): OfflineCtor | null {
  if (typeof window === 'undefined') return null;
  return window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: OfflineCtor }).webkitOfflineAudioContext ?? null;
}

/** The theme's song from song time `offsetSec`, `durSec` long. */
export async function renderSongClip(song: Song, offsetSec: number, durSec: number, sampleRate = AUDIO_RATE): Promise<ClipAudio | null> {
  const Ctor = offlineCtor();
  if (!Ctor) return null;
  const win = songWindow(song, offsetSec, durSec);
  const ctx = new Ctor(AUDIO_CHANNELS, Math.ceil(win.length * sampleRate), sampleRate);
  const { bus, tone, fader, verb } = chain(ctx);
  fader.gain.value = MASTER;
  const stepSec = stepSeconds(song.bpm);
  // the viewer's intro swell (the low-pass opening up) when the clip includes the song's start
  const swell = Math.max(2, song.introBars * 16 * stepSec);
  if (win.renderStart < swell) {
    const at = -win.renderStart;
    tone.frequency.setValueAtTime(350, Math.max(0, at));
    tone.frequency.exponentialRampToValueAtTime(18000, at + swell);
  }
  const play = voices(ctx, bus, verb);
  for (const { step, at } of win.steps) for (const e of eventsAt(song, step)) play(e, at, stepSec);
  const rendered = await ctx.startRendering();
  return slice(rendered, win.clipAt, durSec);
}

function slice(buf: AudioBuffer, fromSec: number, durSec: number): ClipAudio {
  const n = Math.round(durSec * buf.sampleRate);
  const from = Math.round(fromSec * buf.sampleRate);
  const channels: Float32Array[] = [];
  for (let c = 0; c < AUDIO_CHANNELS; c++) {
    const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
    const out = new Float32Array(n);
    out.set(src.subarray(from, Math.min(src.length, from + n)));
    channels.push(out);
  }
  applyFades(channels, buf.sampleRate);
  limitPeak(channels);
  return { sampleRate: buf.sampleRate, channels };
}

/** The uploaded track's segment (looped like the viewer's <audio loop>). Throws when it cannot be fetched or decoded. */
export async function renderTrackClip(url: string, offsetSec: number, durSec: number, sampleRate = AUDIO_RATE): Promise<ClipAudio> {
  const Ctor = offlineCtor();
  if (!Ctor) throw new Error('No Web Audio');
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(`Track: HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  const ctx = new Ctor(AUDIO_CHANNELS, 1, sampleRate);
  const buf = await ctx.decodeAudioData(bytes);
  const n = Math.round(durSec * buf.sampleRate);
  const channels = Array.from({ length: AUDIO_CHANNELS }, () => new Float32Array(n));
  let at = 0;
  for (const p of trackPieces(buf.duration, offsetSec, durSec)) {
    const from = Math.round(p.from * buf.sampleRate);
    const len = Math.min(n - at, Math.round(p.length * buf.sampleRate));
    for (let c = 0; c < AUDIO_CHANNELS; c++) {
      const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
      channels[c].set(src.subarray(from, from + len), at);
    }
    at += len;
  }
  for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= MASTER;
  applyFades(channels, buf.sampleRate);
  limitPeak(channels);
  return { sampleRate: buf.sampleRate, channels };
}

/** The clip's music; an uploaded track that cannot be loaded falls back to the theme's song. */
export async function renderClipMusic(music: ClipMusic, durSec: number): Promise<ClipAudio | null> {
  if (music.kind === 'track') {
    try {
      return await renderTrackClip(music.url, music.offsetSec, durSec);
    } catch (e) {
      console.warn('[wrapped video] uploaded track unavailable, using the theme music', e);
      return renderSongClip(music.fallback, music.offsetSec, durSec);
    }
  }
  return renderSongClip(music.song, music.offsetSec, durSec);
}
