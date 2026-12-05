import React, { useEffect, useId, useState } from 'react';
import type { Team } from '@/types/database.types';
import { markBadgeFailed, monogram, relativeLuminance, teamFill, useResolvedBadge } from '../../live';
import { BadgeImage, badgeAttrs } from '../../console/TeamBadge';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/** Theme ground and dark ink (token values, used only for luminance maths on team colours). */
export const DD_BG = '#0A0E1F';
export const DD_DARK_INK = '#0A0E1F';

export const EASE_SNAP = [0.16, 1, 0.3, 1] as const;
/** ~10% overshoot. */
export const EASE_OVER = [0.34, 1.56, 0.64, 1] as const;
export const EASE_IN = [0.55, 0, 0.75, 0.2] as const;

/** Bid choreography offsets (ms), spec 4 "Bid choreography". */
/** Overlay, lower third and rail switch together on the bid frame; only the stream trails slightly. */
export const T_BID = { value: 0, stream: 0.08, leader: 0, clock: 0.08 } as const;

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Flat team fill on this theme's ground (secondary when the primary would vanish). */
export function fillOf(team: TeamLike | null | undefined): string {
  if (!team) return 'var(--surface-2)';
  return teamFill(team, DD_BG) || team.primary_color || 'var(--surface-2)';
}

/** Ink to put on a team fill. */
/**
 * Ink on a team fill. Projector-first: navy on anything mid-bright (cyan, orange, gold, green),
 * white only on deep fills (red, purple, navy). Stricter than readableInk's 0.42 cut-off,
 * which put white on cyan/orange at ~2.4:1.
 */
export function inkOn(hex: string | null | undefined): string {
  if (!hex || hex.startsWith('var(')) return 'var(--ink)';
  return relativeLuminance(hex) > 0.25 ? DD_DARK_INK : '#FFFFFF';
}

export function teamInk(team: TeamLike | null | undefined): string {
  return team ? inkOn(fillOf(team)) : 'var(--ink)';
}

/** "Marcus Vance" → first "Marcus", last "Vance"; single words go to `last`. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** Shrink steps by character count (spec 0.4): 100%, 82% (>14), 68% (>20). Surname on the stage. */
export function nameScale(s: string, base = 10): number {
  const n = s.length;
  if (n > 20) return 0.68;
  if (n > 14) return 0.82;
  if (n > base) return 0.9;
  return 1;
}

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
/** Short position label (ALL_ROUNDER → ALL). */
export const posShort = (p: string | null | undefined) => (p ? POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase() : '');

export const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
/** Plain integers up to 9999 (broadcast fee style), grouped above. */
export const fmt = (n: number | null | undefined) => {
  const v = Math.round(n ?? 0);
  return Math.abs(v) < 10000 ? String(v) : v.toLocaleString('en-US');
};

/** Calls onDone after `ms`. */
export function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = stageTimeout(onDone, ms);
    return () => stageClearTimeout(t);
  }, [onDone, ms]);
}

/** True when a predicate on the clock flips after `ms` (for timed stage states). */
export function useElapsed(ms: number, key: unknown): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    const t = stageTimeout(() => setDone(true), ms);
    return () => stageClearTimeout(t);
  }, [ms, key]);
  return done;
}

const PHONE_QUERY = '(max-width: 767px), (max-aspect-ratio: 4/5)';
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_QUERY);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return Boolean(phone);
}

/** Parallelogram plate with level (counter-skewed) content. */
export const Plate: React.FC<{
  tone?: 'white' | 'volt' | 'hot' | 'surface' | 'surface2' | 'ghost';
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ tone = 'surface', className = '', style, children }) => (
  <span className={`dd-plate ${tone !== 'surface' ? `dd-plate--${tone}` : ''} ${className}`} style={style}>
    <span className="dd-in">{children}</span>
  </span>
);

/** Badge plate colours (match --badge-plate-light / --badge-plate-dark): dark plate for white artwork. */
export const plateFor = (tone: string) => (tone === 'light' ? 'var(--badge-plate-dark, #16181d)' : 'var(--badge-plate-light, #f6f5f1)');

