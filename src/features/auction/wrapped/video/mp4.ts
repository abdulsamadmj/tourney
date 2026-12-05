/**
 * A minimal MP4 (ISO BMFF) muxer for the Wrapped video export, no dependencies: one H.264 video
 * track and optionally one AAC or Opus audio track, all samples in memory, written as
 * ftyp + moov + mdat (moov first, so it plays while downloading), samples interleaved in about
 * one-second chunks. Pure (unit tested by parsing the boxes back, src/__tests__/wrappedVideo.test.ts).
 *
 * Also: Annex B -> AVCC conversion and an avcC built from SPS/PPS, for encoders that hand out
 * Annex B; the AAC AudioSpecificConfig and the Opus dOps payload when the encoder gives none.
 */

export interface Mp4Sample {
  data: Uint8Array;
  /** Decode duration, in the track's timescale. */
  duration: number;
  /** Sync sample (video key frame; every audio sample is one). */
  key: boolean;
  /** Composition offset (presentation - decode time), timescale units; 0 without B-frames. */
  cto?: number;
}

export interface Mp4VideoTrack {
  type: 'video';
  width: number;
  height: number;
  timescale: number;
  /** AVCDecoderConfigurationRecord (the avcC payload). */
  avcC: Uint8Array;
  samples: Mp4Sample[];
}

export interface Mp4AudioTrack {
  type: 'audio';
  codec: 'aac' | 'opus';
  sampleRate: number;
  channels: number;
  /** AAC: AudioSpecificConfig. Opus: the dOps payload. */
  config: Uint8Array;
  samples: Mp4Sample[];
  /** Average bitrate for the esds (AAC), bit/s. */
  bitrate?: number;
}

export type Mp4Track = Mp4VideoTrack | Mp4AudioTrack;

// ---- byte writer --------------------------------------------------------------------------------

class Bytes {
  private parts: Uint8Array[] = [];
  length = 0;
  u8(v: number) {
    return this.raw(Uint8Array.of(v & 0xff));
  }
  u16(v: number) {
    return this.raw(Uint8Array.of((v >>> 8) & 0xff, v & 0xff));
  }
  u24(v: number) {
    return this.raw(Uint8Array.of((v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff));
  }
  u32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0);
    return this.raw(b);
  }
  i32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0);
    return this.raw(b);
  }
  str(s: string) {
    return this.raw(Uint8Array.from(s, c => c.charCodeAt(0)));
  }
  zeros(n: number) {
    return this.raw(new Uint8Array(n));
  }
  raw(b: Uint8Array) {
    this.parts.push(b);
    this.length += b.length;
    return this;
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

function box(type: string, ...children: (Uint8Array | ((b: Bytes) => void))[]): Uint8Array {
  const body = new Bytes();
  for (const c of children) {
    if (c instanceof Uint8Array) body.raw(c);
    else c(body);
  }
  const inner = body.done();
  return new Bytes().u32(8 + inner.length).str(type).raw(inner).done();
}

function fullBox(type: string, version: number, flags: number, ...children: (Uint8Array | ((b: Bytes) => void))[]): Uint8Array {
  return box(type, b => b.u8(version).u24(flags), ...children);
}

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
const matrix = (b: Bytes) => MATRIX.forEach(v => b.u32(v));

// ---- tables -------------------------------------------------------------------------------------

/** Run-length (count, value) pairs. */
export function runs(values: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const v of values) {
    const last = out[out.length - 1];
    if (last && last[1] === v) last[0]++;
    else out.push([1, v]);
  }
  return out;
}

const trackDuration = (t: Mp4Track) => t.samples.reduce((s, x) => s + x.duration, 0);
const timescaleOf = (t: Mp4Track) => (t.type === 'video' ? t.timescale : t.sampleRate);

interface Chunk {
  track: number;
  first: number;
  count: number;
  start: number;
}

/** Splits each track into chunks of about `seconds` and orders them by start time (interleaving). */
function chunks(tracks: Mp4Track[], seconds = 1): Chunk[] {
  const out: Chunk[] = [];
  tracks.forEach((t, ti) => {
    const ts = timescaleOf(t);
    let time = 0;
    let cur: Chunk | null = null;
    t.samples.forEach((s, i) => {
      if (!cur || time - cur.start >= seconds * ts) {
        cur = { track: ti, first: i, count: 0, start: time };
        out.push(cur);
      }
      cur.count++;
      time += s.duration;
    });
  });
  return out.sort((a, b) => a.start / timescaleOf(tracks[a.track]) - b.start / timescaleOf(tracks[b.track]) || a.track - b.track);
}

