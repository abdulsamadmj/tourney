/**
 * Auction Wrapped "Save video": the pure parts of src/features/auction/wrapped/video/ (frame
 * schedule, keyframe crossfade timing, music segment math, the MP4 muxer read back box by box,
 * the H.264 / AAC / Opus config helpers, the encoding path choice), the video file names, and the
 * frame clock a JS-driven skin (Solari) reads while frames are captured. The real encode runs in
 * headless Chrome (see the PR notes); WebCodecs is not available under Node.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AUDIO_PREROLL,
  LONG_SLIDE_MS,
  MAX_ENTRANCE_MS,
  MAX_KEYFRAMES,
  MIN_KEYFRAMES,
  PUSH_IN,
  SLIDE_MS,
  VIDEO_FPS,
  applyFades,
  captureTimes,
  clipMs,
  entranceMs,
  framePlan,
  lastUse,
  limitPeak,
  slideMs,
  slideOffsetMs,
  songWindow,
  trackPieces,
} from '../features/auction/wrapped/video/schedule';
import {
  aacConfig,
  annexBNalus,
  annexBToAvcc,
  avcCFromAnnexB,
  isAnnexB,
  muxMp4,
  opusConfig,
  runs,
  videoSamples,
  type Mp4AudioTrack,
  type Mp4Sample,
  type Mp4VideoTrack,
} from '../features/auction/wrapped/video/mp4';
import { pickPath, type Caps } from '../features/auction/wrapped/video/encode';
import { StepClock, stepSeconds, type Song } from '../features/auction/wrapped/music/sequencer';
import { SONGS } from '../features/auction/wrapped/music/songs';
import { videoName, exportName, slidesFor } from '../features/auction/wrapped/slides';
import { SAMPLE_WRAPPED } from '../features/auction/wrapped/sample';
import { cssPropName } from '../features/auction/wrapped/export';
import { WrappedFrameClockContext, type WrappedFrameClock } from '../features/auction/wrapped/frameClock';
import { solariWrapped } from '../features/auction/experiences/solari/wrapped';
import type { WrappedSlideKind } from '../features/auction/wrapped/contract';

// ---- schedule -----------------------------------------------------------------------------------

describe('video schedule: clip length and the music offset of a slide', () => {
  it('a clip is the viewer time of the slide plus one second', () => {
    expect(slideMs('topSigning')).toBe(SLIDE_MS);
    expect(slideMs('squads')).toBe(LONG_SLIDE_MS);
    expect(slideMs('summary')).toBe(LONG_SLIDE_MS);
    expect(clipMs('topSigning')).toBe(6000);
    expect(clipMs('summary')).toBe(8000);
  });

  it('slide i starts after the viewer time of every slide before it', () => {
    const kinds: WrappedSlideKind[] = ['intro', 'topSigning', 'squads', 'outro', 'summary'];
    expect(slideOffsetMs(kinds, 0)).toBe(0);
    expect(slideOffsetMs(kinds, 1)).toBe(5000);
    expect(slideOffsetMs(kinds, 3)).toBe(5000 + 5000 + 7000);
    expect(slideOffsetMs(kinds, 4)).toBe(22000);
    expect(slideOffsetMs(kinds, 99)).toBe(5000 * 3 + 7000 * 2);
  });
});

describe('video schedule: which moments of the entrance are captured', () => {
  it('the entrance ends with the last finite animation; loops and missing timings do not count', () => {
    expect(entranceMs([380, 1000, 660, Infinity, null, undefined])).toBe(1000);
    expect(entranceMs([])).toBe(0);
    expect(entranceMs([200], 1800)).toBe(1800); // a JS clock's end
    expect(entranceMs([9000])).toBe(MAX_ENTRANCE_MS);
    expect(entranceMs([579.6])).toBe(580);
  });

  it('no entrance (or a blink) captures nothing: the video is the still with the push-in', () => {
    expect(captureTimes(0)).toEqual([]);
    expect(captureTimes(80)).toEqual([]);
    expect(captureTimes(Number.NaN)).toEqual([]);
  });

  it('keyframes are evenly spaced from 0 and stop before the end (the still is shown there)', () => {
    const t = captureTimes(1000);
    expect(t[0]).toBe(0);
    expect(t.length).toBe(7);
    expect(Math.max(...t)).toBeLessThan(1000);
    const gaps = t.slice(1).map((x, i) => x - t[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  it('the keyframe count stays between the min and the max', () => {
    expect(captureTimes(150).length).toBe(MIN_KEYFRAMES);
    expect(captureTimes(3000).length).toBe(MAX_KEYFRAMES);
    for (let e = 120; e <= MAX_ENTRANCE_MS; e += 37) {
      const n = captureTimes(e).length;
      expect(n).toBeGreaterThanOrEqual(MIN_KEYFRAMES);
      expect(n).toBeLessThanOrEqual(MAX_KEYFRAMES);
    }
  });
});

describe('video schedule: the 30 fps frame plan', () => {
  const keys = [...captureTimes(1000), 1000]; // 7 entrance keyframes + the still
  const plan = framePlan(keys, 6000);

  it('one frame per 1/30 s', () => {
    expect(plan.length).toBe(180);
    expect(framePlan(keys, 8000).length).toBe(240);
    expect(plan[1].t).toBeCloseTo(1000 / VIDEO_FPS, 6);
  });

  it('frames between two keyframes crossfade them, linearly in time', () => {
    expect(plan[0]).toMatchObject({ a: 0, b: 1, mix: 0, scale: 1 });
    for (const f of plan.filter(f => f.t < 1000)) {
      expect(keys[f.a]).toBeLessThanOrEqual(f.t);
      expect(keys[f.b]).toBeGreaterThan(f.t);
      expect(f.b).toBe(f.a + 1);
      expect(f.mix).toBeCloseTo((f.t - keys[f.a]) / (keys[f.b] - keys[f.a]), 9);
    }
    // halfway between keyframe 2 and 3
    const mid = framePlan([0, 100, 200, 300, 400], 1000, 100);
    expect(mid[25]).toMatchObject({ a: 2, b: 3 });
    expect(mid[25].mix).toBeCloseTo(0.5, 9);
  });

  it('from the last keyframe on, the still is held and pushed in slowly, from zero speed', () => {
    const hold = plan.filter(f => f.t >= 1000);
    expect(hold.every(f => f.a === keys.length - 1 && f.b === f.a && f.mix === 0)).toBe(true);
    expect(plan.filter(f => f.t < 1000).every(f => f.scale === 1)).toBe(true);
    for (let i = 1; i < hold.length; i++) expect(hold[i].scale).toBeGreaterThanOrEqual(hold[i - 1].scale);
    expect(hold[1].scale - hold[0].scale).toBeLessThan(0.0002);
    expect(hold[hold.length - 1].scale).toBeGreaterThan(1 + PUSH_IN * 0.99);
    expect(hold[hold.length - 1].scale).toBeLessThanOrEqual(1 + PUSH_IN);
  });

  it('a slide without an entrance: every frame is the still', () => {
    const still = framePlan([0], 6000);
    expect(still.every(f => f.a === 0 && f.b === 0 && f.mix === 0)).toBe(true);
    expect(still[0].scale).toBe(1);
    expect(still[179].scale).toBeGreaterThan(1.05);
  });

  it('lastUse tells when a keyframe can be freed', () => {
    const uses0 = plan.flatMap((f, i) => (f.a === 0 || (f.b === 0 && f.mix > 0) ? [i] : []));
    expect(lastUse(plan, 0)).toBe(uses0[uses0.length - 1]);
    expect(lastUse(plan, keys.length - 1)).toBe(179);
    for (let k = 0; k < keys.length - 1; k++) expect(lastUse(plan, k)).toBeLessThan(lastUse(plan, k + 1));
    expect(() => framePlan([], 6000)).toThrow();
  });
});

// ---- audio --------------------------------------------------------------------------------------

describe('video audio: the slice of the music a slide plays over', () => {
  const song: Song = SONGS['solari']; // swung, so step times are uneven

  it('the render starts up to the preroll before the clip, never before the song', () => {
    const w0 = songWindow(song, 0, 6);
    expect(w0).toMatchObject({ renderStart: 0, clipAt: 0, length: 6 });
    const w1 = songWindow(song, 1, 6);
    expect(w1).toMatchObject({ renderStart: 0, clipAt: 1, length: 7 });
    const w2 = songWindow(song, 20, 6);
    expect(w2.renderStart).toBeCloseTo(20 - AUDIO_PREROLL, 9);
    expect(w2.clipAt).toBeCloseTo(AUDIO_PREROLL, 9);
    expect(w2.length).toBeCloseTo(AUDIO_PREROLL + 6, 9);
  });

  it('schedules exactly the steps of the window, at their swung song times', () => {
    const w = songWindow(song, 20, 6);
    const clock = new StepClock(song.bpm, song.swing ?? 0, 0);
    expect(w.steps.length).toBeGreaterThan(0);
    for (const s of w.steps) {
      expect(s.at).toBeGreaterThanOrEqual(0);
      expect(s.at).toBeLessThan(w.length);
      expect(s.at).toBeCloseTo(clock.timeOf(s.step) - w.renderStart, 9);
    }
    // no step of the window is missing: the one before the first starts before it, the one after the last after it
    const first = w.steps[0].step;
    const last = w.steps[w.steps.length - 1].step;
    expect(last - first + 1).toBe(w.steps.length);
    expect(clock.timeOf(first - 1)).toBeLessThan(w.renderStart);
    expect(clock.timeOf(last + 1)).toBeGreaterThanOrEqual(w.renderStart + w.length);
    // about one step per 16th
    expect(w.steps.length).toBeCloseTo(w.length / stepSeconds(song.bpm), -1);
  });

  it('an uploaded track loops: the clip wraps around its end', () => {
    expect(trackPieces(30, 5, 6)).toEqual([{ from: 5, length: 6 }]);
    const wrap = trackPieces(30, 27, 6);
    expect(wrap).toHaveLength(2);
    expect(wrap[0]).toEqual({ from: 27, length: 3 });
    expect(wrap[1].from).toBe(0);
    expect(wrap[1].length).toBeCloseTo(3, 9);
    expect(trackPieces(30, 65, 6)).toEqual([{ from: 5, length: 6 }]); // offset past two loops
    const short = trackPieces(2.5, 1, 6); // a track shorter than the clip
    expect(short.reduce((s, p) => s + p.length, 0)).toBeCloseTo(6, 9);
    expect(short[0]).toEqual({ from: 1, length: 1.5 });
    expect(trackPieces(0, 1, 6)).toEqual([]);
  });

  it('fades in and out, and keeps the peak under the encoder ceiling', () => {
    const rate = 1000;
    const ch = new Float32Array(2000).fill(1);
    applyFades([ch], rate, 0.25, 0.9);
    expect(ch[0]).toBe(0);
    expect(ch[125]).toBeCloseTo(0.5, 2);
    expect(ch[1000]).toBe(1);
    expect(ch[1999]).toBe(0);
    expect(ch[2000 - 450]).toBeCloseTo(0.5, 2);
    const loud = new Float32Array([0.2, -1.6, 0.8]);
    expect(limitPeak([loud], 0.95)).toBeCloseTo(0.95 / 1.6, 6);
    expect(Math.max(...loud.map(Math.abs))).toBeCloseTo(0.95, 6);
    const quiet = new Float32Array([0.1, -0.5]);
    expect(limitPeak([quiet])).toBe(1);
    expect(Array.from(quiet)).toEqual([new Float32Array([0.1])[0], -0.5]);
  });
});

// ---- MP4 ----------------------------------------------------------------------------------------

interface Box {
  type: string;
  start: number;
  size: number;
  body: Uint8Array;
}

/** Child boxes of `data` (from `at`). */
function boxes(data: Uint8Array, at = 0, end = data.length): Box[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: Box[] = [];
  while (at < end) {
    const size = dv.getUint32(at);
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    expect(size).toBeGreaterThanOrEqual(8);
    expect(at + size).toBeLessThanOrEqual(end);
    out.push({ type, start: at, size, body: data.subarray(at + 8, at + size) });
    at += size;
  }
  expect(at).toBe(end);
  return out;
}
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'edts']);
/** The box at a path like 'moov/trak[1]/mdia/mdhd'. */
function find(data: Uint8Array, path: string): Box {
  let list = boxes(data);
  let hit: Box | undefined;
  for (const part of path.split('/')) {
    const m = /^(.{4})(?:\[(\d+)\])?$/.exec(part)!;
    hit = list.filter(b => b.type === m[1])[Number(m[2] ?? 0)];
    if (!hit) throw new Error(`no ${path}`);
    if (CONTAINERS.has(hit.type)) list = boxes(hit.body);
  }
  return hit!;
}
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);
const u16 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint16(at);
/** Entries of a full box table (after version/flags and the count): `width` u32s per entry. */
function table(b: Box, width: number, skip = 0): number[][] {
  const n = u32(b.body, 4 + skip);
  return Array.from({ length: n }, (_, i) => Array.from({ length: width }, (_, j) => u32(b.body, 8 + skip + (i * width + j) * 4)));
}

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
const AVCC = Uint8Array.of(1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 2, 0x68, 0xee);

