/**
 * Soundboard pure helpers: the myinstants page parser (on a trimmed saved page,
 * fixtures/myinstants-search-meme.html), the import url check, the audio sniff, and the board
 * validation (src/lib/tournament/soundboard.ts). No network.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MYINSTANTS_PAGE_SIZE,
  importFileOf,
  normaliseQuery,
  parseResultsPage,
  searchPageUrl,
  sniffSound,
  unescapeHtml,
} from '../soundboard/myinstants';
import { padVolume, parseSoundboardConfig, soundboardOf, soundPath } from '../../src/lib/tournament/soundboard';
import { PAD_HOTKEYS, SOUNDBOARD_MAX_PADS } from '../../src/lib/soundboard/types';

const PAGE = readFileSync(resolve(import.meta.dirname, 'fixtures/myinstants-search-meme.html'), 'utf8');

describe('myinstants result page parser', () => {
  const hits = parseResultsPage(PAGE);
  it('finds every instant of a full page, with absolute urls on the real site', () => {
    expect(hits).toHaveLength(MYINSTANTS_PAGE_SIZE);
    expect(hits[0]).toEqual({ title: 'FAAAH', url: 'https://www.myinstants.com/media/sounds/faaah.mp3', slug: 'faaah-63455' });
    for (const h of hits) expect(h.url).toMatch(/^https:\/\/www\.myinstants\.com\/media\/sounds\/[^/]+\.mp3$/);
    expect(new Set(hits.map(h => h.url)).size).toBe(hits.length);
  });
  it('unescapes HTML entities in titles', () => {
    expect(hits.find(h => h.slug === 'bark-fart-38489')?.title).toBe('bark&fart');
    expect(unescapeHtml('Tom &#39;n&#x27; Jerry &lt;3 &quot;x&quot; &bogus;')).toBe(`Tom 'n' Jerry <3 "x" &bogus;`);
  });
  it('ignores anything outside the result list, and pages without one', () => {
    expect(parseResultsPage('<html><button onclick="play(\'/media/sounds/x.mp3\', \'loader-1\', \'x-1\')"></button></html>')).toEqual([]);
    expect(parseResultsPage('')).toEqual([]);
  });
  it('is quick on a full-size page (Workers Free CPU budget)', () => {
    const big = PAGE.replace('<div class="instants result-page">', `<div class="instants result-page">${'<p>filler</p>'.repeat(6000)}`);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) parseResultsPage(big);
    expect((performance.now() - t0) / 20).toBeLessThan(10);
  });
});

describe('myinstants urls', () => {
  it('search, trending and paging', () => {
    expect(searchPageUrl('https://www.myinstants.com', 'meme', 1)).toBe('https://www.myinstants.com/en/search/?name=meme');
    expect(searchPageUrl('https://www.myinstants.com', 'big boom', 3)).toBe('https://www.myinstants.com/en/search/?name=big+boom&page=3');
    expect(searchPageUrl('https://www.myinstants.com', '', 1)).toBe('https://www.myinstants.com/en/index/in/');
    expect(searchPageUrl('https://www.myinstants.com', '', 2)).toBe('https://www.myinstants.com/en/trending/in/?page=2');
    expect(normaliseQuery('  Big   BOOM ')).toBe('big boom');
    expect(normaliseQuery(null)).toBe('');
  });
  it('imports only https://www.myinstants.com/media/sounds/<file>', () => {
    expect(importFileOf('https://www.myinstants.com/media/sounds/faaah.mp3')).toBe('faaah.mp3');
    expect(importFileOf('https://www.myinstants.com/media/sounds/bark-fart_XRsy1HE.mp3')).toBe('bark-fart_XRsy1HE.mp3');
    for (const bad of [
      'http://www.myinstants.com/media/sounds/faaah.mp3',
      'https://myinstants.com/media/sounds/faaah.mp3',
      'https://www.myinstants.com.evil.example/media/sounds/faaah.mp3',
      'https://www.myinstants.com:8443/media/sounds/faaah.mp3',
      'https://user@www.myinstants.com/media/sounds/faaah.mp3',
      'https://www.myinstants.com/media/sounds/faaah.mp3?x=1',
      'https://www.myinstants.com/media/sounds/a/b.mp3',
      'https://www.myinstants.com/media/sounds/../../etc.mp3',
      'https://www.myinstants.com/media/sounds/faaah.exe',
      'https://www.myinstants.com/en/instant/faaah-63455/',
      '/media/sounds/faaah.mp3',
      42,
    ]) {
      expect(importFileOf(bad), String(bad)).toBeNull();
    }
  });
});

describe('sniffSound', () => {
  it('mp3, ogg, wav; nothing else', () => {
    expect(sniffSound(new Uint8Array([0x49, 0x44, 0x33, 4, 0]))).toBe('mp3');
    expect(sniffSound(new Uint8Array([0xff, 0xfb, 0x90, 0x64]))).toBe('mp3');
    expect(sniffSound(new TextEncoder().encode('OggS\u0000\u0002'))).toBe('ogg');
    expect(sniffSound(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBe('wav');
    expect(sniffSound(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000AVI '))).toBeNull();
    expect(sniffSound(new Uint8Array([0xff, 0xf1, 0x50, 0x80]))).toBeNull(); // AAC ADTS
    expect(sniffSound(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffSound(new TextEncoder().encode('<html>'))).toBeNull();
  });
});

describe('parseSoundboardConfig', () => {
  const T = 'tour-1';
  const url = (n: number) => soundPath(T, `${n.toString(16).padStart(40, '0')}.mp3`);
  const pad = (n: number, over: Record<string, unknown> = {}) => ({ id: `p${n}`, label: `Pad ${n}`, url: url(n), ...over });

  it('accepts a full board and normalises it', () => {
    const r = parseSoundboardConfig(
      { pads: [pad(1, { emoji: '📯', color: '#FFAA00', hotkey: 'q', gain: 0.5, source: 'myinstants: faaah', extra: 1 }), pad(2, { emoji: null, color: null })], volume: 0.6, target: 'both', junk: true },
      T,
    );
    expect(r).toEqual({
      ok: true,
      value: {
        pads: [{ id: 'p1', label: 'Pad 1', url: url(1), emoji: '📯', color: '#ffaa00', hotkey: 'q', gain: 0.5, source: 'myinstants: faaah' }, { id: 'p2', label: 'Pad 2', url: url(2) }],
        volume: 0.6,
        target: 'both',
      },
    });
    expect(parseSoundboardConfig({ pads: [] }, T)).toEqual({ ok: true, value: { pads: [], volume: 0.8, target: 'stage' } });
  });

  it('refuses what the contract does not allow', () => {
    const bad: [unknown, RegExp][] = [
      [null, /object/],
      [{ pads: 'x' }, /array/],
      [{ pads: Array.from({ length: SOUNDBOARD_MAX_PADS + 1 }, (_, i) => pad(i)) }, /at most 24/],
      [{ pads: [pad(1), pad(2, { id: 'p1' })] }, /used twice/],
      [{ pads: [pad(1, { hotkey: 'q' }), pad(2, { hotkey: 'q' })] }, /hotkey "q"/],
      [{ pads: [pad(1, { hotkey: 'z' })] }, /hotkey/],
      [{ pads: [pad(1, { id: 'Bad Id' })] }, /id/],
      [{ pads: [pad(1, { label: '' })] }, /label/],
      [{ pads: [pad(1, { label: 'x'.repeat(41) })] }, /label/],
      [{ pads: [pad(1, { url: 'https://www.myinstants.com/media/sounds/faaah.mp3' })] }, /url/],
      [{ pads: [pad(1, { url: soundPath('other-tour', `${'a'.repeat(40)}.mp3`) })] }, /url/],
      [{ pads: [pad(1, { url: `${url(1)}?x` })] }, /url/],
      [{ pads: [pad(1, { color: 'red' })] }, /color/],
      [{ pads: [pad(1, { gain: 1.5 })] }, /gain/],
      [{ pads: [pad(1, { gain: '1' })] }, /gain/],
      [{ pads: [], volume: -0.1 }, /volume/],
      [{ pads: [], target: 'everywhere' }, /target/],
    ];
    for (const [raw, msg] of bad) {
      const r = parseSoundboardConfig(raw, T);
      expect(r.ok, JSON.stringify(raw)?.slice(0, 120)).toBe(false);
      if (!r.ok) expect(r.error).toMatch(msg);
    }
  });

  it('24 pads with every hotkey fit; volume is board x gain', () => {
    const pads = PAD_HOTKEYS.map((k, i) => pad(i, { hotkey: k, label: 'L'.repeat(40), source: 's'.repeat(120), color: '#123456', emoji: '🔥', gain: 0.25 }));
    const r = parseSoundboardConfig({ pads, volume: 1, target: 'stage' }, T);
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.stringify({ soundboard: r.value }).length).toBeLessThan(16_000);
    expect(padVolume({ volume: 0.8 }, { gain: 0.5 })).toBe(0.4);
    expect(padVolume({ volume: 0.8 }, {})).toBe(0.8);
  });

  it('soundboardOf reads leniently', () => {
    expect(soundboardOf(null)).toEqual({ pads: [], volume: 0.8, target: 'stage' });
    expect(soundboardOf({ extra_settings: { soundboard: { pads: [pad(1), 'x'], volume: 7, target: 'console' } } })).toEqual({ pads: [pad(1)], volume: 0.8, target: 'console' });
  });
});
