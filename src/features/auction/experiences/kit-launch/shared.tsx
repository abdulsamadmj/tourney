import React, { useEffect, useState } from 'react';
import type { Team } from '@/types/database.types';
import type { AuctionEvent, BidEvent } from '../types';
import { monogram, relativeLuminance, teamFill, useResolvedBadge } from '../../live';
import { BadgeImage, badgeAttrs } from '../../console/TeamBadge';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/** Studio white and ink (token values, used only for luminance maths on team colours). */
export const KL_BG = '#EFF4F5';
export const KL_INK = '#0D0E16';

/** Base duration (seed `19`) and the punch scale. */
export const DUR = 0.19;
export const PUNCH = 1.22;
export const EASE = [0.2, 0.8, 0.2, 1] as const;
export const EASE_IN = [0.6, 0, 0.8, 0.2] as const;

/** Shutter clip states (opens from the horizontal centre line). */
export const SHUT = 'inset(50% 0% 50% 0%)';
export const OPEN = 'inset(0% 0% 0% 0%)';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Flat team fill on studio white (secondary when the primary would vanish). */
export function fillOf(team: TeamLike | null | undefined): string {
  if (!team) return 'var(--surface-2)';
  return teamFill(team, KL_BG) || team.primary_color || 'var(--surface-2)';
}

/**
 * Ink on a team fill. Ink on anything mid-bright (emerald, cyan, amber, orange), white only on
 * deep fills (red, violet). Stricter than readableInk's 0.42 cut-off, which puts white on
 * emerald and cyan at about 2.5:1.
 */
export function inkOn(hex: string | null | undefined): string {
  if (!hex || hex.startsWith('var(')) return 'var(--ink)';
  return relativeLuminance(hex) > 0.25 ? KL_INK : '#FFFFFF';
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

const POS: Record<string, string> = {
  GK: 'Goalkeeper',
  DEF: 'Defender',
  MID: 'Midfielder',
  FWD: 'Forward',
  ALL_ROUNDER: 'All-rounder',
};
export const posLabel = (p: string | null | undefined) =>
  p ? POS[p] ?? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase().replace(/_/g, ' ') : '';

export const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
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

/** True once `ms` has passed since `key` last changed. */
export function useElapsed(ms: number, key: unknown): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    const t = stageTimeout(() => setDone(true), ms);
    return () => stageClearTimeout(t);
  }, [ms, key]);
  return done;
}

/** Latest bid event for the player and the length of its rapid chain (gaps < 2000ms). */
export function bidChain(events: AuctionEvent[], playerId: string | null): { last: BidEvent | null; chain: number } {
  let last: BidEvent | null = null;
  let chain = 0;
  let prevAt = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'nominated' || e.type === 'sold' || e.type === 'unsold') {
      if (last) break;
      continue;
    }
    if (e.type !== 'bid') continue;
    if (playerId && e.player && e.player.id !== playerId) break;
    if (!last) {
      last = e;
      chain = 1;
      prevAt = e.at;
      continue;
    }
    if (prevAt - e.at < 2000) {
      chain++;
      prevAt = e.at;
    } else break;
  }
  return { last, chain };
}

/**
 * Crest: a square block of the team's fill with the monogram in 800, and a thin secondary bar
 * along its bottom. Size it with the `--s` custom property (any length).
 */
export const Crest: React.FC<{
  team: TeamLike | null | undefined;
  size?: string;
  className?: string;
  style?: React.CSSProperties;
  /** The crest sits on its own team colour: draw it in the secondary colour (or ink) instead. */
  onFill?: boolean;
}> = ({ team, size, className = '', style, onFill }) => {
  const primary = fillOf(team);
  const alt = team?.secondary_color && team.secondary_color !== primary ? team.secondary_color : KL_INK;
  const fill = onFill ? alt : primary;
  const edge = !onFill && team && fill !== team.primary_color ? team.primary_color : null;
  const bar = onFill ? null : team?.secondary_color && team.secondary_color !== fill ? team.secondary_color : null;
  const badge = useResolvedBadge(team);
  if (team && badge.kind === 'logo') {
    // Club badge: the block becomes a neutral plate framed in the team colour (the secondary when
    // the crest sits on its own team fill), the secondary bar kept along the bottom.
    const frame = onFill ? alt : primary;
    const under = onFill ? null : bar ?? (team.secondary_color !== frame ? team.secondary_color : null);
    return (
      <span
        className={`kl-crest ${className}`}
        style={{ ...(size ? { ['--s' as string]: size } : null), ['--kl-crest-frame' as string]: frame, ...style }}
        aria-hidden="true"
        {...badgeAttrs(badge)}
      >
        <BadgeImage badge={badge} />
        {under && <i className="kl-crest-bar" style={{ background: under }} />}
      </span>
    );
  }
  return (
    <span
      className={`kl-crest ${className}`}
      style={{
        ...(size ? { ['--s' as string]: size } : null),
        background: fill,
        color: team ? inkOn(fill) : 'var(--muted)',
        boxShadow: edge ? `inset 0 0 0 3px ${edge}` : undefined,
        ...style,
      }}
      aria-hidden="true"
    >
      <span className="kl-crest-mono">{team ? monogram(team.name) : ''}</span>
      {bar && <i className="kl-crest-bar" style={{ background: bar }} />}
    </span>
  );
};
