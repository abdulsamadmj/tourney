import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Team } from '@/types/database.types';
import type { AuctionEvent, BidEvent } from '../types';
import { monogram, relativeLuminance, teamFill } from '../../live';

/** Theme ground, used for the team-colour contrast rule (spec 0.2). */
export const KO_BG = '#0A0A0C';
export const KO_INK_DARK = '#0A0A0C';
/** tan(9deg): the slash leans this many px sideways per px of height. */
export const TAN9 = 0.15838;
/** Glyph advance of Bowlby One, in em (measured): digits ~0.72, caps ~0.76. */
export const BOWLBY_DIGIT = 0.72;
export const BOWLBY_CAP = 0.77;

type TeamLike = Pick<Team, 'primary_color' | 'secondary_color' | 'name'>;

/** Flat fill for a team on the knockout ground (secondary when primary is too close to --bg). */
export function teamColor(team: TeamLike | null | undefined): string {
  return team ? teamFill(team, KO_BG) : '#222228';
}

/** Ink to put on a team fill. */
export function teamInk(team: TeamLike | null | undefined): string {
  // Knockout sets ink on flat fills at display sizes from across a room: anything brighter than
  // mid-luminance (emerald, cyan, amber, orange) takes black ink; deep reds and violets keep white.
  return team ? (relativeLuminance(teamColor(team)) > 0.28 ? KO_INK_DARK : '#FFFFFF') : '#FFFFFF';
}

/** Short team label for tight spots ("Neon Strikers FC" -> "NEON STRIKERS"). */
export function teamShort(name: string | null | undefined): string {
  return (name ?? '')
    .replace(/\b(FC|SC|AFC|CF)\b\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/** Two balanced lines for a long name; a single line when short (spec 0.4: never truncate). */
export function nameLines(full: string): string[] {
  const name = full.trim().toUpperCase();
  if (name.length <= 12 || !name.includes(' ')) return [name];
  const words = name.split(/\s+/);
  let best: [string, string] = [name, ''];
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const score = Math.max(a.length, b.length);
    if (score < bestScore) {
      bestScore = score;
      best = [a, b];
    }
  }
  return best[1] ? best : [name];
}

/** Font step for a name by character count (spec 0.4: 100%, 82%, 68%). */
export function nameScale(full: string): number {
  const n = full.trim().length;
  return n > 20 ? 0.68 : n > 14 ? 0.82 : 1;
}

/** Call onDone once after `ms`. */
export function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(t);
  }, [onDone, ms]);
}

/**
 * Returns `value`, but each change lands `ms` later (used to cue stage beats to the bid
 * choreography: colour at 70ms, value at 160ms, timer at 260ms). Always converges on the latest value.
 */
export function useLagged<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (Object.is(shown, value)) return;
    if (ms <= 0) {
      setShown(value);
      return;
    }
    const t = window.setTimeout(() => setShown(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms, shown]);
  return ms <= 0 ? value : shown;
}

/** True on phone-shaped viewports (one-column layout). */
export function useIsPhone(): boolean {
  const q = '(max-width: 760px), (max-aspect-ratio: 4/5)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

/** Untransformed size of an element (offset box, so rotation does not distort it). */
export function useBoxSize<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize(s => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Bid rhythm around one bid event: was the previous bid < 700ms ago, and how many bids in the last 2s. */
export function bidRhythm(events: AuctionEvent[], ev: BidEvent): { rapid: boolean; chain: number } {
  let prevAt: number | null = null;
  let chain = 1;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type !== 'bid' || e.seq >= ev.seq) continue;
    if (prevAt === null) prevAt = e.at;
    if (ev.at - e.at <= 2000) chain++;
    else break;
  }
  return { rapid: prevAt !== null && ev.at - prevAt < 700, chain };
}

/** WAAPI screen shake: `jolts` hard-cut positions, decaying, no easing. */
export function shake(el: HTMLElement | null, amp: number, durMs: number, delayMs = 0, jolts = 6) {
  if (!el || amp <= 0 || typeof el.animate !== 'function') return;
  const frames: Keyframe[] = [];
  for (let i = 0; i < jolts; i++) {
    const k = amp * (1 - i / jolts);
    const sx = i % 2 === 0 ? 1 : -1;
    const sy = i % 3 === 0 ? -0.5 : 0.35;
    frames.push({ transform: `translate(${(sx * k).toFixed(1)}px, ${(sy * k).toFixed(1)}px)`, easing: 'steps(1, end)' });
  }
  frames.push({ transform: 'translate(0px, 0px)' });
  el.animate(frames, { duration: durMs, delay: delayMs, fill: 'none' });
}

// ---------------------------------------------------------------------------
// Drawn pieces
// ---------------------------------------------------------------------------

