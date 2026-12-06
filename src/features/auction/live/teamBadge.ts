import { useEffect, useSyncExternalStore } from 'react';
import type { Team } from '@/types/database.types';
import { monogram } from './teamIdentity';

/**
 * Club badges (teams.logo_url) on the auction screens.
 *
 * One module-wide record per badge URL: loading / ok / error, plus the badge's tone (white or dark
 * artwork on a transparent ground, for a hairline contrast shadow: a logo is never put on a plate)
 * and aspect ratio (a wide wordmark gets a wider slot). Every crest that shows a URL
 * subscribes to it, so a badge that fails once falls back to the monogram everywhere at once, and
 * the preloader (useBadgePreload) can warm and check all of a tournament's badges before a sale
 * ceremony needs them.
 */

type BadgeTeam = Pick<Team, 'name'> & { logo_url?: string | null };

/**
 * The badge's artwork:
 * - `dark`: dark artwork on a transparent ground (may fade on a dark stage),
 * - `light`: light / white artwork on a transparent ground (may fade on a light stage),
 * - `opaque`: the image fills its own box (photo, square crest).
 */
export type BadgeTone = 'dark' | 'light' | 'opaque';

export interface BadgeRecord {
  status: 'loading' | 'ok' | 'error';
  tone?: BadgeTone;
  /** width / height of the natural image (1 when unknown). */
  aspect?: number;
}

export type ResolvedBadge =
  | { kind: 'logo'; src: string; tone: BadgeTone; aspect: number }
  | { kind: 'monogram'; text: string; reason: 'none' | 'broken' };

/** The team's badge URL, or null when there is none (null, blank, or a stringified null). */
export function badgeUrl(team: { logo_url?: string | null } | null | undefined): string | null {
  const raw = team?.logo_url;
  if (typeof raw !== 'string') return null;
  const url = raw.trim();
  if (!url || url === 'null' || url === 'undefined') return null;
  return url;
}

// ---------------------------------------------------------------------------------------- store

