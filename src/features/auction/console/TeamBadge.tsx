import React from 'react';
import type { Team } from '@/types/database.types';
import { markBadgeFailed, markBadgeLoaded, useResolvedBadge, type ResolvedBadge } from '../live/teamBadge';

type BadgeTeam = (Pick<Team, 'name'> & { logo_url?: string | null }) | null | undefined;

/**
 * Data attributes for an element that holds a badge (`data-badge`, `data-badge-tone`,
 * `data-badge-shape`), so theme CSS can switch a crest shape to its badge plate. Empty for a
 * monogram.
 */
export function badgeAttrs(b: ResolvedBadge): Record<string, string> {
  if (b.kind !== 'logo') return {};
  return { 'data-badge': '', 'data-badge-tone': b.tone, 'data-badge-shape': b.aspect > 1.3 ? 'wide' : b.aspect < 0.77 ? 'tall' : 'square' };
}

/** Just the <img> of a resolved badge (object-fit: contain), reporting load / error to the store. */
export const BadgeImage: React.FC<{ badge: Extract<ResolvedBadge, { kind: 'logo' }>; className?: string; style?: React.CSSProperties }> = ({
  badge,
  className = '',
  style,
}) => (
  <img
    className={`tf-badge-img ${className}`}
    src={badge.src}
    alt=""
    draggable={false}
    decoding="async"
    style={style}
    onLoad={e => {
      const img = e.currentTarget;
      markBadgeLoaded(badge.src, img.naturalWidth && img.naturalHeight ? { aspect: img.naturalWidth / img.naturalHeight } : {});
    }}
    onError={() => markBadgeFailed(badge.src)}
  />
);

export interface BadgeOrProps {
  team: BadgeTeam;
  /** What to draw without a badge (or when it fails): the theme's monogram / crest content. */
  fallback: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * The team's uploaded badge, else `fallback`. Drop it inside a theme's own crest shape: the shape
 * keeps its frame, only its content changes. Pair with `useTeamBadge` + `badgeAttrs` on the shape
 * to switch its fill to a plate.
 */
export const BadgeOr: React.FC<BadgeOrProps> = ({ team, fallback, className, style }) => {
  const b = useResolvedBadge(team);
  if (b.kind !== 'logo') return <>{fallback}</>;
  return <BadgeImage badge={b} className={className} style={style} />;
};

/** Resolved badge for a team (re-renders when it loads or fails). */
export const useTeamBadge = useResolvedBadge;
