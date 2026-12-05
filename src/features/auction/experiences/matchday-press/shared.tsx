import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Player, Team } from '@/types/database.types';
import { monogram, relativeLuminance, teamFill, useResolvedBadge } from '../../live';
import { BadgeImage, badgeAttrs } from '../../console/TeamBadge';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/** Paper + ink hexes (for luminance maths only; styling uses tokens). */
export const PAPER = '#F1EBDD';
export const INK = '#16130F';
export const EASE: [number, number, number, number] = [0.2, 0.9, 0.25, 1];

/* Team colours come from data; this theme only changes how they PRINT: each is run through a
   riso spot-ink mapping (85% saturation, multiplied onto the cream stock), and reds that would
   read as our vermilion drum are pushed to crimson so they never collide with the accent. */
const CREAM = '#F8F3E8';
const toHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
function hsl(hex: string): [number, number, number] | null {
  const m = hex.replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map(x => parseInt(x, 16) / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h, sat, l];
}
function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
const risoCache = new Map<string, string>();
export function riso(hex: string | null | undefined): string {
  if (!hex) return '#8A8172';
  const hit = risoCache.get(hex);
  if (hit) return hit;
  const c = hsl(hex);
  if (!c) return hex;
  let [h, sat, l] = c;
  if ((h >= 345 || h <= 18) && sat > 0.45) {
    h = 347;
    l *= 0.7;
  }
  sat *= 0.85;
  const [r, g, b] = fromHsl(h, sat, l);
  const out = toHex((r * 248) / 255, (g * 243) / 255, (b * 232) / 255);
  risoCache.set(hex, out);
  return out;
}
const contrast = (a: string, b: string) => {
  const la = relativeLuminance(a) + 0.05;
  const lb = relativeLuminance(b) + 0.05;
  return la > lb ? la / lb : lb / la;
};
/** Ink or cream, whichever has more contrast on this fill. */
export const inkFor = (fill: string) => (contrast(fill, INK) >= contrast(fill, CREAM) ? INK : CREAM);
export const fillOf = (team: Team | null | undefined) => (team ? riso(teamFill(team, PAPER)) : 'var(--surface-2)');
export const inkOn = (team: Team | null | undefined) => (team ? inkFor(fillOf(team)) : 'var(--muted)');
export const pad2 = (n: number) => String(Math.max(0, n)).padStart(2, '0');

/** "Marcus Vance" → ["MARCUS", "VANCE"]; three+ words keep the first word on line one. */
export function nameLines(full: string): string[] {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [full];
  return [words[0], words.slice(1).join(' ')];
}

/** Shrink steps by character count (spec 0.4): 100%, 82%, 68%. */
export const nameStep = (full: string) => (full.length > 20 ? 0.68 : full.length > 14 ? 0.82 : 1);

/** The lowercase serif voice: "The Bullet" → "the Bullet". */
export const nick = (n: string | null | undefined) => (n ? n.replace(/^The\s/, 'the ') : '');

/** "Marcus Vance" → "M. Vance". */
export function shortName(full: string | undefined | null): string {
  const w = (full ?? '').trim().split(/\s+/);
  if (w.length < 2) return full ?? '';
  return `${w[0][0]}. ${w.slice(1).join(' ')}`;
}

export function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = stageTimeout(onDone, ms);
    return () => stageClearTimeout(t);
  }, [onDone, ms]);
}

/** Size of an element (ResizeObserver). */
export function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox(b => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, box] as const;
}

/** Phone layout below 720px wide or on portrait screens narrower than 900px. */
export function useIsPhone(): boolean {
  const q = '(max-width: 720px), (max-aspect-ratio: 4/5) and (max-width: 900px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

/**
 * Fit display type to its container: the element's CSS font-size is the maximum; if the widest
 * `[data-fit]` line overflows, scale the font down (never truncate). Re-fits on resize and font load.
 */
export function useFitText<T extends HTMLElement>(deps: React.DependencyList, maxPx?: number) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = maxPx ? `${maxPx}px` : '';
      const max = maxPx ?? parseFloat(getComputedStyle(el).fontSize);
      const avail = el.clientWidth;
      let widest = 0;
      el.querySelectorAll<HTMLElement>('[data-fit]').forEach(l => {
        widest = Math.max(widest, l.scrollWidth);
      });
      if (avail > 0 && widest > avail) el.style.fontSize = `${Math.floor(((max * avail) / widest) * 0.985)}px`;
    };
    fit();
    const parent = el.parentElement;
    const ro = new ResizeObserver(fit);
    if (parent) ro.observe(parent);
    const fonts = document.fonts;
    fonts?.addEventListener?.('loadingdone', fit);
    fonts?.ready.then(fit).catch(() => {});
    return () => {
      ro.disconnect();
      fonts?.removeEventListener?.('loadingdone', fit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, maxPx]);
  return ref;
}

