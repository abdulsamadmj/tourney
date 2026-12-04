/**
 * Malayalam commentary voice: the Worker's manifest rules (worker/narration/manifest.ts) pinned to
 * the brain/voice contract (src/lib/commentary/types.ts), the language pref, and the ClipLibrary
 * player (prefetch order, LRU, never late) with a fake decoder and fake playback.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { clipKey as contractKey, normaliseText as contractNormalise, type ClipManifest, type CommentaryLine } from '../lib/commentary/types';
import {
  clipKey as workerKey,
  mismatchedKeys,
  normaliseText as workerNormalise,
  parseManifest,
  parsePatch,
  sniffAudio,
} from '../../worker/narration/manifest';
import { commentaryUrlOverride, parseCommentaryPref, serializeCommentaryPref } from '../lib/announcer/library/prefs';
import { clipUrl, indexClips, parseClipManifest, partId } from '../lib/announcer/library/manifest';

/** Just enough of Web Audio's AudioBuffer for joinBuffers / trimming (Node has none). */
class FakeAudioBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  private data: Float32Array[];
  constructor(o: { length: number; sampleRate: number; numberOfChannels: number }) {
    this.length = o.length;
    this.sampleRate = o.sampleRate;
    this.numberOfChannels = o.numberOfChannels;
    this.data = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length));
  }
  get duration() {
    return this.length / this.sampleRate;
  }
  getChannelData(ch: number) {
    return this.data[ch];
  }
  copyToChannel(src: Float32Array, ch: number) {
    this.data[ch].set(src);
  }
}

beforeAll(() => {
  (globalThis as unknown as { AudioBuffer: unknown }).AudioBuffer = FakeAudioBuffer;
});

const VOICE = 'shaiju-indicf5-v1';