function videoTrack(frames = 90): Mp4VideoTrack {
  const samples: Mp4Sample[] = Array.from({ length: frames }, (_, i) => ({ data: bytes(100 + i, i & 0xff), duration: 1000, key: i % 60 === 0 }));
  return { type: 'video', width: 1080, height: 1920, timescale: 30000, avcC: AVCC, samples };
}
function aacTrack(seconds = 3): Mp4AudioTrack {
  const n = Math.ceil((seconds * 48000) / 1024);
  return { type: 'audio', codec: 'aac', sampleRate: 48000, channels: 2, config: aacConfig(48000, 2), bitrate: 128000, samples: Array.from({ length: n }, (_, i) => ({ data: bytes(20 + (i % 7), 0xa0 + (i % 16)), duration: 1024, key: true })) };
}

describe('MP4 muxer: the boxes read back', () => {
  const v = videoTrack();
  const a = aacTrack();
  const file = muxMp4([v, a]);
  const top = boxes(file);

  it('ftyp, moov, mdat in that order (moov first: plays while downloading)', () => {
    expect(top.map(b => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(String.fromCharCode(...top[0].body.subarray(0, 4))).toBe('isom');
    expect(top[2].size).toBe(8 + [...v.samples, ...a.samples].reduce((s, x) => s + x.data.length, 0));
  });

  it('movie and track headers: duration, ids, 1080x1920', () => {
    const mvhd = find(file, 'moov/mvhd');
    expect(u32(mvhd.body, 12)).toBe(1000); // timescale
    expect(u32(mvhd.body, 16)).toBe(3008); // the longest track: 141 AAC frames of 1024 at 48 kHz (video: 90 at 30 fps = 3000)
    expect(u32(find(file, 'moov/trak/tkhd').body, 20)).toBe(3000);
    expect(u32(mvhd.body, 96)).toBe(3); // next track id
    const tkhd = find(file, 'moov/trak/tkhd');
    expect(u32(tkhd.body, 12)).toBe(1);
    expect(u32(tkhd.body, 76) / 65536).toBe(1080);
    expect(u32(tkhd.body, 80) / 65536).toBe(1920);
    expect(u32(find(file, 'moov/trak[1]/tkhd').body, 12)).toBe(2);
    const mdhd = find(file, 'moov/trak/mdia/mdhd');
    expect(u32(mdhd.body, 12)).toBe(30000);
    expect(u32(mdhd.body, 16)).toBe(90000);
    expect(String.fromCharCode(...find(file, 'moov/trak/mdia/hdlr').body.subarray(8, 12))).toBe('vide');
    expect(String.fromCharCode(...find(file, 'moov/trak[1]/mdia/hdlr').body.subarray(8, 12))).toBe('soun');
    expect(u32(find(file, 'moov/trak[1]/mdia/mdhd').body, 12)).toBe(48000);
  });

  it('avc1 sample entry with the encoder avcC, and an mp4a with the AAC config in its esds', () => {
    const stsd = find(file, 'moov/trak/mdia/minf/stbl/stsd');
    const [avc1] = boxes(stsd.body, 8);
    expect(avc1.type).toBe('avc1');
    expect(u16(avc1.body, 24)).toBe(1080);
    expect(u16(avc1.body, 26)).toBe(1920);
    const [avcC] = boxes(avc1.body, 78);
    expect(avcC.type).toBe('avcC');
    expect(Array.from(avcC.body)).toEqual(Array.from(AVCC));

    const [mp4a] = boxes(find(file, 'moov/trak[1]/mdia/minf/stbl/stsd').body, 8);
    expect(mp4a.type).toBe('mp4a');
    expect(u16(mp4a.body, 16)).toBe(2); // channels
    expect(u32(mp4a.body, 24) / 65536).toBe(48000);
    const [esds] = boxes(mp4a.body, 28);
    expect(esds.type).toBe('esds');
    const hex = Buffer.from(esds.body).toString('hex');
    expect(hex).toContain('0580808002' + '1190'); // DecoderSpecificInfo: AAC-LC, 48 kHz, stereo
    expect(esds.body[4]).toBe(0x03); // ES_Descriptor
  });

  it('sample tables: durations, key frames, sizes', () => {
    expect(table(find(file, 'moov/trak/mdia/minf/stbl/stts'), 2)).toEqual([[90, 1000]]);
    expect(table(find(file, 'moov/trak/mdia/minf/stbl/stss'), 1)).toEqual([[1], [61]]);
    const stsz = find(file, 'moov/trak/mdia/minf/stbl/stsz');
    expect(u32(stsz.body, 8)).toBe(90);
    expect(u32(stsz.body, 12)).toBe(100);
    expect(u32(stsz.body, 12 + 89 * 4)).toBe(189);
    // every audio sample is a sync sample: no stss
    expect(() => find(file, 'moov/trak[1]/mdia/minf/stbl/stss')).toThrow();
    expect(() => find(file, 'moov/trak/mdia/minf/stbl/ctts')).toThrow();
  });

  it('chunk offsets point at each sample in mdat, chunks interleaved by time', () => {
    const check = (trak: number, track: Mp4VideoTrack | Mp4AudioTrack) => {
      const base = `moov/trak[${trak}]/mdia/minf/stbl/`;
      const stco = table(find(file, `${base}stco`), 1).map(r => r[0]);
      const stsc = table(find(file, `${base}stsc`), 3);
      const perChunk: number[] = [];
      stsc.forEach(([first, per], i) => {
        const nextFirst = stsc[i + 1]?.[0] ?? stco.length + 1;
        for (let c = first; c < nextFirst; c++) perChunk.push(per);
      });
      expect(perChunk.reduce((s, n) => s + n, 0)).toBe(track.samples.length);
      let sample = 0;
      stco.forEach((off, c) => {
        let at = off;
        for (let k = 0; k < perChunk[c]; k++, sample++) {
          const s = track.samples[sample].data;
          expect(Array.from(file.subarray(at, at + s.length))).toEqual(Array.from(s));
          at += s.length;
        }
      });
      return stco;
    };
    const vOff = check(0, v);
    const aOff = check(1, a);
    expect(vOff.length).toBe(3); // ~1 s chunks
    expect(aOff.length).toBeGreaterThanOrEqual(3);
    // interleaved: the second video chunk comes after the first audio chunk
    expect(aOff[0]).toBeLessThan(vOff[1]);
    expect(Math.min(...vOff, ...aOff)).toBe(top[2].start + 8);
  });

  it('Opus audio: an Opus sample entry with dOps', () => {
    const opus: Mp4AudioTrack = { ...aacTrack(1), codec: 'opus', config: opusConfig(48000, 2) };
    const f = muxMp4([videoTrack(30), opus]);
    const [entry] = boxes(find(f, 'moov/trak[1]/mdia/minf/stbl/stsd').body, 8);
    expect(entry.type).toBe('Opus');
    const [dops] = boxes(entry.body, 28);
    expect(dops.type).toBe('dOps');
    expect(Array.from(dops.body)).toEqual([0, 2, 0x01, 0x38, 0, 0, 0xbb, 0x80, 0, 0, 0]);
  });

  it('frame reordering: decode times from sorted presentation times, ctts and an edit list', () => {
    // I P B B order: presentation 0, 3, 1, 2 (in frame units of 33.333 ms)
    const us = (f: number) => Math.round((f * 1e6) / 30);
    const chunks = [0, 3, 1, 2, 6, 4, 5].map((f, i) => ({ data: bytes(10, i), timestamp: us(f), key: i === 0 }));
    const samples = videoSamples(chunks, 30000, 1e6 / 30);
    expect(samples.map(s => s.duration)).toEqual([1000, 1000, 1000, 1000, 1000, 1000, 1000]);
    // dts = sorted pts (0..6) delayed by 1 frame (the most a frame comes early); cto = pts - dts
    expect(samples.map(s => s.cto)).toEqual([1000, 3000, 0, 0, 3000, 0, 0]);
    let dts = -1000;
    for (const [i, s] of samples.entries()) {
      expect(s.cto).toBeGreaterThanOrEqual(0);
      expect(dts + s.cto!).toBe([0, 3, 1, 2, 6, 4, 5][i] * 1000); // presentation order restored
      dts += s.duration;
    }
    const f = muxMp4([{ ...videoTrack(), samples }]);
    expect(table(find(f, 'moov/trak/mdia/minf/stbl/ctts'), 2)).toEqual([[1, 1000], [1, 3000], [2, 0], [1, 3000], [2, 0]]);
    const elst = find(f, 'moov/trak/edts/elst');
    expect(u32(elst.body, 4)).toBe(1);
    expect(u32(elst.body, 12)).toBe(1000); // media time: the first presented frame
    // no reordering: no ctts offsets
    const plain = videoSamples([0, 1, 2].map(fr => ({ data: bytes(4, fr), timestamp: us(fr), key: fr === 0 })), 30000, 1e6 / 30);
    expect(plain.map(s => s.cto)).toEqual([0, 0, 0]);
  });

  it('refuses an empty track', () => {
    expect(() => muxMp4([])).toThrow();
    expect(() => muxMp4([{ ...videoTrack(), samples: [] }])).toThrow();
    expect(runs([1, 1, 2, 2, 2, 1])).toEqual([[2, 1], [3, 2], [1, 1]]);
  });
});

describe('H.264 / AAC / Opus helpers', () => {
  const sps = Uint8Array.of(0x67, 0x64, 0x00, 0x28, 0xac, 0xd9);
  const pps = Uint8Array.of(0x68, 0xeb, 0xe3);
  const idr = Uint8Array.of(0x65, 0x88, 0x84, 0x00, 0x00, 0x03, 0x01);
  const annexB = Uint8Array.from([0, 0, 0, 1, 9, 0xf0, 0, 0, 0, 1, ...sps, 0, 0, 1, ...pps, 0, 0, 0, 1, ...idr]);

  it('splits an Annex B access unit into NAL units', () => {
    const n = annexBNalus(annexB);
    expect(n.map(x => x[0] & 0x1f)).toEqual([9, 7, 8, 5]);
    expect(Array.from(n[3])).toEqual(Array.from(idr));
    expect(isAnnexB(annexB)).toBe(true);
    expect(isAnnexB(Uint8Array.of(0, 0, 0, 7, 0x65, 1, 2, 3, 4, 5, 6))).toBe(false);
  });

  it('Annex B -> AVCC: 4-byte lengths, parameter sets and delimiters dropped', () => {
    expect(Array.from(annexBToAvcc(annexB))).toEqual([0, 0, 0, idr.length, ...idr]);
  });

  it('builds the avcC from SPS and PPS', () => {
    const c = avcCFromAnnexB(annexB)!;
    expect(Array.from(c)).toEqual([1, 0x64, 0x00, 0x28, 0xff, 0xe1, 0, sps.length, ...sps, 1, 0, pps.length, ...pps]);
    expect(avcCFromAnnexB(Uint8Array.from([0, 0, 1, ...idr]))).toBeNull();
  });

  it('AAC-LC AudioSpecificConfig', () => {
    expect(Array.from(aacConfig(48000, 2))).toEqual([0x11, 0x90]);
    expect(Array.from(aacConfig(44100, 2))).toEqual([0x12, 0x10]);
    expect(() => aacConfig(12345, 2)).toThrow();
  });

  it('dOps from the encoder OpusHead (little-endian) or defaults', () => {
    const head = Uint8Array.from([...'OpusHead'].map(c => c.charCodeAt(0)).concat([1, 2, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]));
    expect(Array.from(opusConfig(48000, 2, head))).toEqual([0, 2, 0x01, 0x38, 0, 0, 0xbb, 0x80, 0, 0, 0]);
    expect(Array.from(opusConfig(48000, 1))).toEqual([0, 1, 0x01, 0x38, 0, 0, 0xbb, 0x80, 0, 0, 0]);
  });
});

// ---- the encoding path ----------------------------------------------------------------------------

describe('video encoding path', () => {
  const none: Caps = { h264: null, aac: false, opus: false, mrMp4Aac: null, mrMp4: null, mrWebm: null };
  const chrome: Caps = { h264: 'avc1.640028', aac: true, opus: true, mrMp4Aac: 'video/mp4;codecs=avc1,mp4a.40.2', mrMp4: 'video/mp4', mrWebm: 'video/webm' };

  it('WebCodecs H.264 + AAC MP4 whenever possible', () => {
    expect(pickPath(chrome, true)).toEqual({ path: 'webcodecs', codec: 'avc1.640028', audio: 'aac' });
    expect(pickPath(chrome, false)).toEqual({ path: 'webcodecs', codec: 'avc1.640028', audio: null });
  });

  it('no AAC encoder: a recorded MP4 with AAC beats Opus in MP4', () => {
    expect(pickPath({ ...chrome, aac: false }, true)).toEqual({ path: 'mediarecorder', mime: chrome.mrMp4Aac, container: 'mp4' });
    expect(pickPath({ ...chrome, aac: false, mrMp4Aac: null }, true)).toEqual({ path: 'webcodecs', codec: 'avc1.640028', audio: 'opus' });
  });

  it('Safari before AudioEncoder: VideoEncoder but no audio encoder -> MediaRecorder MP4', () => {
    const safari: Caps = { ...none, h264: 'avc1.640028', mrMp4Aac: 'video/mp4;codecs=avc1,mp4a.40.2', mrMp4: 'video/mp4' };
    expect(pickPath(safari, true)).toMatchObject({ path: 'mediarecorder', container: 'mp4' });
    expect(pickPath(safari, false)).toMatchObject({ path: 'webcodecs', audio: null });
  });

  it('no WebCodecs: MediaRecorder, MP4 before WebM; a silent MP4 beats WebM with sound', () => {
    expect(pickPath({ ...none, mrMp4: 'video/mp4', mrWebm: 'video/webm' }, true)).toEqual({ path: 'mediarecorder', mime: 'video/mp4', container: 'mp4' });
    expect(pickPath({ ...none, mrWebm: 'video/webm;codecs=vp9,opus' }, true)).toEqual({ path: 'mediarecorder', mime: 'video/webm;codecs=vp9,opus', container: 'webm' });
    expect(pickPath({ ...none, h264: 'avc1.42e028', mrWebm: 'video/webm' }, true)).toEqual({ path: 'webcodecs', codec: 'avc1.42e028', audio: null });
    expect(pickPath({ ...none, mrWebm: 'video/webm' }, false)).toMatchObject({ container: 'webm' });
  });

  it('nothing at all: null (the page hides the video options)', () => {
    expect(pickPath(none, true)).toBeNull();
    expect(pickPath(none, false)).toBeNull();
  });
});

// ---- names, styles, frame clock -------------------------------------------------------------------

describe('video file names and helpers', () => {
  const stats = { ...SAMPLE_WRAPPED, tournament: { ...SAMPLE_WRAPPED.tournament, slug: 'Spacebar Cup' } };

  it('names videos <slug>-wrapped-<nn>-<kebab kind>.<ext>', () => {
    expect(videoName(stats, 'topSigning', 2)).toBe('spacebar-cup-wrapped-03-top-signing.mp4');
    expect(videoName(stats, 'summary', 11, 'webm')).toBe('spacebar-cup-wrapped-12-summary.webm');
    expect(exportName(stats, 'topSigning', 2)).toBe('spacebar-cup-wrapped-03-topSigning.png'); // PNG names unchanged
  });

  it('maps keyframe property names to CSS properties', () => {
    expect(cssPropName('opacity')).toBe('opacity');
    expect(cssPropName('clipPath')).toBe('clip-path');
    expect(cssPropName('backgroundPositionX')).toBe('background-position-x');
    expect(cssPropName('cssFloat')).toBe('float');
    expect(cssPropName('webkitMaskImage')).toBe('-webkit-mask-image');
    expect(cssPropName('--wr-x')).toBe('--wr-x');
  });
});

describe('frame clock (JS-driven skins in the video export)', () => {
  const kind: WrappedSlideKind = 'topSigning';
  const index = slidesFor(SAMPLE_WRAPPED).indexOf(kind);
  const render = (clock: WrappedFrameClock | null, still = false) => {
    const slide = <solariWrapped.Slide kind={kind} stats={SAMPLE_WRAPPED} index={index} count={12} still={still} shareUrl="https://x.example/w" />;
    return renderToStaticMarkup(clock ? <WrappedFrameClockContext.Provider value={clock}>{slide}</WrappedFrameClockContext.Provider> : slide);
  };

  it('Solari reads the clock and says how long its board animates', () => {
    const clock: WrappedFrameClock = { t: 0, probe: { used: false, until: 0 } };
    render(clock);
    expect(clock.probe.used).toBe(true);
    expect(clock.probe.until).toBeGreaterThan(1000);
  });

  it('renders the board at the frame time: blank at 0, landed late in the clock, the still at the end', () => {
    const at0 = render({ t: 0, probe: { used: false, until: 0 } });
    const late = render({ t: 60_000, probe: { used: false, until: 0 } });
    const still = render(null, true);
    expect(at0).not.toEqual(late);
    // without a provider (the live viewer) the clock starts at 0 too
    expect(render(null)).toEqual(at0);
    // long after the board has landed, every tile shows its final character, as in the still
    const tiles = (html: string) => (html.match(/>[A-Z0-9]</g) ?? []).join('');
    expect(tiles(late)).toEqual(tiles(still));
  });
});
