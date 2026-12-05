#!/usr/bin/env node
/**
 * Renders the static link-preview images and app icons (docs/design/LINK_PREVIEWS.md, WP3).
 *
 *   node scripts/og/render.mjs            # everything
 *   node scripts/og/render.mjs og         # only public/og/site/*.png
 *   node scripts/og/render.mjs icons      # only the PNG app icons
 *
 * Uses headless Chrome through playwright-core (never a visible window). The cards load their
 * fonts from Google Fonts, so this needs network. Each card must come out <= 300 KB (WhatsApp);
 * a card over budget is re-encoded as a 256-colour PNG with ffmpeg if it is installed.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const OG_DIR = path.join(root, 'public/og/site');
const PAGES = ['home', 'login', 'signup', 'dashboard', 'platform', 'legal', 'default'];
const MAX_BYTES = 300 * 1024;
const BUDGET = 280 * 1024; // leave headroom under the hard limit

/** playwright-core from the project, else from PLAYWRIGHT_CORE_DIR (a node_modules folder holding it). */
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright-core');
  } catch {
    const dir = process.env.PLAYWRIGHT_CORE_DIR;
    if (!dir) throw new Error('playwright-core not found: install it or set PLAYWRIGHT_CORE_DIR to a node_modules folder that has it');
    return createRequire(path.join(dir, 'noop.js'))('playwright-core');
  }
}

function hasTool(name) {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Re-encode as an 8-bit palette PNG (ffmpeg). Keeps the smaller of the two files. */
function quantize(file) {
  if (!hasTool('ffmpeg')) return false;
  const tmp = file.replace(/\.png$/, '.q.png');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a', tmp]);
  if (statSync(tmp).size < statSync(file).size) {
    renameSync(tmp, file);
    return true;
  }
  rmSync(tmp);
  return false;
}

const T_MONOGRAM = 'M14 15h36v10H37v26H27V25H14z'; // public/favicon.svg, 64x64 grid

/**
 * The favicon's T monogram as a square icon.
 * - rounded: transparent corners (the "any" PWA icons), like favicon.svg;
 * - full: full-bleed square (apple-touch-icon, iOS rounds it itself);
 * - maskable: full-bleed with the T inside the central 80% safe circle.
 */
function iconSvg(size, variant) {
  const bg = '#0e1a14';
  const fg = '#c8f23a';
  const rect = variant === 'rounded' ? `<rect width="64" height="64" rx="14" fill="${bg}"/>` : `<rect width="64" height="64" fill="${bg}"/>`;
  // The monogram spans 36x36 of 64. Maskable: shrink to ~60% of the safe area around the centre.
  const t = variant === 'maskable' ? 'translate(32 33) scale(0.72) translate(-32 -33)' : variant === 'full' ? 'translate(32 33) scale(0.9) translate(-32 -33)' : '';
  return `<!doctype html><html><body style="margin:0;background:transparent">
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" style="display:block">
      ${rect}<path fill="${fg}" d="${T_MONOGRAM}" transform="${t}"/>
    </svg></body></html>`;
}

const ICONS = [
  { file: 'public/apple-touch-icon.png', size: 180, variant: 'full' },
  { file: 'public/icons/icon-192.png', size: 192, variant: 'rounded' },
  { file: 'public/icons/icon-512.png', size: 512, variant: 'rounded' },
  { file: 'public/icons/icon-maskable-512.png', size: 512, variant: 'maskable' },
];

async function main() {
  const which = process.argv[2] ?? 'all';
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const report = [];
  try {
    if (which === 'all' || which === 'og') {
      mkdirSync(OG_DIR, { recursive: true });
      const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
      const url = pathToFileURL(path.join(here, 'site.html')).href;
      for (const name of PAGES) {
        await page.goto(`${url}?page=${name}`, { waitUntil: 'networkidle' });
        const info = await page.evaluate(() => window.ogReady);
        if (!info.fonts) throw new Error(`${name}: web fonts did not load (offline?); refusing to render with fallback fonts`);
        const out = path.join(OG_DIR, `${name}.png`);
        await page.locator('#card').screenshot({ path: out, type: 'png' });
        let quantized = false;
        if (statSync(out).size > BUDGET) quantized = quantize(out);
        const bytes = statSync(out).size;
        if (bytes > MAX_BYTES) throw new Error(`${name}.png is ${bytes} bytes, over the ${MAX_BYTES} limit`);
        report.push(`og/site/${name}.png  1200x630  ${(bytes / 1024).toFixed(1)} KB  headline ${info.headlinePx}px${quantized ? '  (palette)' : ''}`);
      }
      await page.close();
    }
    if (which === 'all' || which === 'icons') {
      for (const icon of ICONS) {
        const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size }, deviceScaleFactor: 1 });
        await page.setContent(iconSvg(icon.size, icon.variant));
        const out = path.join(root, icon.file);
        mkdirSync(path.dirname(out), { recursive: true });
        writeFileSync(out, await page.screenshot({ type: 'png', omitBackground: icon.variant === 'rounded' }));
        report.push(`${icon.file}  ${icon.size}x${icon.size}  ${(statSync(out).size / 1024).toFixed(1)} KB`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(report.join('\n'));
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
