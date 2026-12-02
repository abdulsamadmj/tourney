import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Team } from '@/types/database.types';
import { atLeast, monogram, relativeLuminance, teamFill, useStageSize } from '../../live';

/** Theme ground (token value, used only for luminance maths on team colours). */
export const FL_BG = '#081209';
export const FL_WHITE = '#FFFFFF';
/** --ink as hex (canvas-confetti needs hex). */
export const FL_INK = '#E5EBE6';

export const EASE_SNAP = [0.2, 0.9, 0.2, 1] as const;
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const EASE_IN = [0.55, 0, 0.75, 0.2] as const;

/** Bid choreography (seconds), DIRECTIONS_V2 section 3 "Bid choreography". */
export const T = {
  cut: 0.08,
  value: 0.14,
  leader: 0.3,
  stream: 0.34,
  beamOut: 0.76,
  beamsUp: 0.9,
  total: 1.2,
} as const;

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'>;

/** Flat team fill on this ground (secondary when the primary would vanish into it). */
export function fillOf(team: TeamLike | null | undefined): string {
  if (!team) return 'var(--surface-2)';
  return teamFill(team, FL_BG) || team.primary_color || '#888888';
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Ink on a team fill: whichever of white / ground has the higher contrast (cyan and gold get dark ink). */
export function inkOn(hex: string | null | undefined): string {
  if (!hex || hex.startsWith('var(')) return 'var(--ink)';
  const l = relativeLuminance(hex);
  return contrast(l, 1) >= contrast(l, relativeLuminance(FL_BG)) ? FL_WHITE : FL_BG;
}

/** "Marcus Vance" → first "Marcus", last "Vance"; single words go to `last`. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** "Luis Silva" → "L. Silva". */
export function shortName(full: string | null | undefined): string {
  const { first, last } = splitName(full);
  return first ? `${first.charAt(0)}. ${last}` : last;
}

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
export const posShort = (p: string | null | undefined) => (p ? POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase() : '');

export const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
export const fmt = (n: number | null | undefined) => {
  const v = Math.round(n ?? 0);
  return Math.abs(v) < 10000 ? String(v) : v.toLocaleString('en-US');
};

/** Calls onDone after `ms`. */
export function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(t);
  }, [onDone, ms]);
}

/** True while Date.now() < until; re-renders when it flips. */
export function useUntil(until: number | null): boolean {
  const [, bump] = useState(0);
  const active = until != null && Date.now() < until;
  useEffect(() => {
    if (until == null) return;
    const ms = until - Date.now();
    if (ms <= 0) return;
    const t = window.setTimeout(() => bump(x => x + 1), ms + 16);
    return () => window.clearTimeout(t);
  }, [until]);
  return active;
}

/** Flips to true `ms` after `key` changes. */
export function useElapsed(ms: number, key: unknown): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    const t = window.setTimeout(() => setDone(true), ms);
    return () => window.clearTimeout(t);
  }, [ms, key]);
  return done;
}

/* --------------------------------------------------------------------------
   Layout from the shared stage size classes (README "Responsive rules").
   phone: portrait · short: landscape under 560px tall · desk: the rest.
   Priority when dropping: bid > leader > timer > name/photo > last bids > purses > next-up > lot.
   -------------------------------------------------------------------------- */

export type FlLayout = 'phone' | 'short' | 'desk';

export function useFlLayout() {
  const s = useStageSize();
  const layout: FlLayout = s.orientation === 'portrait' || s.width < 600 ? 'phone' : s.short ? 'short' : 'desk';
  const lg = atLeast(s.size, 'lg');
  const md = atLeast(s.size, 'md');
  return {
    layout,
    size: s.size,
    /** Rows in the bid stream. */
    rows: layout === 'short' ? 0 : layout === 'desk' ? 5 : md ? 4 : s.size === 'sm' ? 3 : 2,
    purses: md && layout !== 'short',
    next: lg && layout === 'desk',
    lot: lg,
  };
}

/* --------------------------------------------------------------------------
   FitLine: one line of display text that shrinks (never truncates) to fit its box.
   -------------------------------------------------------------------------- */

export const FitLine: React.FC<{
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  /** Smallest scale before the text is allowed to wrap. */
  min?: number;
  /** Re-measure when this changes. */
  fitKey?: unknown;
}> = ({ children, className = '', style, min = 0.56, fitKey }) => {
  const box = useRef<HTMLSpanElement>(null);
  const txt = useRef<HTMLSpanElement>(null);
  const [k, setK] = useState(1);
  const [wrap, setWrap] = useState(false);
  const kRef = useRef(1);
  useLayoutEffect(() => {
    const measure = () => {
      const b = box.current;
      const t = txt.current;
      if (!b || !t) return;
      const avail = b.clientWidth;
      // natural width at scale 1 (measured on one line)
      const prevWs = t.style.whiteSpace;
      t.style.whiteSpace = 'nowrap';
      const natural = t.scrollWidth / kRef.current;
      t.style.whiteSpace = prevWs;
      if (!avail || !natural) return;
      const next = Math.min(1, avail / natural);
      const clamped = Math.max(min, next);
      kRef.current = clamped;
      setK(clamped);
      setWrap(next < min);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && box.current) ro.observe(box.current);
    return () => ro?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, min]);
  return (
    <span ref={box} className={`fl-fit ${className}`} style={style}>
      <span ref={txt} className="fl-fit-in" style={{ fontSize: `${k}em`, whiteSpace: wrap ? 'normal' : 'nowrap' }}>
        {children}
      </span>
    </span>
  );
};

/* --------------------------------------------------------------------------
   Crest: centre-circle idiom. Ringed circle, team fill, 900 monogram.
   -------------------------------------------------------------------------- */

export const Crest: React.FC<{
  team: TeamLike | null | undefined;
  className?: string;
  style?: React.CSSProperties;
  /** Ring colour (defaults to --ink). */
  ring?: string;
}> = ({ team, className, style, ring = 'var(--ink)' }) => {
  const fill = team ? fillOf(team) : 'var(--surface-2)';
  const ink = team ? inkOn(fill) : 'var(--muted)';
  const mono = team ? monogram(team.name) : '–';
  return (
    <svg viewBox="0 0 100 100" className={`fl-crest ${className ?? ''}`} style={style} aria-hidden="true">
      <circle cx="50" cy="50" r="46" fill={fill} />
      <circle cx="50" cy="50" r="46" fill="none" stroke={ring} strokeWidth="5" />
      <text
        x="50"
        y="51"
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="var(--font-display)"
        fontWeight={900}
        fontSize={mono.length > 1 ? 40 : 48}
        letterSpacing="-0.5"
        fill={ink}
      >
        {mono}
      </text>
    </svg>
  );
};

/**
 * One light beam: a flat translucent triangle hanging from the top edge (apex up).
 * Position / size / rotation come from the caller; colour from `color`.
 */
export const Beam: React.FC<{
  className?: string;
  style?: React.CSSProperties;
  color?: string;
}> = ({ className = '', style, color }) => (
  <i className={`fl-beam ${className}`} style={{ ...style, ...(color ? { ['--fl-beam-c' as string]: color } : null) }} />
);

/** Team colour at a given alpha as an rgba() string (hex input). */
export function alpha(hex: string | null | undefined, a: number): string {
  const h = (hex ?? '').replace('#', '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  if (!/^[0-9a-f]{6}$/i.test(full)) return `rgba(255,244,194,${a})`;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
