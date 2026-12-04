import { describe, expect, it } from 'vitest';
import { splitDecks, stickerTilt } from '../clock';
import { STICKER_ASPECT, fitSheet } from '../layout';

describe('headline decks', () => {
  it('keeps short or single-word names on one deck', () => {
    expect(splitDecks('Red Titans')).toEqual(['Red Titans']);
    expect(splitDecks('Juventus')).toEqual(['Juventus']);
    expect(splitDecks('Supercalifragilistic')).toEqual(['Supercalifragilistic']);
  });
  it('splits long names at the most balanced word break', () => {
    expect(splitDecks('Neon Strikers FC')).toEqual(['Neon', 'Strikers FC']);
    expect(splitDecks('Apex Predators')).toEqual(['Apex', 'Predators']);
    expect(splitDecks('The Old Boys Athletic Club')).toEqual(['The Old Boys', 'Athletic Club']);
  });
});

describe('sticker tilt', () => {
  it('is small, stable and varies by slot', () => {
    const tilts = Array.from({ length: 12 }, (_, i) => stickerTilt(i));
    for (const t of tilts) expect(Math.abs(t)).toBeLessThanOrEqual(2.5);
    expect(stickerTilt(3)).toBe(stickerTilt(3));
    expect(new Set(tilts).size).toBeGreaterThan(4);
  });
});

describe('back page fit', () => {
  it('keeps stickers inside the stage and the bench no bigger than the starters', () => {
    for (const [vw, vh] of [
      [1920, 1080],
      [1280, 720],
    ]) {
      const f = fitSheet('stage', vw, vh, [1, 2, 3, 1], 3);
      expect(f.cardH).toBeLessThanOrEqual(vh * 0.28);
      expect(f.cardH * 3).toBeLessThan(vh * 0.7);
      expect(f.benchH).toBeLessThanOrEqual(f.cardH);
    }
  });
  it('fits a phone row of three', () => {
    const p = fitSheet('phone', 390, 844, [1, 2, 3, 1], 3);
    expect(p.cardH * STICKER_ASPECT * 3).toBeLessThanOrEqual(390 * 0.82);
    expect(p.benchCols).toBe(3);
  });
});
