/**
 * Renders a link preview card (OgCard) to an image in the browser, with the Auction Wrapped export
 * pipeline (src/features/auction/wrapped/export.ts: DOM -> SVG foreignObject -> canvas, styles,
 * fonts and images inlined) at 1200x630. PNG, or JPEG at OG_JPEG_QUALITY when the PNG is over
 * OG_TARGET_BYTES (WhatsApp's limit); export.ts itself is not changed.
 *
 * The card mounts in an offscreen host with `data-theme` = the tournament's theme, so it renders in
 * that theme whatever the page shows; the theme's web fonts are added to the page first when the
 * page is in another theme (they must be @font-face rules of the document to be inlined).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { slideToPng } from '@/features/auction/wrapped/export';
import { waitForAssets } from '@/features/auction/wrapped/assets';
import { getExperience } from '@/features/auction/experiences/registry';
import { OG_H, OG_JPEG_QUALITY, OG_MAX_BYTES, OG_TARGET_BYTES, OG_W, type OgImageType, type OgKind } from '@/lib/og/contract';
import type { OgCardData } from '@/lib/og/inputs';
import { OgCard } from './OgCard';

export interface RenderedOg {
  blob: Blob;
  type: OgImageType;
}

const FONT_WAIT_MS = 4000;

/** Adds the theme's font stylesheets (meta.fonts) to the page if missing and waits for them. */
export async function ensureThemeFonts(theme: string): Promise<void> {
  const urls = getExperience(theme)?.meta.fonts ?? [];
  const waits: Promise<void>[] = [];
  for (const href of urls) {
    const existing = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).find(l => l.href === new URL(href, location.href).href);
    if (existing) {
      if (!existing.sheet) waits.push(linkLoaded(existing));
      continue;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.ogFont = theme;
    // No crossOrigin: export.ts then reads the sheet's own text (CORS fetch). A CORS-readable sheet
    // hands it Chrome's re-serialized rules instead, whose variable-font faces (font-stretch ranges)
    // did not apply inside the SVG image.
    waits.push(linkLoaded(link));
    document.head.appendChild(link);
  }
  await Promise.all(waits);
}

function linkLoaded(link: HTMLLinkElement): Promise<void> {
  return new Promise(resolve => {
    const done = () => resolve();
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    setTimeout(done, FONT_WAIT_MS);
  });
}

/** Re-encodes a PNG blob as JPEG (canvas). */
async function toJpeg(png: Blob, quality: number): Promise<Blob> {
  const url = URL.createObjectURL(png);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = OG_W;
    canvas.height = OG_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, OG_W, OG_H);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))), 'image/jpeg', quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** PNG if it fits OG_TARGET_BYTES, else JPEG (q 0.88, then lower until it fits OG_MAX_BYTES). */
export async function encodeOg(png: Blob): Promise<RenderedOg> {
  if (png.size <= OG_TARGET_BYTES) return { blob: png, type: 'png' };
  for (const q of [OG_JPEG_QUALITY, 0.8, 0.7]) {
    const jpeg = await toJpeg(png, q);
    if (jpeg.size <= OG_TARGET_BYTES || (q === 0.7 && jpeg.size <= OG_MAX_BYTES)) return { blob: jpeg, type: 'jpeg' };
  }
  throw new Error('The link preview image is too large.');
}

/** Renders one card offscreen and returns the encoded image. */
export async function renderOgImage(kind: OgKind, data: OgCardData, theme: string): Promise<RenderedOg> {
  await ensureThemeFonts(theme);
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-${OG_W * 3}px;top:0;width:${OG_W}px;height:${OG_H}px;overflow:hidden;pointer-events:none;z-index:-1`;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    const node = await new Promise<HTMLDivElement>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The card did not render.')), 5000);
      root.render(
        React.createElement(OgCard, {
          kind,
          data,
          theme,
          ref: (el: HTMLDivElement | null) => {
            if (el) {
              clearTimeout(timer);
              resolve(el);
            }
          },
        }),
      );
    });
    await waitForAssets(node);
    const png = await slideToPng(node, OG_W, OG_H);
    return await encodeOg(png);
  } finally {
    root.unmount();
    host.remove();
  }
}
