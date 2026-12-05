import React, { useEffect, useState } from 'react';
import type { Player, PlayerPosition, Team } from '@/types/database.types';
import { readableInk, relativeLuminance, teamFill } from '../live/teamIdentity';
import { useThemeInk } from '../console/useThemeInk';
import { BadgeImage, badgeAttrs } from '../console/TeamBadge';
import { useResolvedBadge } from '../live/teamBadge';
import { stageLayoutOf, type StageLayout } from '../live/useStageSize';

export const POS_SHORT: Record<PlayerPosition, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
export const POS_WORD: Record<PlayerPosition, string> = {
  GK: 'Goalkeeper',
  DEF: 'Defender',
  MID: 'Midfielder',
  FWD: 'Forward',
  ALL_ROUNDER: 'All-rounder',
};

export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? 'Player' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

/** Deterministic 0..1 noise (particles look random but are stable between renders). */
export const rand = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export interface TeamPaint {
  fill: string;
  second: string;
  ink: string;
}

/** Team colours placed on the (dark) show stage. */
export function paintOf(team: Pick<Team, 'primary_color' | 'secondary_color'> | null | undefined, darkInk: string): TeamPaint {
  if (!team) return { fill: '#3a3a3a', second: '#bbbbbb', ink: '#ffffff' };
  const fill = teamFill(team, darkInk);
  let second = fill === team.primary_color ? team.secondary_color || '#ffffff' : team.primary_color;
  // A second colour lost on the dark stage (e.g. navy on night blue) reads as white instead.
  if (Math.abs(relativeLuminance(second) - relativeLuminance(darkInk)) < 0.08) second = '#ffffff';
  return { fill, second, ink: readableInk(fill, darkInk) };
}

function cssVar(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** The show stage: the darker and lighter of the theme's bg / ink (light themes get an ink-dark stage). */
export function useShowInk(): { dark: string; light: string; bg: string } {
  const { bg, darkInk } = useThemeInk();
  const light = darkInk === bg ? cssVar('--ink', '#ffffff') : bg;
  return { dark: darkInk, light: /^#/.test(light) ? light : '#ffffff', bg };
}

/** Viewport size (re-renders on resize). */
export function useViewport(): { w: number; h: number } {
  const read = () => ({ w: typeof window === 'undefined' ? 1920 : window.innerWidth, h: typeof window === 'undefined' ? 1080 : window.innerHeight });
  const [vp, setVp] = useState(read);
  useEffect(() => {
    const on = () => setVp(read());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

export interface SquadsGrid {
  /** 'desk' keeps the theme's big-screen grid untouched. */
  layout: StageLayout;
  cols: number;
  rows: number;
  /**
   * The board scrolls vertically instead of fitting every squad on one screen (phones): rows get
   * a readable fixed height and the grid its natural height.
   */
  scroll: boolean;
}

/**
 * Columns of a final squads board for the screen it is on. Landscape big screens keep the
 * theme's own columns (`deskCols`); a portrait phone gets one column (two from 600 px wide) and
 * scrolls; a portrait big screen (tablet, portrait TV) two columns that fit; a landscape phone
 * three columns and scrolls.
 */
export function squadsGridOf(n: number, vw: number, vh: number, deskCols: number): SquadsGrid {
  const teams = Math.max(1, n);
  const layout = stageLayoutOf(vw, vh);
  if (layout === 'desk') return { layout, cols: deskCols, rows: Math.max(1, Math.ceil(n / deskCols)), scroll: false };
  let cols = Math.max(1, deskCols);
  let scroll = false;
  if (layout === 'portrait') {
    cols = vw < 600 ? 1 : 2;
    scroll = vw < 700;
  } else if (layout === 'short') {
    cols = Math.min(3, cols);
    scroll = true;
  }
  cols = Math.min(cols, teams);
  return { layout, cols, rows: Math.ceil(teams / cols), scroll };
}

/** Crest for the show: the club badge bare in the crest's box, else the monogram plate in team colours. */
export const ShowCrest: React.FC<{ team: Team; paint: TeamPaint; className?: string; monogram: string }> = ({ team, paint, className = '', monogram }) => {
  const badge = useResolvedBadge(team);
  return (
    <div
      className={`rd-crest ${className}`}
      style={{ '--c-fill': paint.fill, '--c-edge': paint.second, '--c-ink': paint.ink } as React.CSSProperties}
      aria-hidden
      {...badgeAttrs(badge)}
    >
      {badge.kind === 'logo' ? <BadgeImage badge={badge} /> : <span>{monogram}</span>}
    </div>
  );
};

export type PlayerLike = Player | null | undefined;
