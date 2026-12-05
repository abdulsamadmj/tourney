import { describe, expect, it } from 'vitest';
import { roundsVariantOf, stageLayoutOf } from '../../live/useStageSize';
import { squadsGridOf } from '../shared';

const PHONES_UPRIGHT: [number, number][] = [
  [360, 800],
  [390, 844],
  [430, 932],
];
const LANDSCAPE_PHONE: [number, number] = [844, 390];
const DESK: [number, number][] = [
  [1920, 1080],
  [1280, 720],
  [1440, 900],
  [3840, 2160],
];

describe('stageLayoutOf', () => {
  it('keeps every landscape big screen on the desk layout', () => {
    for (const [w, h] of DESK) expect(stageLayoutOf(w, h)).toBe('desk');
  });
  it('stacks phones held upright', () => {
    for (const [w, h] of PHONES_UPRIGHT) expect(stageLayoutOf(w, h)).toBe('portrait');
  });
  it('gives landscape phones the short layout', () => {
    expect(stageLayoutOf(...LANDSCAPE_PHONE)).toBe('short');
    expect(stageLayoutOf(932, 430)).toBe('short');
  });
  it('treats portrait tablets and portrait TVs as portrait', () => {
    expect(stageLayoutOf(768, 1024)).toBe('portrait');
    expect(stageLayoutOf(1080, 1920)).toBe('portrait');
  });
  it('switches to portrait just under a 0.9 aspect', () => {
    expect(stageLayoutOf(900, 1000)).toBe('desk');
    expect(stageLayoutOf(899, 1000)).toBe('portrait');
  });
  it('short wins over portrait on tiny windows', () => {
    expect(stageLayoutOf(300, 480)).toBe('short');
  });
});

describe('roundsVariantOf', () => {
  it('phones upright play the phone shows', () => {
    for (const [w, h] of PHONES_UPRIGHT) expect(roundsVariantOf(w, h)).toBe('phone');
  });
  it('portrait tablets and TVs play the phone shows (the stage shows run out of width)', () => {
    expect(roundsVariantOf(768, 1024)).toBe('phone');
    expect(roundsVariantOf(1080, 1920)).toBe('phone');
  });
  it('desk screens and landscape phones keep the stage shows', () => {
    for (const [w, h] of [...DESK, LANDSCAPE_PHONE]) expect(roundsVariantOf(w, h)).toBe('stage');
  });
});

describe('squadsGridOf', () => {
  it('returns the theme columns untouched on desk screens', () => {
    for (const [w, h] of DESK) {
      expect(squadsGridOf(6, w, h, 6)).toEqual({ layout: 'desk', cols: 6, rows: 1, scroll: false });
      expect(squadsGridOf(6, w, h, 3)).toEqual({ layout: 'desk', cols: 3, rows: 2, scroll: false });
      expect(squadsGridOf(10, w, h, 5)).toEqual({ layout: 'desk', cols: 5, rows: 2, scroll: false });
    }
  });
  it('one scrolling column on a phone held upright', () => {
    for (const [w, h] of PHONES_UPRIGHT) expect(squadsGridOf(6, w, h, 6)).toEqual({ layout: 'portrait', cols: 1, rows: 6, scroll: true });
  });
  it('two scrolling columns on a wide phone / small tablet upright', () => {
    expect(squadsGridOf(6, 640, 900, 6)).toEqual({ layout: 'portrait', cols: 2, rows: 3, scroll: true });
  });
  it('two columns that fit on a portrait TV', () => {
    expect(squadsGridOf(6, 1080, 1920, 6)).toEqual({ layout: 'portrait', cols: 2, rows: 3, scroll: false });
  });
  it('three scrolling columns on a landscape phone', () => {
    expect(squadsGridOf(6, ...LANDSCAPE_PHONE, 6)).toEqual({ layout: 'short', cols: 3, rows: 2, scroll: true });
    expect(squadsGridOf(2, ...LANDSCAPE_PHONE, 2)).toEqual({ layout: 'short', cols: 2, rows: 1, scroll: true });
  });
  it('never more columns than teams, never zero rows', () => {
    expect(squadsGridOf(1, 1080, 1920, 1)).toMatchObject({ cols: 1, rows: 1 });
    expect(squadsGridOf(0, 390, 844, 1)).toMatchObject({ cols: 1, rows: 1 });
  });
});