/**
 * Shield crest: split diagonally at 7 degrees, primary above, secondary below,
 * monogram in 900 italic. Primary that vanishes on the ground keeps a 4px edge.
 * With an uploaded club badge: the same shield, a neutral plate inside a team-colour rim, the
 * badge contained in it (falls back to the monogram shield if it fails to load).
 */
export const Shield: React.FC<{
  team: TeamLike | null | undefined;
  className?: string;
  style?: React.CSSProperties;
  /** Draw a plate-white keyline (for crests sitting on their own team colour). */
  keyline?: boolean;
}> = ({ team, className, style, keyline }) => {
  const id = useId().replace(/:/g, '');
  const primary = team ? fillOf(team) : 'var(--surface-2)';
  const secondary = team?.secondary_color || primary;
  const ink = team ? inkOn(primary) : 'var(--muted)';
  const edge = team && primary !== team.primary_color ? team.primary_color : null;
  const mono = team ? monogram(team.name) : '–';
  const path = 'M6 4 H94 V60 C94 88 74 106 50 116 C26 106 6 88 6 60 Z';
  const badge = useResolvedBadge(team);
  if (team && badge.kind === 'logo') {
    return (
      <svg viewBox="-4 -4 108 128" className={className} style={style} aria-hidden="true" {...badgeAttrs(badge)}>
        <defs>
          <clipPath id={`s${id}`}>
            <path d={path} />
          </clipPath>
        </defs>
        <g clipPath={`url(#s${id})`}>
          <rect x="0" y="0" width="100" height="120" style={{ fill: plateFor(badge.tone) }} />
          <path d={path} fill="none" stroke={primary} strokeWidth="14" />
          <polygon points="0,100 100,88 100,120 0,120" fill={secondary} />
        </g>
        <image
          href={badge.src}
          {...(badge.aspect > 1.3 ? { x: 13, y: 24, width: 74, height: 50 } : { x: 17, y: 14, width: 66, height: 70 })}
          preserveAspectRatio="xMidYMid meet"
          onError={() => markBadgeFailed(badge.src)}
        />
        {keyline && <path d={path} fill="none" stroke="var(--plate)" strokeWidth="5" strokeLinejoin="round" />}
      </svg>
    );
  }
  return (
    <svg viewBox="-4 -4 108 128" className={className} style={style} aria-hidden="true">
      <defs>
        <clipPath id={`s${id}`}>
          <path d={path} />
        </clipPath>
      </defs>
      <g clipPath={`url(#s${id})`}>
        <rect x="0" y="0" width="100" height="120" fill={secondary} />
        <polygon points="0,0 100,0 100,72 0,84" fill={primary} />
        <polygon points="0,84 100,72 100,76 0,88" fill="rgba(255,255,255,0.9)" />
      </g>
      {edge && <path d={path} fill="none" stroke={edge} strokeWidth="4" />}
      {keyline && <path d={path} fill="none" stroke="var(--plate)" strokeWidth="5" strokeLinejoin="round" />}
      <text
        x="51"
        y="62"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight={900}
        fontStyle="italic"
        fontSize={mono.length > 1 ? 46 : 54}
        fill={ink}
        letterSpacing="-1"
      >
        {mono}
      </text>
    </svg>
  );
};

/** Small sheared colour chip with the team monogram (stream straps). */
export const Chip: React.FC<{ team: TeamLike | null | undefined }> = ({ team }) => {
  const bg = fillOf(team);
  const badge = useResolvedBadge(team);
  if (team && badge.kind === 'logo') {
    return (
      <span className="dd-chip" style={{ ['--dd-chip-team' as string]: bg }} {...badgeAttrs(badge)}>
        <BadgeImage badge={badge} />
      </span>
    );
  }
  return (
    <span className="dd-chip" style={{ background: bg, color: inkOn(bg) }}>
      <span>{team ? monogram(team.name) : '–'}</span>
    </span>
  );
};