const records = new Map<string, BadgeRecord>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  listeners.forEach(l => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const getVersion = () => version;

export function badgeRecord(url: string | null | undefined): BadgeRecord | undefined {
  return url ? records.get(url) : undefined;
}

/** The image could not be loaded: every crest showing this URL falls back to its monogram. */
export function markBadgeFailed(url: string | null | undefined) {
  if (!url || records.get(url)?.status === 'error') return;
  records.set(url, { status: 'error' });
  emit();
}

/** The image loaded (tone and aspect from the preloader when it could read the pixels). */
export function markBadgeLoaded(url: string | null | undefined, info: { tone?: BadgeTone; aspect?: number } = {}) {
  if (!url) return;
  const prev = records.get(url);
  // A failure sticks for the session: no flip-flopping between badge and monogram on screen.
  if (prev?.status === 'error') return;
  if (prev?.status === 'ok' && (!info.tone || prev.tone === info.tone) && (!info.aspect || prev.aspect === info.aspect)) return;
  records.set(url, { status: 'ok', tone: info.tone ?? prev?.tone, aspect: info.aspect ?? prev?.aspect });
  emit();
}

/** Tests only: forget every badge. */
export function resetBadgeStore() {
  records.clear();
  emit();
}

/**
 * What to draw for a team: its badge, unless it has none or the badge failed to load, then the
 * monogram. A badge still loading resolves to the logo (the <img> itself reports an error).
 */
export function resolveBadge(team: BadgeTeam | null | undefined): ResolvedBadge {
  const src = badgeUrl(team);
  const text = team ? monogram(team.name) : '–';
  if (!src) return { kind: 'monogram', text, reason: 'none' };
  const rec = records.get(src);
  if (rec?.status === 'error') return { kind: 'monogram', text, reason: 'broken' };
  return { kind: 'logo', src, tone: rec?.tone ?? 'dark', aspect: rec?.aspect ?? 1 };
}

/** resolveBadge, re-rendering when that badge loads or fails. */
export function useResolvedBadge(team: BadgeTeam | null | undefined): ResolvedBadge {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return resolveBadge(team);
}

// ------------------------------------------------------------------------------------ tone check

/**
 * Tone of RGBA pixels (row-major, 4 bytes each): mostly opaque → `opaque`; otherwise the mean
 * luminance of the visible pixels decides light vs dark artwork.
 */
export function badgeTone(pixels: ArrayLike<number>): BadgeTone {
  let covered = 0;
  let lum = 0;
  let weight = 0;
  const n = Math.floor(pixels.length / 4);
  if (!n) return 'dark';
  for (let i = 0; i < n; i++) {
    const a = pixels[i * 4 + 3] / 255;
    if (a > 0.9) covered++;
    if (a < 0.1) continue;
    const r = pixels[i * 4] / 255;
    const g = pixels[i * 4 + 1] / 255;
    const b = pixels[i * 4 + 2] / 255;
    lum += (0.2126 * r + 0.7152 * g + 0.0722 * b) * a;
    weight += a;
  }
  if (covered / n > 0.85) return 'opaque';
  if (!weight) return 'dark';
  return lum / weight > 0.62 ? 'light' : 'dark';
}

function readTone(img: HTMLImageElement): BadgeTone | undefined {
  try {
    // Thin white strokes (an SVG outline badge) need enough pixels to register: 48 px.
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    // Nothing drawn (an SVG not rendered yet): unknown, so a later read can still decide.
    let visible = false;
    for (let i = 3; i < pixels.length && !visible; i += 4) visible = pixels[i] >= 26;
    return visible ? badgeTone(pixels) : undefined;
  } catch {
    // Cross-origin image without CORS headers: the canvas is tainted, keep the default tone.
    return undefined;
  }
}

/**
 * A badge <img> on screen finished loading: record it with its aspect and, when no preloader has
 * read it yet (pages without useBadgePreload, the dev preview), its tone, so white artwork gets
 * the light-tone treatment everywhere and not only on the screens that preload.
 */
export function noteBadgeImageLoaded(url: string | null | undefined, img: HTMLImageElement) {
  if (!url) return;
  const aspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : undefined;
  const known = records.get(url)?.tone;
  markBadgeLoaded(url, { aspect, tone: known ? undefined : readTone(img) });
}

// ------------------------------------------------------------------------------------- preload

const inflight = new Map<string, Promise<void>>();

/** Load (and decode) one badge, recording ok / error and its tone. Resolves either way. */
export function preloadBadge(url: string | null | undefined): Promise<void> {
  if (!url || typeof Image === 'undefined') return Promise.resolve();
  const rec = records.get(url);
  if (rec && rec.status !== 'loading') return Promise.resolve();
  const running = inflight.get(url);
  if (running) return running;
  if (!rec) records.set(url, { status: 'loading' });
  const p = new Promise<void>(resolve => {
    const img = new Image();
    img.decoding = 'async';
    // Same-origin badges (/media/…) are readable for the tone check; others may still load.
    if (/^https?:/i.test(url) && typeof location !== 'undefined' && !url.startsWith(location.origin)) img.crossOrigin = 'anonymous';
    let retried = false;
    img.onload = () => {
      const done = () => {
        const aspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
        markBadgeLoaded(url, { tone: readTone(img), aspect });
        resolve();
      };
      if (typeof img.decode === 'function') img.decode().then(done, done);
      else done();
    };
    img.onerror = () => {
      // A host without CORS headers fails a crossOrigin request: try once more as a plain image.
      if (img.crossOrigin && !retried) {
        retried = true;
        img.removeAttribute('crossorigin');
        img.crossOrigin = null;
        img.src = url;
        return;
      }
      markBadgeFailed(url);
      resolve();
    };
    img.src = url;
  }).finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

/** Warm every badge of these teams (no-op for teams without one). */
export function preloadBadges(teams: ReadonlyArray<{ logo_url?: string | null } | null | undefined>): Promise<void> {
  return Promise.all(teams.map(t => preloadBadge(badgeUrl(t)))).then(() => undefined);
}

/** Preload the current teams' badges so they never pop in during a ceremony. */
export function useBadgePreload(teams: ReadonlyArray<{ logo_url?: string | null } | null | undefined>) {
  const key = teams.map(t => badgeUrl(t) ?? '').join('|');
  useEffect(() => {
    void preloadBadges(teams);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