function sampleEntry(t: Mp4Track): Uint8Array {
  if (t.type === 'video') {
    return box('avc1', b => {
      b.zeros(6).u16(1); // reserved, data_reference_index
      b.zeros(16); // pre_defined, reserved
      b.u16(t.width).u16(t.height);
      b.u32(0x00480000).u32(0x00480000); // 72 dpi
      b.u32(0).u16(1); // reserved, frame_count
      b.zeros(32); // compressorname
      b.u16(0x0018).u16(0xffff); // depth, pre_defined
      b.raw(box('avcC', t.avcC));
    });
  }
  const audioHead = (b: Bytes) => {
    b.zeros(6).u16(1);
    b.zeros(8);
    b.u16(t.channels).u16(16).u16(0).u16(0);
    b.u32((t.sampleRate & 0xffff) * 0x10000);
  };
  if (t.codec === 'opus') return box('Opus', audioHead, box('dOps', t.config));
  return box('mp4a', audioHead, esds(t));
}

/** MPEG-4 descriptor: tag, size (4-byte form), payload. */
function descriptor(tag: number, payload: Uint8Array): Uint8Array {
  const n = payload.length;
  return new Bytes()
    .u8(tag)
    .u8(0x80 | ((n >>> 21) & 0x7f))
    .u8(0x80 | ((n >>> 14) & 0x7f))
    .u8(0x80 | ((n >>> 7) & 0x7f))
    .u8(n & 0x7f)
    .raw(payload)
    .done();
}

function esds(t: Mp4AudioTrack): Uint8Array {
  const maxSample = t.samples.reduce((m, s) => Math.max(m, s.data.length), 0);
  const bitrate = t.bitrate ?? 128000;
  const dcd = descriptor(
    0x04,
    new Bytes()
      .u8(0x40) // Audio ISO/IEC 14496-3
      .u8(0x15) // streamType audio (5) << 2 | 1
      .u24(maxSample)
      .u32(bitrate)
      .u32(bitrate)
      .raw(descriptor(0x05, t.config))
      .done(),
  );
  const es = descriptor(0x03, new Bytes().u16(0).u8(0).raw(dcd).raw(descriptor(0x06, Uint8Array.of(0x02))).done());
  return fullBox('esds', 0, 0, es);
}

function stbl(t: Mp4Track, trackChunks: Chunk[], offsets: number[]): Uint8Array {
  const parts: Uint8Array[] = [];
  parts.push(fullBox('stsd', 0, 0, b => b.u32(1), sampleEntry(t)));
  const stts = runs(t.samples.map(s => s.duration));
  parts.push(fullBox('stts', 0, 0, b => {
    b.u32(stts.length);
    for (const [n, d] of stts) b.u32(n).u32(d);
  }));
  if (t.samples.some(s => !s.key)) {
    const keys = t.samples.flatMap((s, i) => (s.key ? [i + 1] : []));
    parts.push(fullBox('stss', 0, 0, b => {
      b.u32(keys.length);
      keys.forEach(k => b.u32(k));
    }));
  }
  if (t.samples.some(s => (s.cto ?? 0) !== 0)) {
    const ctts = runs(t.samples.map(s => s.cto ?? 0));
    parts.push(fullBox('ctts', 0, 0, b => {
      b.u32(ctts.length);
      for (const [n, o] of ctts) b.u32(n).u32(o);
    }));
  }
  const stsc = runs(trackChunks.map(c => c.count));
  let chunkNo = 1;
  parts.push(fullBox('stsc', 0, 0, b => {
    b.u32(stsc.length);
    for (const [n, per] of stsc) {
      b.u32(chunkNo).u32(per).u32(1);
      chunkNo += n;
    }
  }));
  parts.push(fullBox('stsz', 0, 0, b => {
    b.u32(0).u32(t.samples.length);
    t.samples.forEach(s => b.u32(s.data.length));
  }));
  parts.push(fullBox('stco', 0, 0, b => {
    b.u32(offsets.length);
    offsets.forEach(o => b.u32(o));
  }));
  return box('stbl', ...parts);
}

