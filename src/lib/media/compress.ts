/**
 * In-browser image preparation before upload, sized for the big screen: the live auction stage is
 * shown on projectors and TVs (1080p to 4K), where the player photo fills about half the width and
 * the full height, and team crests show large.
 *
 *   photo  long edge 1600 px (never upscaled), WebP; quality 0.85 stepping down to 0.72 until the
 *          file is at most 450 KB (then, rarely, a smaller size at 0.72). JPEG where the browser
 *          cannot encode WebP (old Safari), same rules.
 *   logo   long edge 1024 px, transparency kept, WebP at quality 1 (lossless in Chromium) when that
 *          is at most 300 KB, else 0.92 down to 0.80; PNG where WebP is unavailable. SVG crests are
 *          rasterised (the server stores only JPEG/PNG/WebP: an SVG can carry script).
 *
 * Always: EXIF orientation applied (createImageBitmap imageOrientation 'from-image'), metadata
 * stripped (a canvas re-encode keeps none: no GPS, no camera serial), aspect ratio kept. Every file
 * ends up at or below MAX_UPLOAD_BYTES (1 MB), the Worker's streamed-upload limit.
 */
import { DEFAULT_MAX_UPLOAD_BYTES } from '../../../packages/storage/src/upload';

export type ImageKind = 'photo' | 'logo';

/** The Worker's limit (shared constant, packages/storage DEFAULT_MAX_UPLOAD_BYTES). */
export const MAX_UPLOAD_BYTES = DEFAULT_MAX_UPLOAD_BYTES;

export interface ImageProfile {
  /** Long edge in px; smaller images keep their size. */
  maxEdge: number;
  /** Soft size target: the first quality step at or below it wins. */
  targetBytes: number;
  /** Quality ladder, best first. */
  qualities: readonly number[];
  /** Keep the alpha channel (logos). */
  alpha: boolean;
}

export const PROFILES: Record<ImageKind, ImageProfile> = {
  photo: { maxEdge: 1600, targetBytes: 450 * 1024, qualities: [0.85, 0.82, 0.79, 0.76, 0.72], alpha: false },
  logo: { maxEdge: 1024, targetBytes: 300 * 1024, qualities: [1, 0.92, 0.88, 0.84, 0.8], alpha: true },
};

/** Never below this long edge when shrinking further to meet the size target. */
const MIN_EDGE = 640;
/** Originals bigger than this are refused before decoding (a phone photo is 3 to 12 MB). */
export const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
export const ACCEPTED_TYPES: Record<ImageKind, readonly string[]> = {
  photo: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif'],
  logo: ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml', 'image/avif'],
};

export interface CompressResult {
  blob: Blob;
  width: number;
  height: number;
  /** image/webp, image/jpeg or image/png. */
  type: string;
  /** Encoder quality used (null for PNG). */
  quality: number | null;
  sourceBytes: number;
  sourceWidth: number;
  sourceHeight: number;
}

export type CompressStage = 'decoding' | 'resizing' | 'encoding';
export type ProgressFn = (stage: CompressStage, detail?: { quality?: number; width?: number; height?: number }) => void;

export class ImagePrepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImagePrepError';
  }
}

// --------------------------------------------------------------------------- pure helpers

/** Output size for a `w` x `h` image: long edge at most `maxEdge`, never upscaled, aspect kept. */
export function fitWithin(w: number, h: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export type Encoder = (quality: number, width: number, height: number) => Promise<Blob>;

/**
 * The size/quality search: each quality on the ladder at full size until one fits `targetBytes`;
 * if none does, shrink by 15 % steps at the lowest quality (not below MIN_EDGE); accept anything
 * at or below `hardCap` after that. Pure apart from `encode`, so it is unit-tested.
 */
export async function searchEncoding(
  encode: Encoder,
  size: { width: number; height: number },
  profile: Pick<ImageProfile, 'qualities' | 'targetBytes'>,
  hardCap: number,
  onTry?: (quality: number, width: number, height: number) => void,
): Promise<{ blob: Blob; quality: number; width: number; height: number }> {
  let best: { blob: Blob; quality: number; width: number; height: number } | null = null;
  const attempt = async (q: number, width: number, height: number) => {
    onTry?.(q, width, height);
    const blob = await encode(q, width, height);
    if (!best || blob.size < best.blob.size) best = { blob, quality: q, width, height };
    return blob;
  };
  for (const q of profile.qualities) {
    const blob = await attempt(q, size.width, size.height);
    if (blob.size <= profile.targetBytes) return { blob, quality: q, width: size.width, height: size.height };
  }
  const lowest = profile.qualities[profile.qualities.length - 1]!;
  let { width, height } = size;
  while (Math.max(width, height) > MIN_EDGE) {
    const next = fitWithin(width, height, Math.max(MIN_EDGE, Math.round(Math.max(width, height) * 0.85)));
    if (next.width === width && next.height === height) break;
    ({ width, height } = next);
    const blob = await attempt(lowest, width, height);
    if (blob.size <= profile.targetBytes) return { blob, quality: lowest, width, height };
  }
  const smallest = best as { blob: Blob; quality: number; width: number; height: number } | null;
  if (smallest && smallest.blob.size <= hardCap) return smallest;
  throw new ImagePrepError('This image cannot be made small enough to upload. Try a smaller or simpler picture.');
}

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

// --------------------------------------------------------------------------- browser parts

let webpSupport: Promise<boolean> | null = null;

/** Whether canvas.toBlob can encode WebP (old Safari silently returns PNG instead). */
export function canEncodeWebp(): Promise<boolean> {
  webpSupport ??= new Promise<boolean>(resolve => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 2;
      c.getContext('2d')?.fillRect(0, 0, 1, 1);
      c.toBlob(b => resolve(!!b && b.type === 'image/webp'), 'image/webp', 0.8);
    } catch {
      resolve(false);
    }
  });
  return webpSupport;
}

