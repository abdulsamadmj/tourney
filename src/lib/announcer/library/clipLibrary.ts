/**
 * ClipLibrary: the Malayalam commentary voice (docs/design/MALAYALAM_COMMENTARY.md sections 4-5).
 * Every line is pre-rendered offline (scripts/narration/) and listed in the tournament's manifest;
 * this provider fetches clips by priority, decodes them into an AudioBuffer LRU (24 kHz mono, about
 * 100 KB a second of audio) and plays a line's parts joined, through the shared hall chain on the sfx
 * AudioContext (../hall.ts, the same chain and delivery as the Kokoro voice).
 *
 * Never late: `play` returns false at once when any part is not decoded (the caller skips the line);
 * nothing is fetched or decoded on the speaking path. `prefetch` replaces the queue, most likely first.
 *
 * Two tiers: the decoded LRU (320 clips) and, with `warmAll`, the compressed bytes of every clip in
 * the manifest (about 1000 small Opus files, ~10 MB), fetched in the background once commentary
 * starts. A prefetch then only decodes (milliseconds a clip, no network), and `prime` can decode a
 * line's parts the moment it is queued (a sold line waits ~450 ms, a colour line for quiet).
 */
import type { ClipEntry, ClipManifest, CommentaryLine } from '@/lib/commentary/types';
import { joinBuffers, playBuffer, setHall, trimSilence } from '../hall';
import { clipUrl, fetchClipManifest, fetchSourceManifest, indexClips, partId, type ManifestResult, type NarrationSource } from './manifest';

export type ClipLibraryState = 'loading' | 'ready' | 'missing' | 'error';

export interface ClipDelivery {
  /** Playback rate (intensity tempo; 1 = as rendered). */
  rate: number;
  /** Pause between joined parts (ms). */
  partGapMs: number;
}

export interface ClipLibraryStats {
  fetched: number;
  decoded: number;
  failed: number;
  /** Lines played / refused because a part was not decoded. */
  hits: number;
  misses: number;
  /** Encoded bytes fetched. */
  bytes: number;
  /** Total decode time (ms). */
  decodeMs: number;
  /** Clips waiting in the prefetch queue. */
  queued: number;
  /** Clips whose compressed bytes are held (warm-up and fetched clips). */
  stored: number;
}

export interface ClipLibraryOptions {
  tournamentId: string;
  fetch?: typeof fetch;
  /** API origin ('' = same origin). */
  base?: string;
  /** Read the manifest and clips from here instead of the tournament's narration API (the offline demo's static bundle). */
  source?: NarrationSource;
  /** Decode encoded bytes (default: an OfflineAudioContext at `sampleRate`). */
  decode?: (bytes: ArrayBuffer) => Promise<AudioBuffer>;
  /** Playback (default: the shared hall on the sfx AudioContext). Tests inject a fake. */
  play?: (buf: AudioBuffer, onEnd: () => void, volume: number, rate: number) => (() => void) | null;
  /** Decoded clips kept (default 320: about 60 MB at 24 kHz for 2 s clips). */
  lruMax?: number;
  /** Parallel fetch + decode jobs (default 3). */
  concurrency?: number;
  /** Decode sample rate (default 24000, what IndicF5 renders). */
  sampleRate?: number;
  /** Keep compressed bytes and fetch every manifest clip in the background on the first prefetch. */
  warmAll?: boolean;
  /** Cap on compressed bytes held (default 48 MB). */
  bytesMax?: number;
  onState?: (s: ClipLibraryState) => void;
}

const LRU_MAX = 320;