/* ---------------------------------------------------------------------------
   Anchors: the Stage records where its photo / info column sit, so overlays can
   lift a sticker from the photo or wipe the info column even after the ring clears.
   --------------------------------------------------------------------------- */
export interface AnchorRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const anchors = new Map<string, AnchorRect & { vw: number; vh: number }>();

export function recordAnchor(name: string, el: Element | null) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  anchors.set(name, { x: r.left, y: r.top, w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight });
}

/** Live element rect if on screen, else the last recorded rect for this viewport size. */
export function readAnchor(name: string, liveOnly = false): AnchorRect | null {
  const el = document.querySelector(`[data-mp-anchor="${name}"]`);
  if (el) {
    const r = el.getBoundingClientRect();
    if (r.width > 0) return { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  if (liveOnly) return null;
  const a = anchors.get(name);
  if (a && a.vw === window.innerWidth && a.vh === window.innerHeight) return a;
  return null;
}

/* ---------------------------------------------------------------------------
   Crest: a round sticker, flat team fill, ink outline, white die-cut border.
   With an uploaded club badge: the logo alone in the sticker's box, no sticker (monogram again if
   the image fails).
   --------------------------------------------------------------------------- */
export const Crest: React.FC<{ team: Team | null | undefined; size?: string; className?: string; style?: React.CSSProperties }> = ({
  team,
  size = '2.4em',
  className = '',
  style,
}) => {
  const badge = useResolvedBadge(team);
  if (team && badge.kind === 'logo') {
    // The caller's sticker paint (border colour, fill) does not apply to a bare logo.
    const { borderColor: _b, background: _bg, boxShadow: _sh, ...rest } = style ?? {};
    return (
      <span
        className={`mp-crest ${className}`}
        style={{ ['--s' as string]: size, ...rest }}
        aria-hidden
        {...badgeAttrs(badge)}
      >
        <BadgeImage badge={badge} />
      </span>
    );
  }
  return (
    <span
      className={`mp-crest ${className}`}
      style={{ ['--s' as string]: size, background: fillOf(team), color: inkOn(team), ...style }}
      aria-hidden
    >
      {team ? monogram(team.name) : '—'}
    </span>
  );
};

/* ---------------------------------------------------------------------------
   Halftone duotone photo. Petrol screen at 15°, plus a lighter vermilion
   screen knocked out of register by --mp-misreg (drifts 1–2px when `drift`).
   --------------------------------------------------------------------------- */
interface HalftoneProps {
  player: Pick<Player, 'photo_url' | 'full_name'> | null | undefined;
  pitch?: number;
  misreg?: boolean;
  drift?: boolean;
  muted?: boolean;
  className?: string;
  style?: React.CSSProperties;
  position?: string;
}

const HtLayer: React.FC<{ src: string; className?: string; alt?: string }> = ({ src, className = '', alt = '' }) => (
  <div className={`mp-ht-layer ${className}`}>
    <div className="mp-ht-screen">
      <img src={src} alt={alt} draggable={false} referrerPolicy="no-referrer" />
      <i className="mp-ht-dots" />
    </div>
  </div>
);

/* Canvas screen: a true AM halftone. Each plate samples the photo's luminance on a grid
   rotated to the screen angle and draws one dot per cell, radius ∝ √(ink coverage). */
const PETROL = '#096071';
const VERM = '#F14122';
const MUTED_INK = '#8A8172';
const imgCache = new Map<string, Promise<HTMLImageElement>>();
const imgReady = new Map<string, HTMLImageElement>();

function loadCors(src: string) {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        imgReady.set(src, img);
        resolve(img);
      };
      img.onerror = reject;
      img.src = src;
    });
    imgCache.set(src, p);
    p.catch(() => imgCache.delete(src));
  }
  return p;
}

