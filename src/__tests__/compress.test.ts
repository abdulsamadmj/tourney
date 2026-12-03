import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES, PROFILES, fitWithin, formatBytes, searchEncoding, ImagePrepError, type Encoder } from '@/lib/media/compress';
import { describeProgress } from '@/lib/media/upload';
import { UPLOAD_MAX_BYTES } from '../../worker/storage/policy';

/** A fake encoder: bytes grow with quality and pixel count (`bpp` bytes per pixel at quality 1). */
function fakeEncoder(bpp: number, log: [number, number, number][] = []): Encoder {
  return async (q, w, h) => {
    log.push([q, w, h]);
    return new Blob([new Uint8Array(Math.round(w * h * bpp * q))]);
  };
}

describe('big-screen image profiles', () => {
  it('photos: 1600 px, 0.85 down to 0.72, 450 KB; logos: 1024 px with alpha, 300 KB', () => {
    expect(PROFILES.photo).toMatchObject({ maxEdge: 1600, targetBytes: 450 * 1024, alpha: false });
    expect(PROFILES.photo.qualities[0]).toBe(0.85);
    expect(PROFILES.photo.qualities.at(-1)).toBe(0.72);
    expect(PROFILES.logo).toMatchObject({ maxEdge: 1024, targetBytes: 300 * 1024, alpha: true });
    expect(PROFILES.logo.qualities[0]).toBe(1);
  });

  it('the browser and the Worker share the 1 MB upload limit', () => {
    expect(MAX_UPLOAD_BYTES).toBe(1024 * 1024);
    expect(UPLOAD_MAX_BYTES).toBe(MAX_UPLOAD_BYTES);
  });

  it('fits the long edge, keeps the aspect ratio and never upscales', () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(6000, 10, 1600)).toEqual({ width: 1600, height: 3 });
    expect(fitWithin(1, 1, 1024)).toEqual({ width: 1, height: 1 });
  });
});

describe('searchEncoding', () => {
  const size = { width: 1600, height: 1200 };

  it('takes the first quality that fits the target', async () => {
    const log: [number, number, number][] = [];
    // 0.3 bytes/px at q=1 (576,000 B): 0.85 -> 478 KB, 0.82 -> 461 KB (too big), 0.79 -> 444 KB (fits)
    const r = await searchEncoding(fakeEncoder(0.3, log), size, PROFILES.photo, MAX_UPLOAD_BYTES);
    expect(r).toMatchObject({ quality: 0.79, width: 1600, height: 1200 });
    expect(r.blob.size).toBeLessThanOrEqual(450 * 1024);
    expect(log.map(l => l[0])).toEqual([0.85, 0.82, 0.79]);
  });

  it('a simple image is kept at the best quality', async () => {
    const r = await searchEncoding(fakeEncoder(0.05), size, PROFILES.photo, MAX_UPLOAD_BYTES);
    expect(r.quality).toBe(0.85);
  });

  it('shrinks at the lowest quality when no quality fits, but not below 640 px', async () => {
    const log: [number, number, number][] = [];
    const r = await searchEncoding(fakeEncoder(0.6, log), size, PROFILES.photo, MAX_UPLOAD_BYTES);
    expect(r.quality).toBe(0.72);
    expect(r.width).toBeLessThan(1600);
    expect(r.width / r.height).toBeCloseTo(4 / 3, 1);
    expect(r.blob.size).toBeLessThanOrEqual(450 * 1024);
    expect(Math.min(...log.map(l => Math.max(l[1], l[2])))).toBeGreaterThanOrEqual(640);
  });

  it('accepts a file over the target but under the hard cap, and refuses one over it', async () => {
    const ok = await searchEncoding(fakeEncoder(2.2), size, PROFILES.photo, MAX_UPLOAD_BYTES);
    expect(ok.blob.size).toBeGreaterThan(450 * 1024);
    expect(ok.blob.size).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
    await expect(searchEncoding(fakeEncoder(10), size, PROFILES.photo, MAX_UPLOAD_BYTES)).rejects.toBeInstanceOf(ImagePrepError);
  });

  it('logos try lossless first', async () => {
    const log: [number, number, number][] = [];
    await searchEncoding(fakeEncoder(0.1, log), { width: 1024, height: 1024 }, PROFILES.logo, MAX_UPLOAD_BYTES);
    expect(log).toEqual([[1, 1024, 1024]]);
  });
});

describe('upload progress text', () => {
  const image = { blob: new Blob([new Uint8Array(389_120)]), width: 1600, height: 1067, type: 'image/webp', quality: 0.85, sourceBytes: 4e6, sourceWidth: 4032, sourceHeight: 2688 };
  it('describes each stage', () => {
    expect(describeProgress({ stage: 'preparing' })).toBe('Optimising…');
    expect(describeProgress({ stage: 'uploading', loaded: 194_560, total: 389_120, image })).toBe('Uploading 50% of 380 KB');
    expect(describeProgress({ stage: 'done', image })).toBe('1600×1067 · 380 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
  });
});