type Source = { image: CanvasImageSource; width: number; height: number; close(): void };

/**
 * Decodes with the EXIF orientation applied. createImageBitmap with options first, then without
 * (older Safari rejects the options bag; modern browsers default to 'from-image' anyway), then an
 * <img> (which also honours orientation in current browsers).
 */
async function decode(file: Blob): Promise<Source> {
  if (typeof createImageBitmap === 'function') {
    for (const opts of [{ imageOrientation: 'from-image' } as ImageBitmapOptions, undefined]) {
      try {
        const bmp = opts ? await createImageBitmap(file, opts) : await createImageBitmap(file);
        return { image: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
      } catch {
        // next way
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } catch {
    throw new ImagePrepError("This file could not be read as an image. Use a JPG, PNG or WebP.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Renders an SVG to a bitmap safely: parsed as XML (never run), scripts and external references
 * dropped, then drawn through an <img> (which never runs script or fetches anything), sized so the
 * long edge is `edge` px.
 */
async function decodeSvg(file: Blob, edge: number): Promise<Source> {
  const text = await file.text();
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    throw new ImagePrepError('This SVG could not be read. Export the logo as PNG instead.');
  }
  for (const el of [...doc.querySelectorAll('script, foreignObject')]) el.remove();
  for (const el of [...doc.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name)) el.removeAttribute(a.name);
      else if (/href$/i.test(a.name) && !a.value.startsWith('#') && !a.value.startsWith('data:')) el.removeAttribute(a.name);
    }
  }
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  let w = parseFloat(svg.getAttribute('width') ?? '');
  let h = parseFloat(svg.getAttribute('height') ?? '');
  if (!(w > 0 && h > 0)) {
    if (vb.length === 4 && vb[2]! > 0 && vb[3]! > 0) [w, h] = [vb[2]!, vb[3]!];
    else [w, h] = [edge, edge];
  }
  // Rasterise at the target size (vector art scales up crisply).
  const scale = edge / Math.max(w, h);
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  if (vb.length !== 4) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  const blob = new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
  const src = await decode(blob);
  return { ...src, width, height };
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function context(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new ImagePrepError('This browser could not prepare the image. Try another browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

/**
 * Draws `src` at `width` x `height`. Big reductions go in halving steps (a single bilinear pass
 * from 4000 to 1600 px aliases in browsers that ignore imageSmoothingQuality).
 */
function render(src: Source, width: number, height: number, background: string | null): HTMLCanvasElement {
  let image: CanvasImageSource = src.image;
  let w = src.width;
  let h = src.height;
  while (w / 2 >= width && h / 2 >= height) {
    const half = canvasOf(Math.round(w / 2), Math.round(h / 2));
    context(half).drawImage(image, 0, 0, half.width, half.height);
    image = half;
    w = half.width;
    h = half.height;
  }
  const out = canvasOf(width, height);
  const ctx = context(out);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(image, 0, 0, width, height);
  return out;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new ImagePrepError('The image could not be encoded. Try another picture.'))), type, quality),
  );
}

/**
 * Resizes and re-encodes `file` for upload as a `kind` image (see the module comment). Throws
 * ImagePrepError with a message fit for the user.
 */
export async function compressImage(file: Blob, kind: ImageKind, onProgress?: ProgressFn, overrides?: Partial<ImageProfile>): Promise<CompressResult> {
  const profile = { ...PROFILES[kind], ...overrides };
  const isSvg = file.type === 'image/svg+xml';
  if (isSvg && kind !== 'logo') throw new ImagePrepError('Use a JPG, PNG or WebP photo.');
  if (file.size > MAX_SOURCE_BYTES) throw new ImagePrepError(`The original is ${formatBytes(file.size)}; pick one under ${formatBytes(MAX_SOURCE_BYTES)}.`);
  if (file.size === 0) throw new ImagePrepError('The file is empty.');
  onProgress?.('decoding');
  const src = isSvg ? await decodeSvg(file, profile.maxEdge) : await decode(file);
  try {
    const webp = await canEncodeWebp();
    const type = webp ? 'image/webp' : profile.alpha ? 'image/png' : 'image/jpeg';
    // JPEG has no alpha: flatten transparent photos onto white rather than black.
    const background = type === 'image/jpeg' ? '#ffffff' : null;
    const size = fitWithin(src.width, src.height, profile.maxEdge);
    onProgress?.('resizing', size);
    let canvas = render(src, size.width, size.height, background);
    const encode: Encoder = async (q, width, height) => {
      if (width !== canvas.width || height !== canvas.height) canvas = render(src, width, height, background);
      return toBlob(canvas, type, type === 'image/png' ? undefined : q);
    };
    // PNG has no quality setting: one step, then only smaller sizes.
    const ladder = type === 'image/png' ? { ...profile, qualities: [1] } : profile;
    const r = await searchEncoding(encode, size, ladder, MAX_UPLOAD_BYTES, (quality, width, height) => onProgress?.('encoding', { quality, width, height }));
    return {
      blob: r.blob,
      width: r.width,
      height: r.height,
      type,
      quality: type === 'image/png' ? null : r.quality,
      sourceBytes: file.size,
      sourceWidth: src.width,
      sourceHeight: src.height,
    };
  } finally {
    src.close();
  }
}