/** Luminance lookup for an object-fit: cover crop of `img` into a w×h box (throws if CORS-tainted). */
function lumaSampler(img: HTMLImageElement, w: number, h: number, step: number, pos: [number, number]) {
  const gw = Math.max(2, Math.ceil(w / step));
  const gh = Math.max(2, Math.ceil(h / step));
  const c = document.createElement('canvas');
  c.width = gw;
  c.height = gh;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const sc = Math.max(gw / img.naturalWidth, gh / img.naturalHeight);
  const dw = img.naturalWidth * sc;
  const dh = img.naturalHeight * sc;
  g.drawImage(img, (gw - dw) * pos[0], (gh - dh) * pos[1], dw, dh);
  const d = g.getImageData(0, 0, gw, gh).data;
  const lum = new Float32Array(gw * gh);
  for (let i = 0; i < lum.length; i++) lum[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
  // Normalise every portrait to the same levels: stretch p4..p97 to 0..1, then gamma the mean to 0.52.
  const sorted = Float32Array.from(lum).sort();
  const lo = sorted[Math.floor(sorted.length * 0.02)];
  const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.995))];
  const span = Math.max(0.05, hi - lo);
  let mean = 0;
  for (let i = 0; i < lum.length; i++) {
    lum[i] = Math.min(1, Math.max(0, (lum[i] - lo) / span));
    mean += lum[i];
  }
  mean = Math.min(0.9, Math.max(0.1, mean / lum.length));
  // Lift only: dark sources open up, already-light ones are left alone (no blown faces).
  const gamma = Math.min(1, Math.max(0.6, Math.log(0.46) / Math.log(mean)));
  for (let i = 0; i < lum.length; i++) lum[i] = Math.pow(lum[i], gamma);
  return (x: number, y: number) => {
    const ix = Math.min(gw - 1, Math.max(0, Math.floor(x / step)));
    const iy = Math.min(gh - 1, Math.max(0, Math.floor(y / step)));
    return lum[iy * gw + ix];
  };
}

function drawPlate(
  cv: HTMLCanvasElement,
  w: number,
  h: number,
  sample: (x: number, y: number) => number,
  pitch: number,
  angle: number,
  color: string,
  coverage: (l: number) => number
) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const n = Math.ceil(Math.hypot(w, h) / pitch / 2) + 1;
  const rMax = pitch * 0.5 * 1.32;
  ctx.beginPath();
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const u = i * pitch;
      const v = j * pitch;
      const x = w / 2 + u * cos - v * sin;
      const y = h / 2 + u * sin + v * cos;
      if (x < -pitch || y < -pitch || x > w + pitch || y > h + pitch) continue;
      const k = coverage(sample(x, y));
      if (k <= 0.03) continue;
      const r = rMax * Math.sqrt(Math.min(1, k));
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Petrol carries the full tonal range, opened up in the mids so faces stay clean. */
const petrolCov = (l: number) => clamp01(1 - clamp01((l - 0.5) * 1.35 + 0.8));
/** Vermilion prints only the deep shadows: the misregistered second drum. */
const vermCov = (l: number) => 0.8 * Math.pow(clamp01((1 - l - 0.6) / 0.4), 1.25);
const mutedCov = (l: number) => clamp01(1 - clamp01((l - 0.5) * 1.2 + 0.72)) * 0.85;

export const HalftonePhoto: React.FC<HalftoneProps> = ({
  player,
  pitch = 5,
  misreg = true,
  drift = false,
  muted = false,
  className = '',
  style,
  position,
}) => {
  const src = player?.photo_url;
  const [ref, box] = useBox<HTMLDivElement>();
  const petrolRef = useRef<HTMLCanvasElement>(null);
  const vermRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<'canvas' | 'css'>('canvas');
  const [ready, setReady] = useState(false);
  const pos = useMemo<[number, number]>(() => {
    const m = (position ?? '50% 22%').match(/([\d.]+)%\s+([\d.]+)%/);
    return m ? [Number(m[1]) / 100, Number(m[2]) / 100] : [0.5, 0.22];
  }, [position]);
  const withVerm = misreg && !muted;

  const paint = (img: HTMLImageElement) => {
    if (!petrolRef.current) return;
    try {
      const sample = lumaSampler(img, box.w, box.h, pitch / 2, pos);
      drawPlate(petrolRef.current, box.w, box.h, sample, pitch, 15, muted ? MUTED_INK : PETROL, muted ? mutedCov : petrolCov);
      if (withVerm && vermRef.current) drawPlate(vermRef.current, box.w, box.h, sample, pitch, 15, VERM, vermCov);
      setReady(true);
    } catch {
      setMode('css');
    }
  };
  // Already decoded: draw before first paint (no blank sticker on mount).
  useLayoutEffect(() => {
    if (!src || mode !== 'canvas' || box.w < 4 || box.h < 4) return;
    const img = imgReady.get(src);
    if (img) paint(img);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, box.w, box.h, pitch, muted, withVerm, mode, pos]);
  useEffect(() => {
    if (!src || mode !== 'canvas' || box.w < 4 || box.h < 4 || imgReady.has(src)) return;
    let dead = false;
    loadCors(src)
      .then(img => !dead && paint(img))
      .catch(() => !dead && setMode('css'));
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, box.w, box.h, pitch, muted, withVerm, mode, pos]);

  const vars = { ['--pitch' as string]: `${pitch}px`, ...(position ? { ['--ht-pos' as string]: position } : {}), ...style };
  if (!src) {
    return (
      <div ref={ref} className={`mp-ht ${className}`} style={vars}>
        <div className="mp-ht-blank">
          <span className="font-display" style={{ fontWeight: 900, fontStretch: '125%', fontSize: '4em', lineHeight: 1, background: 'var(--mp-sticker)', padding: '0 .1em' }}>
            {(player?.full_name ?? '?').charAt(0)}
          </span>
        </div>
      </div>
    );
  }
  if (mode === 'css') {
    return (
      <div ref={ref} className={`mp-ht ${drift ? 'mp-ht-drift' : ''} ${muted ? 'mp-ht-muted' : ''} ${className}`} style={vars} role="img" aria-label={player?.full_name}>
        <HtLayer src={src} />
        {withVerm && <HtLayer src={src} className="mp-ht-verm" />}
      </div>
    );
  }
  return (
    <div ref={ref} className={`mp-ht ${drift ? 'mp-ht-drift' : ''} ${className}`} style={vars} role="img" aria-label={player?.full_name}>
      <canvas ref={petrolRef} className="mp-ht-cv" style={{ opacity: ready ? 1 : 0 }} />
      {withVerm && <canvas ref={vermRef} className="mp-ht-cv mp-ht-verm" style={{ opacity: ready ? 1 : 0 }} />}
    </div>
  );
};