function trak(t: Mp4Track, id: number, movieTimescale: number, trackChunks: Chunk[], offsets: number[]): Uint8Array {
  const ts = timescaleOf(t);
  const dur = trackDuration(t);
  const movieDur = Math.round((dur * movieTimescale) / ts);
  const video = t.type === 'video';
  const tkhd = fullBox('tkhd', 0, 3, b => {
    b.u32(0).u32(0).u32(id).u32(0).u32(movieDur);
    b.zeros(8);
    b.u16(0).u16(0).u16(video ? 0 : 0x0100).u16(0);
    matrix(b);
    b.u32(video ? t.width * 0x10000 : 0).u32(video ? t.height * 0x10000 : 0);
  });
  // B-frames: an edit list starts the presentation at the earliest composition time
  let shift = 0;
  if (video && t.samples.some(s => (s.cto ?? 0) !== 0)) {
    let dts = 0;
    shift = Infinity;
    for (const s of t.samples) {
      shift = Math.min(shift, dts + (s.cto ?? 0));
      dts += s.duration;
    }
  }
  const edts =
    shift > 0
      ? box('edts', fullBox('elst', 0, 0, b => b.u32(1).u32(movieDur).u32(shift).u16(1).u16(0)))
      : null;
  const mdhd = fullBox('mdhd', 0, 0, b => b.u32(0).u32(0).u32(ts).u32(dur).u16(0x55c4).u16(0));
  const hdlr = fullBox('hdlr', 0, 0, b => b.u32(0).str(video ? 'vide' : 'soun').zeros(12).str(video ? 'VideoHandler' : 'SoundHandler').u8(0));
  const mhd = video ? fullBox('vmhd', 0, 1, b => b.zeros(8)) : fullBox('smhd', 0, 0, b => b.u32(0));
  const dinf = box('dinf', fullBox('dref', 0, 0, b => b.u32(1), fullBox('url ', 0, 1)));
  const minf = box('minf', mhd, dinf, stbl(t, trackChunks, offsets));
  return box('trak', tkhd, ...(edts ? [edts] : []), box('mdia', mdhd, hdlr, minf));
}

/** The MP4 file of `tracks` (track ids 1..n in order). */
export function muxMp4(tracks: Mp4Track[]): Uint8Array {
  if (!tracks.length || tracks.some(t => !t.samples.length)) throw new Error('muxMp4: every track needs samples');
  const movieTimescale = 1000;
  const ftyp = box('ftyp', b => b.str('isom').u32(0x200).str('isom').str('iso2').str('avc1').str('mp41'));
  const order = chunks(tracks);
  const sizes = order.map(c => tracks[c.track].samples.slice(c.first, c.first + c.count).reduce((s, x) => s + x.data.length, 0));
  const mdatSize = 8 + sizes.reduce((a, b) => a + b, 0);

  const build = (mdatStart: number) => {
    const offsets: number[][] = tracks.map(() => []);
    let at = mdatStart + 8;
    order.forEach((c, i) => {
      offsets[c.track].push(at);
      at += sizes[i];
    });
    const movieDur = Math.max(...tracks.map(t => Math.round((trackDuration(t) * movieTimescale) / timescaleOf(t))));
    const mvhd = fullBox('mvhd', 0, 0, b => {
      b.u32(0).u32(0).u32(movieTimescale).u32(movieDur);
      b.u32(0x00010000).u16(0x0100).zeros(10);
      matrix(b);
      b.zeros(24).u32(tracks.length + 1);
    });
    return box('moov', mvhd, ...tracks.map((t, i) => trak(t, i + 1, movieTimescale, order.filter(c => c.track === i), offsets[i])));
  };
  // stco offsets depend on the moov size, which does not depend on the offsets' values
  const moovSize = build(0).length;
  const moov = build(ftyp.length + moovSize);
  if (mdatSize > 0xffffffff) throw new Error('muxMp4: file too large');

  const out = new Uint8Array(ftyp.length + moov.length + mdatSize);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  let at = ftyp.length + moov.length;
  new DataView(out.buffer).setUint32(at, mdatSize);
  out.set(Uint8Array.from('mdat', c => c.charCodeAt(0)), at + 4);
  at += 8;
  for (const c of order) {
    for (const s of tracks[c.track].samples.slice(c.first, c.first + c.count)) {
      out.set(s.data, at);
      at += s.data.length;
    }
  }
  return out;
}

// ---- codec helpers ------------------------------------------------------------------------------

