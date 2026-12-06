/** Square crop geometry of the player's "Change photo" dialog (src/features/player/crop.ts). */
import { describe, expect, it } from 'vitest';
import { centredOffset, clampOffset, coverScale, cropRect, outputEdge, zoomAround } from '@/features/player/crop';

const landscape = { w: 1200, h: 800 };
const portrait = { w: 600, h: 1000 };

describe('crop geometry', () => {
  it('covers the viewport with the short side at zoom 1', () => {
    expect(coverScale(landscape, 300)).toBeCloseTo(300 / 800);
    expect(coverScale(portrait, 300)).toBeCloseTo(0.5);
  });

  it('centres a landscape, keeps a portrait a little high', () => {
    const l = centredOffset(landscape, 300);
    expect(l.y).toBe(0);
    expect(l.x).toBeCloseTo((300 - 1200 * (300 / 800)) / 2);
    const p = centredOffset(portrait, 300);
    expect(p.x).toBe(0);
    expect(p.y).toBeCloseTo((300 - 500) * 0.3);
  });

  it('never shows an empty edge', () => {
    expect(clampOffset(landscape, 300, 1, { x: 50, y: 20 })).toEqual({ x: 0, y: 0 });
    expect(clampOffset(landscape, 300, 1, { x: -9999, y: -9999 })).toEqual({ x: 300 - 450, y: 0 });
  });

  it('crops the square the viewport shows, in source pixels', () => {
    // Zoom 1, centred landscape: the middle 800 x 800.
    expect(cropRect(landscape, 300, 1, centredOffset(landscape, 300))).toEqual({ sx: 200, sy: 0, size: 800 });
    // Zoom 2 at the top-left corner: a 400 px square there.
    const r = cropRect(landscape, 300, 2, { x: 0, y: 0 });
    expect(r).toEqual({ sx: 0, sy: 0, size: 400 });
    // Out-of-range offsets are clamped first.
    expect(cropRect(portrait, 300, 1, { x: 10, y: -99999 })).toEqual({ sx: 0, sy: 400, size: 600 });
  });

  it('zooming keeps the centre point', () => {
    const start = centredOffset(landscape, 300);
    const zoomed = zoomAround(landscape, 300, 1, 2, start);
    const before = cropRect(landscape, 300, 1, start);
    const after = cropRect(landscape, 300, 2, zoomed);
    expect(after.sx + after.size / 2).toBeCloseTo(before.sx + before.size / 2);
    expect(after.sy + after.size / 2).toBeCloseTo(before.sy + before.size / 2);
    expect(after.size).toBeCloseTo(before.size / 2);
  });

  it('output edge: the crop size, between 64 and 900', () => {
    expect(outputEdge(2000)).toBe(900);
    expect(outputEdge(512.4)).toBe(512);
    expect(outputEdge(10)).toBe(64);
  });
});
