import { describe, it, expect } from 'vitest';
import { parseSfxPref, serializeSfxPref, sfxUrlOverride, DEFAULT_SFX_PREF } from '../lib/sfx/prefs';
import { claimOnce } from '../lib/sfx/once';
import { detectHaptics, parseHapticsPref, HAPTIC_PATTERNS } from '../lib/haptics';
import { stageSizeOf } from '../features/auction/live/useStageSize';

describe('sfx preference parsing', () => {
  it('defaults to on when nothing is stored or the value is junk', () => {
    expect(parseSfxPref(null)).toEqual(DEFAULT_SFX_PREF);
    expect(parseSfxPref('')).toEqual(DEFAULT_SFX_PREF);
    expect(parseSfxPref('{not json')).toEqual(DEFAULT_SFX_PREF);
    expect(parseSfxPref('null')).toEqual(DEFAULT_SFX_PREF);
  });

  it('reads shorthands and JSON, clamping volume', () => {
    expect(parseSfxPref('0').on).toBe(false);
    expect(parseSfxPref('off').on).toBe(false);
    expect(parseSfxPref('1').on).toBe(true);
    expect(parseSfxPref('{"on":false,"volume":0.3}')).toEqual({ on: false, volume: 0.3 });
    expect(parseSfxPref('{"volume":7}')).toEqual({ on: true, volume: 1 });
    expect(parseSfxPref('{"on":"yes","volume":"loud"}')).toEqual(DEFAULT_SFX_PREF);
  });

  it('round-trips through serialize', () => {
    const p = { on: false, volume: 0.456 };
    expect(parseSfxPref(serializeSfxPref(p))).toEqual({ on: false, volume: 0.46 });
  });

  it('honours ?sfx=0 / ?sfx=1 and ignores other params', () => {
    expect(sfxUrlOverride('?sfx=0')).toBe(false);
    expect(sfxUrlOverride('?theme=solari&sfx=off')).toBe(false);
    expect(sfxUrlOverride('?sfx=1')).toBe(true);
    expect(sfxUrlOverride('?theme=solari')).toBeNull();
    expect(sfxUrlOverride('?sfx=maybe')).toBeNull();
    expect(sfxUrlOverride('')).toBeNull();
  });

  it('claimOnce fires a cue once per key until it expires', () => {
    expect(claimOnce('t:bid:1', 1000, 0)).toBe(true);
    expect(claimOnce('t:bid:1', 1000, 500)).toBe(false);
    expect(claimOnce('t:bid:1', 1000, 1001)).toBe(true);
  });
});

describe('haptics feature detection', () => {
  const coarse = (matches: boolean) => () => ({ matches });

  it('needs the Vibration API and a coarse pointer', () => {
    expect(detectHaptics({ navigator: { vibrate: () => true }, matchMedia: coarse(true) })).toBe(true);
    // desktop Chrome: API present, fine pointer
    expect(detectHaptics({ navigator: { vibrate: () => true }, matchMedia: coarse(false) })).toBe(false);
    // iOS Safari: no API
    expect(detectHaptics({ navigator: {}, matchMedia: coarse(true) })).toBe(false);
    expect(detectHaptics({ navigator: null, matchMedia: coarse(true) })).toBe(false);
    expect(detectHaptics({ navigator: { vibrate: () => true }, matchMedia: null })).toBe(false);
  });

  it('preference is on unless explicitly off', () => {
    expect(parseHapticsPref(null)).toBe(true);
    expect(parseHapticsPref('1')).toBe(true);
    expect(parseHapticsPref('0')).toBe(false);
    expect(parseHapticsPref('off')).toBe(false);
  });

  it('ships the named patterns', () => {
    expect(HAPTIC_PATTERNS.tap).toBe(10);
    expect(HAPTIC_PATTERNS.outbid).toEqual([40, 60, 40]);
    expect(HAPTIC_PATTERNS.warning).toBe(8);
  });
});

describe('stage size classes', () => {
  it.each([
    [360, 640, 'xs', false],
    [390, 844, 'xs', false],
    [430, 932, 'sm', false],
    [844, 390, 'xs', true],
    [768, 1024, 'md', false],
    [1024, 768, 'lg', false],
    [1280, 720, 'lg', false],
    [1440, 900, 'lg', false],
    [1920, 1080, 'xl', false],
    [2560, 1440, 'xl', false],
  ] as const)('%ix%i → %s', (w, h, size, short) => {
    const s = stageSizeOf(w, h);
    expect(s.size).toBe(size);
    expect(s.short).toBe(short);
    expect(s.orientation).toBe(w >= h ? 'landscape' : 'portrait');
  });
});