let offline: OfflineAudioContext | null = null;
function defaultDecode(sampleRate: number) {
  return (bytes: ArrayBuffer): Promise<AudioBuffer> => {
    if (!offline || offline.sampleRate !== sampleRate) {
      const Ctor =
        (globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext ??
        (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
      if (!Ctor) return Promise.reject(new Error('no OfflineAudioContext'));
      offline = new Ctor(1, 1, sampleRate);
    }
    return offline.decodeAudioData(bytes);
  };
}

/** Mono, trimmed copy (the renderer trims too; this keeps joins tight for any source). */
function monoTrimmed(buf: AudioBuffer): AudioBuffer {
  const pcm = trimSilence(buf.getChannelData(0), buf.sampleRate);
  if (buf.numberOfChannels === 1 && pcm.length === buf.length) return buf;
  const out = new AudioBuffer({ length: Math.max(1, pcm.length), sampleRate: buf.sampleRate, numberOfChannels: 1 });
  out.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
  return out;
}

export class ClipLibrary {
  readonly tournamentId: string;
  state: ClipLibraryState = 'loading';
  manifest: ClipManifest | null = null;
  error: string | null = null;
  readonly stats: ClipLibraryStats = { fetched: 0, decoded: 0, failed: 0, hits: 0, misses: 0, bytes: 0, decodeMs: 0, queued: 0, stored: 0 };

  private readonly opts: ClipLibraryOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly decode: (bytes: ArrayBuffer) => Promise<AudioBuffer>;
  private readonly playImpl: NonNullable<ClipLibraryOptions['play']>;
  private readonly lruMax: number;
  private readonly concurrency: number;
  private index = new Map<string, ClipEntry>();
  /** clip key -> decoded buffer (Map order = LRU order). */
  private cache = new Map<string, AudioBuffer>();
  private inflight = new Map<string, Promise<AudioBuffer>>();
  /** Clip keys still to prefetch, most likely first. */
  private queue: ClipEntry[] = [];
  private running = 0;
  private disposed = false;
  /** Compressed bytes by clip key (warm tier) and their total. */
  private raw = new Map<string, ArrayBuffer>();
  private rawTotal = 0;
  private rawInflight = new Map<string, Promise<ArrayBuffer>>();
  private warmQueue: ClipEntry[] = [];
  private warmStarted = false;
  private loading: Promise<ManifestResult> | null = null;

  constructor(opts: ClipLibraryOptions) {
    this.opts = opts;
    this.tournamentId = opts.tournamentId;
    this.fetchImpl = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.decode = opts.decode ?? defaultDecode(opts.sampleRate ?? 24000);
    this.playImpl = opts.play ?? playBuffer;
    this.lruMax = Math.max(8, opts.lruMax ?? LRU_MAX);
    this.concurrency = Math.max(1, opts.concurrency ?? 3);
  }

  /** Fetch the manifest (once; call again after `reload`). */
  load(): Promise<ManifestResult> {
    if (this.loading) return this.loading;
    const src = this.opts.source;
    const fetched = src ? fetchSourceManifest(src, this.fetchImpl) : fetchClipManifest(this.tournamentId, this.fetchImpl, this.opts.base);
    this.loading = fetched.then(r => {
      if (this.disposed) return r;
      if (r.state === 'ready') this.setManifest(r.manifest);
      else {
        this.error = r.state === 'error' ? r.error : null;
        this.setState(r.state);
      }
      return r;
    });
    return this.loading;
  }

  /** Re-read the manifest (e.g. the owner switched it on). Decoded clips are kept when the voice is the same. */
  reload(): Promise<ManifestResult> {
    this.loading = null;
    return this.load();
  }

  /** Use a manifest directly (tests, or one already fetched). */
  setManifest(m: ClipManifest) {
    if (this.manifest && this.manifest.voice !== m.voice) {
      this.cache.clear();
      this.queue = [];
      this.raw.clear();
      this.rawTotal = 0;
      this.warmQueue = [];
      this.warmStarted = false;
      this.stats.stored = 0;
    }
    this.manifest = m;
    this.index = indexClips(m);
    this.error = null;
    this.setState('ready');
  }

  private setState(s: ClipLibraryState) {
    this.state = s;
    this.opts.onState?.(s);
  }

  /** Malayalam commentary can play: a manifest is loaded and the owner switched it on. */
  get enabled(): boolean {
    return this.state === 'ready' && !!this.manifest?.enabled && this.manifest.clips.length > 0;
  }

  get credit(): string {
    return this.enabled ? this.manifest?.credit ?? '' : '';
  }

  /** Manifest entry of one part (null: not rendered). */
  entry(part: CommentaryLine['parts'][number]): ClipEntry | null {
    return this.index.get(partId(part.ref, part.text)) ?? null;
  }

  /** Every part of the line is in the manifest. */
  has(line: CommentaryLine): boolean {
    return line.parts.length > 0 && line.parts.every(p => this.index.has(partId(p.ref, p.text)));
  }

  /** Decoded buffer of one part (refreshes its LRU position), or null. */
  buffer(part: CommentaryLine['parts'][number]): AudioBuffer | null {
    const e = this.entry(part);
    if (!e) return null;
    const b = this.cache.get(e.key);
    if (!b) return null;
    this.cache.delete(e.key);
    this.cache.set(e.key, b);
    return b;
  }

  /** Every part decoded: `play` would start now. */
  ready(line: CommentaryLine): boolean {
    return line.parts.length > 0 && line.parts.every(p => this.buffer(p));
  }

  /** Expected duration (ms) at this delivery: from decoded buffers, else the manifest's ms; null when not rendered. */
  estimateMs(line: CommentaryLine, d: ClipDelivery = { rate: 1, partGapMs: 60 }): number | null {
    if (!this.has(line)) return null;
    let ms = 0;
    for (const p of line.parts) {
      const b = this.buffer(p);
      ms += b ? b.duration * 1000 : (this.entry(p) as ClipEntry).ms;
    }
    return Math.round(ms / (d.rate || 1) + d.partGapMs * (line.parts.length - 1));
  }

  /**
   * Play the line's parts joined with the delivery's part gap, through the hall. Returns the stop
   * function, or false at once when a part is not decoded (or audio is locked): skip, never late.
   */
  play(line: CommentaryLine, delivery: ClipDelivery, onEnd: () => void = () => undefined, volume = 1): (() => void) | false {
    if (!this.enabled || !line.parts.length) return false;
    const bufs: AudioBuffer[] = [];
    for (const p of line.parts) {
      const b = this.buffer(p);
      if (!b) {
        this.stats.misses++;
        return false;
      }
      bufs.push(b);
    }
    const stop = this.playImpl(joinBuffers(bufs, Math.max(0, delivery.partGapMs) / 1000), onEnd, volume, delivery.rate);
    if (!stop) return false;
    this.stats.hits++;
    return stop;
  }

  /** Hall "lean in" (shared with the Kokoro voice). */
  setHall(h: { presenceDb: number; wet: number }) {
    setHall(h);
  }

  /**
   * Replace the prefetch queue with these lines' parts, most likely first (shared parts once).
   * Parts not in the manifest are ignored. Bounded by the LRU so prefetching never evicts itself.
   */
  prefetch(lines: CommentaryLine[]) {
    if (this.disposed || !this.enabled) return;
    const seen = new Set<string>();
    const next: ClipEntry[] = [];
    const cap = Math.floor(this.lruMax * 0.75);
    for (const l of lines) {
      for (const p of l.parts) {
        const e = this.entry(p);
        if (!e || seen.has(e.key)) continue;
        seen.add(e.key);
        if (next.length >= cap) break;
        if (this.cache.has(e.key)) {
          // Keep wanted clips fresh in the LRU.
          const b = this.cache.get(e.key) as AudioBuffer;
          this.cache.delete(e.key);
          this.cache.set(e.key, b);
          continue;
        }
        if (!this.inflight.has(e.key)) next.push(e);
      }
    }
    this.queue = next;
    this.stats.queued = next.length;
    if (this.opts.warmAll && !this.warmStarted && this.manifest) {
      this.warmStarted = true;
      this.warmQueue = this.manifest.clips.filter(c => !this.raw.has(c.key));
    }
    this.pump();
  }

  /** Decode a line's parts now (bytes held: no network), ahead of its turn. */
  prime(line: CommentaryLine) {
    if (this.disposed) return;
    for (const p of line.parts) {
      const e = this.entry(p);
      if (e && !this.cache.has(e.key)) this.request(e).catch(() => undefined);
    }
  }

  /** Compressed bytes of a clip (held copy, or fetched and kept when `warmAll`). */
  private fetchRaw(e: ClipEntry): Promise<ArrayBuffer> {
    const have = this.raw.get(e.key);
    if (have) return Promise.resolve(have);
    const running = this.rawInflight.get(e.key);
    if (running) return running;
    const job = (async () => {
      const src = this.opts.source;
      const res = src
        ? await this.fetchImpl(src.clipUrl(e), { credentials: 'same-origin' })
        : await this.fetchImpl(clipUrl(this.tournamentId, e, this.opts.base), { credentials: 'include' });
      if (!res.ok) throw new Error(`clip ${e.key}: HTTP ${res.status}`);
      const bytes = await res.arrayBuffer();
      this.stats.fetched++;
      this.stats.bytes += bytes.byteLength;
      if (this.opts.warmAll && !this.disposed && this.rawTotal + bytes.byteLength <= (this.opts.bytesMax ?? 48 * 1024 * 1024)) {
        this.raw.set(e.key, bytes);
        this.rawTotal += bytes.byteLength;
        this.stats.stored = this.raw.size;
      }
      return bytes;
    })();
    this.rawInflight.set(e.key, job);
    job.then(
      () => this.rawInflight.delete(e.key),
      () => this.rawInflight.delete(e.key)
    );
    return job;
  }

  /** Fetch + decode one entry now (also used by prefetch). */
  request(e: ClipEntry): Promise<AudioBuffer> {
    const hit = this.cache.get(e.key);
    if (hit) return Promise.resolve(hit);
    const running = this.inflight.get(e.key);
    if (running) return running;
    const job = (async () => {
      // decodeAudioData detaches its buffer: decode a copy when the bytes are kept.
      const held = await this.fetchRaw(e);
      const bytes = this.raw.get(e.key) === held ? held.slice(0) : held;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const buf = monoTrimmed(await this.decode(bytes));
      this.stats.decodeMs += Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      this.stats.decoded++;
      if (!this.disposed) this.put(e.key, buf);
      return buf;
    })();
    this.inflight.set(e.key, job);
    job.then(
      () => this.inflight.delete(e.key),
      () => {
        this.inflight.delete(e.key);
        this.stats.failed++;
      },
    );
    return job;
  }

  private put(key: string, b: AudioBuffer) {
    this.cache.delete(key);
    this.cache.set(key, b);
    while (this.cache.size > this.lruMax) this.cache.delete(this.cache.keys().next().value as string);
  }

  private pump() {
    while (!this.disposed && this.running < this.concurrency && (this.queue.length || this.warmQueue.length)) {
      if (this.queue.length) {
        const e = this.queue.shift() as ClipEntry;
        this.stats.queued = this.queue.length;
        if (this.cache.has(e.key) || this.inflight.has(e.key)) continue;
        this.running++;
        this.request(e)
          .catch(() => undefined)
          .finally(() => {
            this.running--;
            this.pump();
          });
        continue;
      }
      // Idle: warm the compressed tier, one clip at a time (lowest priority).
      if (this.running > 0) break;
      const w = this.warmQueue.shift() as ClipEntry;
      if (this.raw.has(w.key) || this.rawInflight.has(w.key)) continue;
      this.running++;
      this.fetchRaw(w)
        .catch(() => undefined)
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  /** Decoded clips held (debug). */
  get size(): number {
    return this.cache.size;
  }

  dispose() {
    this.disposed = true;
    this.queue = [];
    this.warmQueue = [];
    this.cache.clear();
    this.raw.clear();
  }
}

/** For the engine, which loads this chunk lazily. */
export { staticNarrationSource } from './manifest';

export function createClipLibrary(opts: ClipLibraryOptions): ClipLibrary {
  return new ClipLibrary(opts);
}
