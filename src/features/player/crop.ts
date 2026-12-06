/**
 * Square crop geometry for the player's "Change photo" dialog (pure, unit-tested).
 *
 * The image is drawn in a square viewport of `view` px, scaled to cover it at zoom 1 and moved by
 * `offset` (the image's top-left corner relative to the viewport's, so both values are <= 0). The
 * image always covers the viewport: offsets are clamped. cropRect() turns that into the square of
 * the source image to keep.
 */
export interface Size {
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

/** Scale at which the image's shorter side fills the viewport. */
export const coverScale = (img: Size, view: number) => view / Math.max(1, Math.min(img.w, img.h));

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : MIN_ZOOM));

/** Offset kept inside [view - drawn, 0] on both axes, so no empty edge shows. */
export function clampOffset(img: Size, view: number, zoom: number, offset: Point): Point {
  const s = coverScale(img, view) * clampZoom(zoom);
  const minX = Math.min(0, view - img.w * s);
  const minY = Math.min(0, view - img.h * s);
  return { x: Math.min(0, Math.max(minX, offset.x)), y: Math.min(0, Math.max(minY, offset.y)) };
}

/** The offset that centres the image (a portrait is nudged up a little: faces sit high). */
export function centredOffset(img: Size, view: number, zoom = 1): Point {
  const s = coverScale(img, view) * clampZoom(zoom);
  const x = (view - img.w * s) / 2;
  const portrait = img.h > img.w;
  const y = portrait ? (view - img.h * s) * 0.3 : (view - img.h * s) / 2;
  return clampOffset(img, view, zoom, { x, y });
}

/** New offset after a zoom change that keeps the viewport centre on the same image point. */
export function zoomAround(img: Size, view: number, from: number, to: number, offset: Point): Point {
  const a = coverScale(img, view) * clampZoom(from);
  const b = coverScale(img, view) * clampZoom(to);
  const c = view / 2;
  return clampOffset(img, view, to, { x: c - ((c - offset.x) * b) / a, y: c - ((c - offset.y) * b) / a });
}

/** The square of the source image (natural pixels) the viewport shows. */
export function cropRect(img: Size, view: number, zoom: number, offset: Point): { sx: number; sy: number; size: number } {
  const s = coverScale(img, view) * clampZoom(zoom);
  const o = clampOffset(img, view, zoom, offset);
  const size = Math.min(view / s, img.w, img.h);
  const sx = Math.min(Math.max(0, -o.x / s), img.w - size);
  const sy = Math.min(Math.max(0, -o.y / s), img.h - size);
  return { sx, sy, size };
}

/** Output edge in px: the crop's own size, at most `max` (no upscaling of small photos past it). */
export const outputEdge = (cropSize: number, max = 900) => Math.max(64, Math.min(max, Math.round(cropSize)));
