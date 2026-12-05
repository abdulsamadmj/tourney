import React, { useEffect, useId, useRef, useState } from 'react';
import type { Team } from '@/types/database.types';
import { markBadgeFailed, markBadgeLoaded, monogram, readableInk, relativeLuminance, teamFill, useResolvedBadge } from '../../live';
import { badgeAttrs } from '../../console/TeamBadge';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/** Theme ground and dark ink (token values, used only for luminance maths on team colours). */
export const HC_BG = '#181716';
export const HC_DARK = '#181716';
export const HC_SURFACE_2 = '#32312F';

export const EASE_SNAP = [0.25, 1, 0.35, 1] as const;
export const EASE_IN = [0.55, 0, 0.75, 0.2] as const;

/** Bid choreography offsets (ms), DIRECTIONS_V2 section 6. */
export const T = {
  rise: 0,
  chase: 60,
  value: 200,
  refill: 300,
  ribbon: 420,
  settle: 800,
  done: 1160,
  burst: 600,
} as const;

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Flat team fill on graphite (secondary when the primary sits within 12% luminance of --bg). */
export function fillOf(team: TeamLike | null | undefined): string | null {
  if (!team) return null;
  return teamFill(team, HC_BG) || team.primary_color || null;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * Ink on a team fill. Starts from `readableInk` (spec 0.2), then corrects it by measured contrast:
 * readableInk's 0.42 cut puts white on Neon Strikers green (2.5:1), Blue Thunder cyan (2.4:1) and
 * Apex orange (2.8:1). Here white is kept only when it reaches 3.7:1 (all text on the band is
 * large and heavy), otherwise the graphite ink is used (7:1 or better on every demo team).
 */
export function inkOn(hex: string | null | undefined): string {
  if (!hex || !hex.startsWith('#')) return '#FFFFFF';
  const base = readableInk(hex, HC_DARK);
  const l = relativeLuminance(hex);
  const white = contrast(1, l);
  const dark = contrast(relativeLuminance(HC_DARK), l);
  if (base === '#FFFFFF' && white < 3.7 && dark > white) return HC_DARK;
  if (base === HC_DARK && white >= 3.7 && white >= dark * 0.78) return '#FFFFFF';
  return base;
}

/** `--lead` / `--lead-ink` for the stage root. */
export function leadVars(team: TeamLike | null | undefined): React.CSSProperties {
  const fill = fillOf(team);
  if (!fill) return { ['--lead' as string]: 'var(--surface-2)', ['--lead-ink' as string]: 'var(--ink)' };
  return { ['--lead' as string]: fill, ['--lead-ink' as string]: inkOn(fill) };
}

/** "Marcus Vance" → first "Marcus", last "Vance"; single words go to `last`. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** "Lucas Silva" → "L. Silva". */
export function shortName(full: string | null | undefined): string {
  const { first, last } = splitName(full);
  return first ? `${first.charAt(0)}. ${last}` : last;
}

/** Shrink steps by character count (spec 0.4): 100%, 82% (>9), 68% (>13). */
export const nameK = (s: string, a = 9, b = 13) => (s.length > b ? 0.68 : s.length > a ? 0.82 : 1);

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
export const posShort = (p: string | null | undefined) => (p ? POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase() : '');

export const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
export const fmt = (n: number | null | undefined) => {
  const v = Math.round(n ?? 0);
  return Math.abs(v) < 10000 ? String(v) : v.toLocaleString('en-US');
};

/**
 * Outfit has no tabular figures: every digit sits in a fixed-width slot so a changing number
 * never reflows its neighbours.
 */
export const Digits: React.FC<{ value: string; className?: string }> = ({ value, className }) => (
  <span className={`hc-digits ${className ?? ''}`} aria-label={value}>
    {value.split('').map((c, i) => (
      <span key={i} className={/\d/.test(c) ? 'hc-dg' : 'hc-dsep'} aria-hidden="true">
        {c}
      </span>
    ))}
  </span>
);

/**
 * Roundel crest: team-primary disc, a secondary inner ring, monogram in 900. With an uploaded club
 * badge the centre becomes a neutral plate holding the badge (monogram again if it fails to load).
 * `ring` adds the white outer ring (required when it sits on its own team colour).
 */
export const Roundel: React.FC<{
  team: TeamLike | null | undefined;
  className?: string;
  style?: React.CSSProperties;
  ring?: boolean;
}> = ({ team, className, style, ring }) => {
  const fill = fillOf(team) ?? HC_SURFACE_2;
  const secondary = team?.secondary_color || fill;
  const edge = team && fill !== team.primary_color ? team.primary_color : null;
  const ink = team ? inkOn(fill) : '#A3A099';
  const mono = team ? monogram(team.name) : '–';
  const badge = useResolvedBadge(team);
  const clipId = useId();
  if (team && badge.kind === 'logo') {
    // Club badge: same rings, the centre disc becomes a plate and the badge sits in the largest
    // box of its aspect ratio that fits inside it (wide wordmarks and tall shields both fit).
    const plateR = ring ? 38 : 43.5;
    const fitR = plateR - (badge.tone === 'opaque' ? 3 : 5);
    const a = Math.min(4, Math.max(0.25, badge.aspect || 1));
    const w = (2 * fitR * a) / Math.sqrt(1 + a * a);
    const h = w / a;
    return (
      <svg viewBox="0 0 100 100" className={`hc-roundel ${className ?? ''}`} style={style} aria-hidden="true" {...badgeAttrs(badge)}>
        {ring && <circle cx="50" cy="50" r="50" fill="#FFFFFF" />}
        <circle cx="50" cy="50" r={ring ? 44 : 50} fill={fill} />
        <circle cx="50" cy="50" r={ring ? 40.5 : 46} fill="none" stroke={secondary} strokeWidth="3.4" />
        <circle cx="50" cy="50" r={plateR} style={{ fill: 'var(--badge-plate)' }} />
        <clipPath id={clipId}>
          <circle cx="50" cy="50" r={plateR} />
        </clipPath>
        <image
          href={badge.src}
          x={50 - w / 2}
          y={50 - h / 2}
          width={w}
          height={h}
          preserveAspectRatio="xMidYMid meet"
          clipPath={`url(#${clipId})`}
          onLoad={() => markBadgeLoaded(badge.src)}
          onError={() => markBadgeFailed(badge.src)}
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 100 100" className={`hc-roundel ${className ?? ''}`} style={style} aria-hidden="true">
      {ring && <circle cx="50" cy="50" r="50" fill="#FFFFFF" />}
      <circle cx="50" cy="50" r={ring ? 44 : 50} fill={edge ?? fill} />
      <circle cx="50" cy="50" r={ring ? 40.5 : 46} fill="none" stroke={secondary} strokeWidth="3.4" />
      {edge && <circle cx="50" cy="50" r={ring ? 38 : 43} fill={fill} />}
      <text
        x="50"
        y="51"
        dominantBaseline="central"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight={900}
        fontSize={mono.length > 1 ? 38 : 46}
        fill={ink}
        letterSpacing="-0.5"
      >
        {mono}
      </text>
    </svg>
  );
};

/** Calls onDone after `ms`. */
export function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = stageTimeout(onDone, ms);
    return () => stageClearTimeout(t);
  }, [onDone, ms]);
}