/**
 * Video samples from encoder output, in decode order (`timestamp`: presentation time, µs). With
 * frame reordering (B-frames) decode times are the sorted presentation times, delayed so every
 * composition offset is >= 0 (the edit list in trak() takes the delay back out).
 */
export function videoSamples(chunks: readonly { data: Uint8Array; timestamp: number; key: boolean }[], timescale: number, frameUs: number): Mp4Sample[] {
  const toTs = (us: number) => Math.round((us * timescale) / 1e6);
  const pts = chunks.map(c => toTs(c.timestamp));
  const sorted = [...pts].sort((a, b) => a - b);
  let delay = 0;
  pts.forEach((p, i) => (delay = Math.max(delay, sorted[i] - p)));
  return chunks.map((c, i) => ({
    data: c.data,
    key: c.key,
    duration: i < chunks.length - 1 ? sorted[i + 1] - sorted[i] : toTs(frameUs),
    cto: pts[i] - sorted[i] + delay,
  }));
}

/** NAL units of an Annex B stream (start codes 00 00 01 / 00 00 00 01). */
export function annexBNalus(data: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let i = 0;
  let start = -1;
  while (i + 2 < data.length) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
      if (start >= 0) {
        let end = i;
        while (end > start && data[end - 1] === 0) end--; // trailing zero of a 4-byte start code
        out.push(data.subarray(start, end));
      }
      i += 3;
      start = i;
    } else i++;
  }
  if (start >= 0 && start < data.length) out.push(data.subarray(start));
  return out;
}

/** True when `data` starts with an Annex B start code (else it is length-prefixed AVCC). */
export const isAnnexB = (d: Uint8Array) => d.length > 4 && d[0] === 0 && d[1] === 0 && (d[2] === 1 || (d[2] === 0 && d[3] === 1));

/** Annex B access unit -> AVCC sample (4-byte lengths); parameter sets and delimiters dropped. */
export function annexBToAvcc(data: Uint8Array): Uint8Array {
  const nalus = annexBNalus(data).filter(n => n.length && ![7, 8, 9].includes(n[0] & 0x1f));
  const b = new Bytes();
  for (const n of nalus) b.u32(n.length).raw(n);
  return b.done();
}

/** AVCDecoderConfigurationRecord from the SPS and PPS of an Annex B key frame; null without them. */
export function avcCFromAnnexB(data: Uint8Array): Uint8Array | null {
  const nalus = annexBNalus(data);
  const sps = nalus.filter(n => (n[0] & 0x1f) === 7);
  const pps = nalus.filter(n => (n[0] & 0x1f) === 8);
  if (!sps.length || !pps.length || sps[0].length < 4) return null;
  const b = new Bytes().u8(1).u8(sps[0][1]).u8(sps[0][2]).u8(sps[0][3]).u8(0xff).u8(0xe0 | sps.length);
  for (const s of sps) b.u16(s.length).raw(s);
  b.u8(pps.length);
  for (const p of pps) b.u16(p.length).raw(p);
  return b.done();
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** AAC-LC AudioSpecificConfig (2 bytes). */
export function aacConfig(sampleRate: number, channels: number): Uint8Array {
  const fi = AAC_RATES.indexOf(sampleRate);
  if (fi < 0) throw new Error(`AAC: unsupported sample rate ${sampleRate}`);
  const v = (2 << 11) | (fi << 7) | (channels << 3);
  return Uint8Array.of(v >> 8, v & 0xff);
}

/**
 * dOps payload (Opus in ISO BMFF). From the encoder's OpusHead when given (little-endian, magic
 * "OpusHead"), else the defaults (pre-skip 312, mapping family 0).
 */
export function opusConfig(sampleRate: number, channels: number, opusHead?: Uint8Array | null): Uint8Array {
  let preSkip = 312;
  let rate = sampleRate;
  let gain = 0;
  if (opusHead && opusHead.length >= 19 && String.fromCharCode(...opusHead.subarray(0, 8)) === 'OpusHead') {
    const dv = new DataView(opusHead.buffer, opusHead.byteOffset, opusHead.byteLength);
    channels = opusHead[9];
    preSkip = dv.getUint16(10, true);
    rate = dv.getUint32(12, true);
    gain = dv.getInt16(16, true);
  }
  const b = new Bytes().u8(0).u8(channels).u16(preSkip).u32(rate);
  b.raw(Uint8Array.of((gain >> 8) & 0xff, gain & 0xff)).u8(0);
  return b.done();
}