/** Hexagon crest: team fill, 3px white outline, monogram in Bowlby One. */
export const Crest: React.FC<{
  team: TeamLike | null | undefined;
  /** Width as a CSS length; height is 0.88 of it. */
  size: string;
  stroke?: number;
  /** Black hexagon with white letters (for crests sitting on their own team colour). */
  knockout?: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ team, size, stroke = 3, knockout = false, className = '', style }) => (
  <span
    className={`ko-crest ${className}`}
    style={{ width: size, height: `calc(${size} * 0.88)`, ...style }}
    aria-hidden="true"
  >
    <svg viewBox="0 0 100 88" preserveAspectRatio="none" className="ko-fill-svg">
      <polygon
        points="25,1.5 75,1.5 98.5,44 75,86.5 25,86.5 1.5,44"
        fill={knockout ? KO_BG : teamColor(team)}
        stroke="#FFFFFF"
        strokeWidth={stroke}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="miter"
      />
    </svg>
    <span className="ko-crest-mono" style={{ color: knockout ? '#FFFFFF' : team ? teamInk(team) : '#9A9AA6', fontSize: `calc(${size} * 0.34)` }}>
      {team ? monogram(team.name) : '–'}
    </span>
  </span>
);

/** N-point star polygon points in a 100x100 box. */
export function starPoints(n: number, inner = 0.62, rot = 0): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const r = (i % 2 === 0 ? 50 : 50 * inner) - 1.5;
    const a = (Math.PI * i) / n + rot - Math.PI / 2;
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

export const Starburst: React.FC<{
  points?: number;
  inner?: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  className?: string;
  style?: React.CSSProperties;
  /** Stretch to the CSS box instead of keeping a circle. */
  stretch?: boolean;
}> = ({ points = 12, inner = 0.6, fill, stroke = 'none', strokeWidth = 0, className = '', style, stretch }) => (
  <svg viewBox="0 0 100 100" preserveAspectRatio={stretch ? 'none' : undefined} className={className} style={style} aria-hidden="true">
    <polygon
      points={starPoints(points, inner)}
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
      vectorEffect="non-scaling-stroke"
      strokeLinejoin="miter"
    />
  </svg>
);

/**
 * Flat slab with zigzag edges (14px teeth) and a crisp white outline, drawn as one SVG polygon sized
 * to the box. `edges="x"` puts teeth on the left/right ends, `"y"` on the top/bottom.
 */
export const ZigBox: React.FC<{
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  edges?: 'x' | 'y' | 'r';
  tooth?: number;
  depth?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ fill, stroke = '#FFFFFF', strokeWidth = 3, edges = 'x', tooth = 14, depth = 9, className = '', style, children }) => {
  const [ref, { w, h }] = useBoxSize<HTMLDivElement>();
  const pts: string[] = [];
  if (w > 0 && h > 0) {
    const i = strokeWidth / 2;
    if (edges === 'y') {
      const n = Math.max(2, Math.round(w / tooth));
      const s = (w - 2 * i) / n;
      for (let k = 0; k <= n * 2; k++) pts.push(`${(i + (k * s) / 2).toFixed(1)},${(k % 2 ? i : i + depth).toFixed(1)}`);
      for (let k = n * 2; k >= 0; k--) pts.push(`${(i + (k * s) / 2).toFixed(1)},${(k % 2 ? h - i : h - i - depth).toFixed(1)}`);
    } else {
      const n = Math.max(1, Math.round(h / tooth));
      const s = (h - 2 * i) / n;
      // top edge left->right, then right teeth down, bottom edge, left teeth up
      const leftTeeth = edges === 'x';
      pts.push(`${(leftTeeth ? i + depth : i).toFixed(1)},${i}`);
      for (let k = 0; k <= n * 2; k++) pts.push(`${(k % 2 ? w - i : w - i - depth).toFixed(1)},${(i + (k * s) / 2).toFixed(1)}`);
      if (leftTeeth) {
        for (let k = n * 2; k >= 0; k--) pts.push(`${(k % 2 ? i : i + depth).toFixed(1)},${(i + (k * s) / 2).toFixed(1)}`);
      } else {
        pts.push(`${i},${(h - i).toFixed(1)}`);
      }
    }
  }
  return (
    <div ref={ref} className={`ko-zig ${className}`} style={style}>
      {pts.length > 0 && (
        <svg className="ko-fill-svg" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
          <polygon points={pts.join(' ')} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="miter" />
        </svg>
      )}
      {children}
    </div>
  );
};

/**
 * Halftone screen-tone field: three dot sizes fading from a corner (big dots at the corner,
 * shrinking toward the centre). `drift` slides it diagonally at 6px/s (pauses during hit-stop).
 */
export const Halftone: React.FC<{
  color?: string;
  at?: string;
  drift?: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ color = 'rgb(255 255 255 / 0.06)', at = '100% 100%', drift = false, className = '', style }) => (
  <div
    className={`ko-ht ${drift ? 'ko-ht-drift ko-ambient' : ''} ${className}`}
    style={{ ['--ht' as string]: color, ['--ht-at' as string]: at, ...style }}
    aria-hidden="true"
  >
    <i />
    <i />
    <i />
  </div>
);

/** Digits that each sit in a fixed-width cell (Bowlby One has no tabular figures). */
export const Digits: React.FC<{ value: string; cell?: string; className?: string }> = ({ value, cell = '0.74em', className = '' }) => (
  <span className={`ko-digits ${className}`}>
    {value.split('').map((c, i) => (
      <span key={i} style={{ width: cell }}>
        {c}
      </span>
    ))}
  </span>
);