/** True while stageNow() < until; re-renders when it flips. */
export function useUntil(until: number | null): boolean {
  const [, bump] = useState(0);
  const active = until != null && stageNow() < until;
  useEffect(() => {
    if (until == null) return;
    const ms = until - stageNow();
    if (ms <= 0) return;
    const t = stageTimeout(() => bump(x => x + 1), ms + 16);
    return () => stageClearTimeout(t);
  }, [until]);
  return active;
}

/** True once `ms` has elapsed since `key` last changed. */
export function useElapsed(ms: number, key: unknown): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    const t = stageTimeout(() => setDone(true), ms);
    return () => stageClearTimeout(t);
  }, [ms, key]);
  return done;
}

/** `value`, but each change lands `ms` later (0 = immediately). The first value is immediate. */
export function useLagged<V>(value: V, ms: number): V {
  const [v, setV] = useState(value);
  const first = useRef(true);
  const timers = useRef<number[]>([]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      setV(value);
      return;
    }
    if (ms <= 0) {
      setV(value);
      return;
    }
    // Every change lands on its own schedule (a burst must not starve the lagged value).
    const t = stageTimeout(() => {
      timers.current = timers.current.filter(x => x !== t);
      setV(value);
    }, ms);
    timers.current.push(t);
  }, [value, ms]);
  useEffect(() => () => timers.current.forEach(t => stageClearTimeout(t)), []);
  return v;
}