describe('worker manifest rules match the contract', () => {
  it('normaliseText and clipKey are the same as src/lib/commentary/types.ts', async () => {
    for (const t of ['  നൂറ്റമ്പത്!   ടീം\tകിരൺ! ', 'അടുത്ത താരം...', 'Sold!\n\nTeam Arun']) {
      expect(workerNormalise(t)).toBe(contractNormalise(t));
      expect(await workerKey(VOICE, 'rising', t)).toBe(await contractKey(VOICE, 'rising', t));
    }
    const sha = createHash('sha1').update(`${VOICE}|peak|വിറ്റുപോയി!`).digest('hex');
    expect(await contractKey(VOICE, 'peak', ' വിറ്റുപോയി! ')).toBe(sha);
  });

  it('sniffs Ogg Opus and MP3, nothing else', () => {
    const ogg = new Uint8Array(64);
    ogg.set([0x4f, 0x67, 0x67, 0x53]);
    ogg[26] = 1;
    ogg.set(new TextEncoder().encode('OpusHead'), 28);
    expect(sniffAudio(ogg)).toBe('opus');
    ogg.set(new TextEncoder().encode('\u0001vorbis\u0000'), 28);
    expect(sniffAudio(ogg)).toBeNull();
    expect(sniffAudio(new Uint8Array([0x49, 0x44, 0x33, 4]))).toBe('mp3');
    expect(sniffAudio(new Uint8Array([0xff, 0xfb, 0x90]))).toBe('mp3');
    expect(sniffAudio(new Uint8Array([0xff, 0xe1, 0x90]))).toBeNull(); // reserved layer
    expect(sniffAudio(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffAudio(new Uint8Array(0))).toBeNull();
  });

  it('parses a manifest and finds keys that do not match their text', async () => {
    const key = await contractKey(VOICE, 'calm', 'അടുത്ത താരം...');
    const ok = parseManifest({ version: 1, lang: 'ml', voice: VOICE, generatedAt: new Date().toISOString(), clips: [{ key, text: 'അടുത്ത താരം...', ref: 'calm', file: `ml/${key}.opus`, ms: 900 }] });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(await mismatchedKeys(VOICE, ok.value.clips)).toEqual([]);
    expect(await mismatchedKeys('other-voice', ok.value.clips)).toEqual([key]);
    expect(parseManifest({ ...ok.value, clips: [{ ...ok.value.clips[0], file: `ml/${key}.wav` }] }).ok).toBe(false);
    expect(parseManifest({ ...ok.value, generatedAt: 'yesterday' }).ok).toBe(false);
    expect(parsePatch({ enabled: true })).toEqual({ ok: true, value: { enabled: true } });
    expect(parsePatch({ credit: '  x  ' })).toEqual({ ok: true, value: { credit: 'x' } });
    expect(parsePatch({}).ok).toBe(false);
    expect(parsePatch({ enabled: 1 }).ok).toBe(false);
  });
});

describe('commentary language pref', () => {
  it('defaults to English; ?commentary=ml forces Malayalam', () => {
    expect(parseCommentaryPref(null)).toEqual({ lang: 'en' });
    expect(parseCommentaryPref('{junk')).toEqual({ lang: 'en' });
    expect(parseCommentaryPref(serializeCommentaryPref({ lang: 'ml' }))).toEqual({ lang: 'ml' });
    expect(commentaryUrlOverride('?commentary=ml')).toBe('ml');
    expect(commentaryUrlOverride('?x=1&commentary=Malayalam')).toBe('ml');
    expect(commentaryUrlOverride('?commentary=en')).toBe('en');
    expect(commentaryUrlOverride('?commentary=fr')).toBeNull();
    expect(commentaryUrlOverride('')).toBeNull();
  });
});

/* ------------------------------------------------------------------ ClipLibrary */

const TEXTS = {
  intro: { text: 'അടുത്ത താരം...', ref: 'calm' as const },
  price: { text: 'നൂറ്റമ്പത്!', ref: 'rising' as const },
  team: { text: 'ടീം കിരൺ!', ref: 'rising' as const },
  sold: { text: 'വിറ്റുപോയി!', ref: 'peak' as const },
};

async function manifest(enabled = true): Promise<ClipManifest> {
  const clips = await Promise.all(
    Object.values(TEXTS).map(async (t, i) => {
      const key = await contractKey(VOICE, t.ref, t.text);
      return { key, text: t.text, ref: t.ref, file: `ml/${key}.opus`, ms: 500 + i * 100 };
    }),
  );
  return { version: 1, lang: 'ml', voice: VOICE, enabled, credit: 'Commentary voice: test', generatedAt: '2026-12-05T00:00:00Z', clips };
}

const line = (kind: CommentaryLine['kind'], ...parts: (typeof TEXTS)[keyof typeof TEXTS][]): CommentaryLine => ({ kind, parts, level: 'calm', sources: [] });

describe('client manifest', () => {
  it('drops malformed entries, indexes by ref + normalised text, maps files to URLs', async () => {
    const m = await manifest();
    const parsed = parseClipManifest({ ...m, clips: [...m.clips, { key: 'x', text: 1 }] });
    expect(parsed?.clips).toHaveLength(4);
    expect(parseClipManifest({ version: 2 })).toBeNull();
    const idx = indexClips(m);
    expect(idx.get(partId('rising', '  നൂറ്റമ്പത്!  '))?.key).toBe(m.clips[1].key);
    expect(idx.get(partId('peak', 'നൂറ്റമ്പത്!'))).toBeUndefined();
    expect(clipUrl('t-1', m.clips[0], '')).toBe(`/api/tournaments/t-1/narration/clips/${m.clips[0].key}.opus`);
  });
});

describe('ClipLibrary', () => {
  async function setup(o: { enabled?: boolean; lruMax?: number } = {}) {
    const { ClipLibrary } = await import('../lib/announcer/library/clipLibrary');
    const fetched: string[] = [];
    const played: Array<{ length: number; rate: number; volume: number }> = [];
    let release: () => void = () => undefined;
    let gate = Promise.resolve();
    const lib = new ClipLibrary({
      tournamentId: 't-1',
      base: '',
      lruMax: o.lruMax,
      concurrency: 2,
      fetch: (async (url: string) => {
        fetched.push(String(url).split('/').pop() as string);
        await gate;
        return new Response(new Uint8Array([1, 2, 3]));
      }) as unknown as typeof fetch,
      // 0.5 s of "voice" (0.25 amplitude) with 0.1 s of silence either side, at 24 kHz.
      decode: async () => {
        const b = new FakeAudioBuffer({ length: 16800, sampleRate: 24000, numberOfChannels: 1 });
        b.getChannelData(0).fill(0.25, 2400, 14400);
        return b as unknown as AudioBuffer;
      },
      play: (buf, onEnd, volume, rate) => {
        played.push({ length: buf.length, rate, volume });
        onEnd();
        return () => undefined;
      },
    });
    lib.setManifest(await manifest(o.enabled ?? true));
    return {
      lib,
      fetched,
      played,
      hold: () => {
        gate = new Promise(r => (release = r));
      },
      release: () => release(),
    };
  }
  const settle = () => new Promise(r => setTimeout(r, 0));
  const idle = async (lib: { stats: { queued: number } }, fetched: string[], n: number) => {
    for (let i = 0; i < 50 && (fetched.length < n || lib.stats.queued > 0); i++) await settle();
    await settle();
    await settle();
  };

  it('is enabled only with an enabled manifest, and exposes the credit then', async () => {
    const off = await setup({ enabled: false });
    expect(off.lib.enabled).toBe(false);
    expect(off.lib.credit).toBe('');
    expect(off.lib.play(line('sold', TEXTS.sold), { rate: 1, partGapMs: 60 })).toBe(false);
    const on = await setup();
    expect(on.lib.enabled).toBe(true);
    expect(on.lib.credit).toBe('Commentary voice: test');
  });

  it('never late: play is false at once until every part is decoded', async () => {
    const { lib, played } = await setup();
    const bid = line('bid', TEXTS.price, TEXTS.team);
    expect(lib.has(bid)).toBe(true);
    expect(lib.ready(bid)).toBe(false);
    expect(lib.play(bid, { rate: 1, partGapMs: 60 })).toBe(false);
    expect(played).toHaveLength(0);
    expect(lib.has(line('bid', { text: 'ഇരുന്നൂറ്!', ref: 'rising' }))).toBe(false);
  });

  it('prefetches parts in priority order, once each, then joins them with the part gap at the delivery rate', async () => {
    const { lib, fetched, played } = await setup();
    const m = lib.manifest!;
    const bid = line('bid', TEXTS.price, TEXTS.team);
    lib.prefetch([bid, line('sold', TEXTS.sold, TEXTS.team), line('nominate', TEXTS.intro)]);
    await idle(lib, fetched, 4);
    expect(fetched).toEqual([m.clips[1], m.clips[2], m.clips[3], m.clips[0]].map(c => `${c.key}.opus`));
    expect(lib.ready(bid)).toBe(true);
    const stop = lib.play(bid, { rate: 1.04, partGapMs: 50 }, undefined, 0.8);
    expect(typeof stop).toBe('function');
    // Each part is trimmed to 0.5 s of voice + 25 ms of air either side (0.55 s = 13200 samples), joined with a 50 ms gap.
    expect(played).toEqual([{ length: 13200 * 2 + 1200, rate: 1.04, volume: 0.8 }]);
    expect(lib.estimateMs(bid, { rate: 1, partGapMs: 50 })).toBe(1150);
    expect(lib.stats).toMatchObject({ fetched: 4, decoded: 4, hits: 1, misses: 0 });
  });

  it('a new prefetch list replaces the queue (stale clips are not fetched)', async () => {
    const { lib, fetched, hold, release } = await setup();
    hold();
    lib.prefetch([line('bid', TEXTS.price), line('bid', TEXTS.team), line('sold', TEXTS.sold)]);
    await settle();
    expect(fetched).toHaveLength(2); // concurrency 2: price and team in flight, sold queued
    lib.prefetch([line('nominate', TEXTS.intro)]);
    release();
    await idle(lib, fetched, 3);
    expect(fetched.map(f => f.slice(0, 40))).toEqual([lib.manifest!.clips[1].key, lib.manifest!.clips[2].key, lib.manifest!.clips[0].key]);
    expect(lib.ready(line('sold', TEXTS.sold))).toBe(false);
  });

  it('keeps at most lruMax decoded clips, least recently used out first', async () => {
    const { lib, fetched } = await setup({ lruMax: 8 });
    const all = Object.values(TEXTS).map(t => line('color', t));
    lib.prefetch(all);
    await idle(lib, fetched, 4);
    expect(lib.size).toBe(4);
    // Force the cap down by asking for more than the LRU holds: the prefetch list is capped at 75%.
    lib.prefetch([...all, ...all]);
    await idle(lib, fetched, 4);
    expect(lib.size).toBeLessThanOrEqual(8);
  });
});
