import React from 'react';
import type { Team } from '@/types/database.types';
import { markBadgeFailed, markBadgeLoaded, useResolvedBadge, type ResolvedBadge } from '../live/teamBadge';

type BadgeTeam = (Pick<Team, 'name'> & { logo_url?: string | null }) | null | undefined;

/**
 * Data attributes for the slot that holds a logo (`data-badge`, `data-badge-tone`,
 * `data-badge-shape`). `[data-badge]` switches off whatever crest shape the theme draws for a
 * monogram (owner rule: a logo is shown bare, never enclosed); the shape lets a slot give a wide
 * wordmark more width. Empty for a monogram.
 */
export function badgeAttrs(b: ResolvedBadge): Record<string, string> {
  if (b.kind !== 'logo') return {};
  return { 'data-badge': '', 'data-badge-tone': b.tone, 'data-badge-shape': b.aspect > 1.3 ? 'wide' : b.aspect < 0.77 ? 'tall' : 'square' };
}

/**
 * The bare <img> of a resolved badge: natural aspect ratio inside the slot's max width / height
 * (`--badge-max-w` / `--badge-max-h`, default the slot), never cropped, no plate. Reports load /
 * error to the store, so a broken logo falls back to the monogram everywhere.
 */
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
    data-tone={badge.tone}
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
 * The team's uploaded badge (bare), else `fallback`. Put `badgeAttrs` (via `useTeamBadge`) on the
 * element around it so the theme's crest shape is dropped while a logo shows.
 */
export const BadgeOr: React.FC<BadgeOrProps> = ({ team, fallback, className, style }) => {
  const b = useResolvedBadge(team);
  if (b.kind !== 'logo') return <>{fallback}</>;
  return <BadgeImage badge={b} className={className} style={style} />;
};

/** Resolved badge for a team (re-renders when it loads or fails). */
export const useTeamBadge = useResolvedBadge;

type Logo = Extract<ResolvedBadge, { kind: 'logo' }>;
export type SvgBox = readonly [x: number, y: number, w: number, h: number];

/**
 * viewBox for an SVG crest slot that shows a bare logo: the crest's own box, widened about its
 * centre for a wide wordmark (up to `maxWiden` times as wide) so callers that size the <svg> by
 * its height give the wordmark room instead of shrinking it to a sliver. Callers that fix both
 * width and height are unaffected (the root's preserveAspectRatio letterboxes).
 */
export function logoViewBox(box: SvgBox, aspect: number, maxWiden = 1.6): SvgBox {
  const [x, y, w, h] = box;
  const want = Math.min(Math.max(aspect || 1, w / h), (w / h) * maxWiden);
  const nw = h * want;
  if (nw <= w + 0.01) return box;
  return [x - (nw - w) / 2, y, nw, h];
}

/**
 * A bare logo as an SVG <image>: contained in its box (max width / height), never cropped.
 * `align` places it in the box: centred, start (left), or bottom (centred, resting on the box's
 * foot).
 */
export const SvgLogo: React.FC<{ badge: Logo; box: SvgBox; align?: 'center' | 'start' | 'bottom' }> = ({ badge, box, align = 'center' }) => (
  <image
    href={badge.src}
    x={box[0]}
    y={box[1]}
    width={box[2]}
    height={box[3]}
    preserveAspectRatio={align === 'start' ? 'xMinYMid meet' : align === 'bottom' ? 'xMidYMax meet' : 'xMidYMid meet'}
    className="tf-badge-svg"
    data-tone={badge.tone}
    onError={() => markBadgeFailed(badge.src)}
  />
);

/**
 * For themes whose crest is an <svg> (shields, roundels, paddles): the same element and sizing
 * (className / style), but only the logo inside it, no shape. `viewBox` is the crest's own.
 */
export const SvgLogoSlot = React.forwardRef<
  SVGSVGElement,
  { badge: Logo; viewBox: SvgBox; className?: string; style?: React.CSSProperties; maxWiden?: number; align?: 'center' | 'start' }
>(({ badge, viewBox, className, style, maxWiden, align }, ref) => {
  const vb = logoViewBox(viewBox, badge.aspect, maxWiden);
  return (
    <svg
      ref={ref}
      viewBox={vb.join(' ')}
      preserveAspectRatio={align === 'start' ? 'xMinYMid meet' : 'xMidYMid meet'}
      className={className}
      style={style}
      aria-hidden="true"
      {...badgeAttrs(badge)}
    >
      <SvgLogo badge={badge} box={vb} align={align} />
    </svg>
  );
});
SvgLogoSlot.displayName = 'SvgLogoSlot';
