import React, { useEffect, useId, useState } from 'react';
import type { Team } from '@/types/database.types';
import type { AuctionEvent, BidEvent } from '../types';
import { markBadgeFailed, monogram, relativeLuminance, teamFill, useResolvedBadge, type ResolvedBadge } from '../../live';
import { BadgeOr, badgeAttrs } from '../../console/TeamBadge';
import { frozenT, startOf } from './bus';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/** Theme ground and dark ink (token values; used only for luminance maths on team colours). */
export const HM_BG = '#0A100D';
export const HM_DARK_INK = '#14100A';

/** motion easing arrays (match the CSS tokens). */
export const EASE_SNAP = [0.2, 0.9, 0.2, 1] as const;
export const EASE_FALL = [0.55, 0, 1, 0.45] as const;
export const EASE_IO = [0.65, 0, 0.35, 1] as const;

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Flat team fill on this ground (secondary when the primary would vanish into it). */
export function fillOf(team: TeamLike | null | undefined): string {
  if (!team) return 'var(--surface-2)';
  return teamFill(team, HM_BG) || team.primary_color || 'var(--surface-2)';
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Ink on a team fill: whichever of ivory-white / dark ink reads better (projector-first). */
export function inkOn(hex: string | null | undefined): string {
  if (!hex || hex.startsWith('var(')) return 'var(--ink)';
  const l = relativeLuminance(hex);
  return contrast(l, 1) >= contrast(l, relativeLuminance(HM_DARK_INK)) ? '#FFFFFF' : HM_DARK_INK;
}

export const teamInk = (team: TeamLike | null | undefined) => (team ? inkOn(fillOf(team)) : 'var(--ink)');

/** "Marcus Vance" → first "Marcus", last "Vance"; single words go to `last`. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** Shrink steps by character count (spec 0.4): 100%, 82% (> 9), 68% (> 13) for a narrow column. */
export function nameScale(s: string, narrow = false): number {
  const n = s.length;
  if (narrow) return n > 13 ? 0.68 : n > 9 ? 0.82 : 1;
  return n > 20 ? 0.68 : n > 14 ? 0.82 : 1;
}

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
export const posShort = (p: string | null | undefined) => (p ? POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase() : '');

export const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
export const fmt = (n: number | null | undefined) => {
  const v = Math.round(n ?? 0);
  return Math.abs(v) < 10000 ? String(v) : v.toLocaleString('en-US');
};
export const shortName = (full: string | null | undefined) => {
  const { first, last } = splitName(full);
  return first ? `${first.charAt(0)}. ${last}` : last;
};

const frozenIds = new Map<string, number | null>();
/** The freeze time for an event, decided once when it is first seen (`?hmt=` / `window.__hmt`). */
export function frozenFor(id: string): number | null {
  if (!frozenIds.has(id)) {
    frozenIds.set(id, frozenT());
    if (frozenIds.size > 64) frozenIds.delete(frozenIds.keys().next().value as string);
  }
  return frozenIds.get(id) ?? null;
}

/** Bids within the burst window (2000ms) up to and including `ev` (the host's definition). */
export function burstOf(events: AuctionEvent[], ev: BidEvent): number {
  let n = 0;
  for (const e of events) if (e.type === 'bid' && e.at <= ev.at && ev.at - e.at <= 2000) n++;
  return Math.max(1, n);
}

/**
 * Event clock for DOM: returns how many of `marks` (ms after the event start) have passed,
 * re-rendering only when one is crossed. Frozen by `?hmt=` for sold events.
 */
export function useMarks(ev: { id: string; at: number; type?: string } | null, marks: readonly number[], freeze = false): number {
  const frozen = freeze && ev ? frozenFor(ev.id) : null;
  const calc = () => {
    if (!ev) return 0;
    const t = frozen ?? stageNow() - startOf(ev);
    let i = 0;
    while (i < marks.length && t >= marks[i]) i++;
    return i;
  };
  const [n, setN] = useState(calc);
  const key = ev?.id ?? null;
  useEffect(() => {
    setN(calc());
    if (!ev || frozen != null) return;
    const t0 = startOf(ev);
    const timers = marks.map(m => stageTimeout(() => setN(calc()), Math.max(0, t0 + m - stageNow()) + 1));
    return () => timers.forEach(stageClearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, frozen]);
  return ev ? n : 0;
}

/** Calls onDone `ms` after the event's start (never when frozen for screenshots). */
export function useDoneAfter(ev: { id: string; at: number }, ms: number, onDone: () => void, freeze = false) {
  useEffect(() => {
    if (freeze && frozenFor(ev.id) != null) return;
    const left = startOf(ev) + ms - stageNow();
    const t = stageTimeout(onDone, Math.max(0, left));
    return () => stageClearTimeout(t);
  }, [ev, ms, onDone, freeze]);
}

/** Flat shield crest: primary above a diagonal, secondary below, monogram in team ink. */
export const Crest: React.FC<{
  team: TeamLike | null | undefined;
  className?: string;
  style?: React.CSSProperties;
  /** Ivory keyline, for crests sitting on their own team colour. */
  keyline?: boolean;
  ref?: React.Ref<SVGSVGElement>;
}> = ({ team, className, style, keyline, ref }) => {
  const id = useId().replace(/:/g, '');
  const primary = team ? fillOf(team) : 'var(--surface-2)';
  const secondary = team?.secondary_color || primary;
  const ink = team ? inkOn(primary) : 'var(--muted)';
  const edge = team && primary !== team.primary_color ? team.primary_color : null;
  const mono = team ? monogram(team.name) : '–';
  const path = 'M4 4 H96 V58 C96 88 74 106 50 116 C26 106 4 88 4 58 Z';
  const badge = useResolvedBadge(team);
  if (team && badge.kind === 'logo') {
    // Club badge: the shield becomes an ivory (or, for white artwork, dark) plate, the team
    // colour kept as its rim and the shield's tip; the badge sits in the plate, contained.
    return (
      <svg ref={ref} viewBox="-3 -3 106 126" className={className} style={style} aria-hidden="true" {...badgeAttrs(badge)}>
        <defs>
          <clipPath id={`hc${id}`}>
            <path d={path} />
          </clipPath>
        </defs>
        <g clipPath={`url(#hc${id})`}>
          <rect x="0" y="0" width="100" height="120" fill="var(--badge-plate)" />
          <polygon points="0,98 100,90 100,120 0,120" fill={primary} />
        </g>
        <path d={path} fill="none" stroke={edge ?? primary} strokeWidth="7" strokeLinejoin="round" />
        {keyline && <path d={path} fill="none" stroke="var(--hm-plate)" strokeWidth="3" strokeLinejoin="round" transform="translate(50 60) scale(1.06) translate(-50 -60)" />}
        {/* box per badge shape: wide marks use the shield's full shoulders, tall ones its height */}
        {badge.aspect > 1.3 ? (
          <SvgBadge badge={badge} x={9} y={24} w={82} h={52} />
        ) : badge.aspect < 0.77 ? (
          <SvgBadge badge={badge} x={20} y={10} w={60} h={80} />
        ) : (
          <SvgBadge badge={badge} x={15} y={13} w={70} h={72} />
        )}
      </svg>
    );
  }
  return (
    <svg ref={ref} viewBox="-3 -3 106 126" className={className} style={style} aria-hidden="true">
      <defs>
        <clipPath id={`hc${id}`}>
          <path d={path} />
        </clipPath>
      </defs>
      <g clipPath={`url(#hc${id})`}>
        <rect x="0" y="0" width="100" height="120" fill={secondary} />
        <polygon points="0,0 100,0 100,64 0,84" fill={primary} />
      </g>
      {edge && <path d={path} fill="none" stroke={edge} strokeWidth="5" />}
      {keyline && <path d={path} fill="none" stroke="var(--hm-plate)" strokeWidth="6" strokeLinejoin="round" />}
      <text
        x="50"
        y="60"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight={800}
        fontSize={mono.length > 1 ? 44 : 52}
        fill={ink}
      >
        {mono}
      </text>
    </svg>
  );
};

/** Square crest chip with the monogram (bid rows, straps); the club badge on a plate when uploaded. */
export const Chip: React.FC<{ team: TeamLike | null | undefined; className?: string }> = ({ team, className = '' }) => {
  const bg = fillOf(team);
  const badge = useResolvedBadge(team);
  const logo = team && badge.kind === 'logo';
  return (
    <span
      className={`hm-chip ${className}`}
      style={logo ? { ['--hm-chip-ring' as string]: bg } : { background: bg, color: inkOn(bg) }}
      {...badgeAttrs(badge)}
    >
      <BadgeOr team={team} fallback={team ? monogram(team.name) : '–'} />
    </span>
  );
};

/** A resolved badge as an SVG <image> (contained in its box), reporting a failed load. */
export const SvgBadge: React.FC<{ badge: Extract<ResolvedBadge, { kind: 'logo' }>; x: number; y: number; w: number; h: number; clipPath?: string }> = ({
  badge,
  x,
  y,
  w,
  h,
  clipPath,
}) => (
  <image
    href={badge.src}
    x={x}
    y={y}
    width={w}
    height={h}
    preserveAspectRatio="xMidYMid meet"
    clipPath={clipPath}
    onError={() => markBadgeFailed(badge.src)}
  />
);