/* ---------------------------------------------------------------------------
   Rubber stamp: double-ruled rounded rectangle, Archivo 900 wide caps,
   edges roughened + ink voids via SVG turbulence.
   --------------------------------------------------------------------------- */
export const InkStamp: React.FC<{
  text: string;
  color: string;
  className?: string;
  style?: React.CSSProperties;
  seed?: number;
  /** Optional flat paper plate under the stamp (hard-edged), for stamps over busy halftone. */
  plate?: string;
}> = ({ text, color, className = '', style, seed = 0, plate }) => {
  const fs = 100;
  const padX = 40;
  const tw = Math.round(text.length * fs * 0.84);
  const W = tw + padX * 2;
  const H = 150;
  const off = `${(seed * 37) % 180}px ${(seed * 53) % 180}px`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} style={{ display: 'block', overflow: 'visible', ...style }} aria-hidden>
      {plate && <rect x="-6" y="-6" width={W + 12} height={H + 12} rx="12" fill={plate} />}
      <g className="mp-stamp" style={{ WebkitMaskPosition: off, maskPosition: off }}>
        <rect x="6" y="6" width={W - 12} height={H - 12} rx="12" fill="none" stroke={color} strokeWidth="9" />
        <text
          x={W / 2}
          y={H / 2 + fs * 0.36}
          textAnchor="middle"
          fontSize={fs}
          textLength={tw}
          lengthAdjust="spacingAndGlyphs"
          fill={color}
          style={{ fontFamily: 'var(--font-display)', fontWeight: 900, fontStretch: '125%', letterSpacing: '-0.02em' }}
        >
          {text}
        </text>
      </g>
    </svg>
  );
};

/** One line of display type that shrinks to fit its box instead of truncating. */
export const Fit: React.FC<{ children: string; className?: string; style?: React.CSSProperties; max?: number }> = ({ children, className = '', style, max }) => {
  const ref = useFitText<HTMLSpanElement>([children], max);
  return (
    <span ref={ref} className={className} style={{ display: 'block', minWidth: 0, flex: 1, ...style }}>
      <span data-fit style={{ display: 'block', width: 'max-content', whiteSpace: 'nowrap' }}>
        {children}
      </span>
    </span>
  );
};

/** Paper grain layer (stepped shift every 800ms via CSS). */
export const Grain: React.FC = () => <div className="mp-grain" aria-hidden />;

/** Anchor rect relative to the overlay root (live DOM only: the stage must be showing it). */
export function useLiveAnchor(name: string, root: React.RefObject<HTMLDivElement | null>, skip?: boolean) {
  const [rect, setRect] = useState<AnchorRect | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (skip) return setRect(null);
    const a = readAnchor(name, true);
    const r = root.current?.getBoundingClientRect();
    setRect(a && r ? { x: a.x - r.left, y: a.y - r.top, w: a.w, h: a.h } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return rect;
}
