import { describe, expect, it } from 'vitest';

/**
 * The static link-preview images and app icons (docs/design/LINK_PREVIEWS.md, WP3), made by
 * `node scripts/og/render.mjs`. Crawlers want 1200x630 PNGs; WhatsApp drops images over 300 KB.
 */
const SITE_PAGES = ['home', 'login', 'signup', 'dashboard', 'platform', 'legal', 'default'];
const ICONS: [string, number][] = [
  ['apple-touch-icon.png', 180],
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
  ['icons/icon-maskable-512.png', 512],
];

async function readPublic(file: string): Promise<Uint8Array> {
  const { readFileSync } = await import('node:fs');
  return new Uint8Array(readFileSync(new URL(`../../public/${file}`, import.meta.url)));
}

/** Width and height from the IHDR chunk, after checking the PNG signature. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  expect([...bytes.subarray(0, 8)]).toEqual(signature);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(String.fromCharCode(...bytes.subarray(12, 16))).toBe('IHDR');
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('site link-preview images', () => {
  it.each(SITE_PAGES)('og/site/%s.png is a 1200x630 PNG of at most 300 KB', async page => {
    const bytes = await readPublic(`og/site/${page}.png`);
    expect(pngSize(bytes)).toEqual({ width: 1200, height: 630 });
    expect(bytes.byteLength).toBeLessThanOrEqual(300 * 1024);
  });
});

describe('app icons and manifest', () => {
  it.each(ICONS)('%s is a %d px square PNG', async (file, size) => {
    expect(pngSize(await readPublic(file))).toEqual({ width: size, height: size });
  });

  it('the manifest names the app and lists icons that exist, including a maskable one', async () => {
    const manifest = JSON.parse(new TextDecoder().decode(await readPublic('manifest.webmanifest'))) as {
      name: string;
      start_url: string;
      display: string;
      icons: { src: string; purpose?: string }[];
    };
    expect(manifest).toMatchObject({ name: 'Tourney', start_url: '/', display: 'standalone' });
    expect(manifest.icons.some(i => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) await expect(readPublic(icon.src.replace(/^\//, ''))).resolves.toBeTruthy();
  });
});
