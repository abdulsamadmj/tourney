import React, { useEffect, useState } from 'react';
import type { Team } from '@/types/database.types';
import { monogram, relativeLuminance } from '@/features/auction/live/teamIdentity';
import { badgeUrl, preloadBadge, useResolvedBadge } from '@/features/auction/live/teamBadge';
import { BadgeImage } from '@/features/auction/console/TeamBadge';
import { useTheme } from '@/theme/ThemeProvider';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

export interface CrestProps {
  /** Team to draw. Alternatively pass `name` / `primary` / `secondary` / `logo`. */
  team?: Partial<TeamLike> | null;
  name?: string | null;
  primary?: string | null;
  secondary?: string | null;
  /** Club badge URL (default `team.logo_url`). Pass `null` to force the monogram. */
  logo?: string | null;
  /**
   * Box edge: px, or any CSS length (e.g. `var(--x)` set by a responsive parent). Default 32.
   * The box is reserved before the badge loads, so a logo never shifts the layout.
   */
  size?: number | string;
  className?: string;
  /** Accessible name, for a crest that stands in for a team name that is not shown. */
  title?: string;
}

/**
 * Text colour to put on a team-colour fill. Dark ink from luminance 0.2 up (the spec's 0.42 leaves
 * white on mid greens, oranges and reds at 2.5 to 3.8:1); white below that.
 */
export function inkOn(hex: string | null | undefined, darkInk = '#0A0A0A'): string {
  return relativeLuminance(hex) > 0.2 ? darkInk : '#FFFFFF';
}

const bgCache: Record<string, string> = {};

/** Current theme's `--bg` as written in its theme.css (re-read when the theme changes). */
export function useThemeBg(): string | null {
  const { themeId } = useTheme();
  const [bg, setBg] = useState<string | null>(() => bgCache[themeId] ?? null);
  useEffect(() => {
    if (!bgCache[themeId]) {
      bgCache[themeId] = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    }
    setBg(bgCache[themeId]);
  }, [themeId]);
  return bg;
}

/**
 * Fill, ink and edge for a team on the current theme (spec 0.2): flat primary fill,
 * secondary as the edge; if primary sits within 12% luminance of --bg, swap them.
 */
export function useCrestColors(primary?: string | null, secondary?: string | null) {
  const bg = useThemeBg();
  if (!primary) return { fill: undefined, ink: undefined, edge: undefined };
  const close = bg != null && Math.abs(relativeLuminance(primary) - relativeLuminance(bg)) < 0.12;
  const fill = close && secondary ? secondary : primary;
  const edge = close ? primary : secondary ?? undefined;
  return { fill, ink: inkOn(fill), edge };
}

/**
 * Club crest (`tf-crest`): the club's uploaded badge (logo_url) shown bare inside the crest's
 * square (max width / height, natural aspect ratio, never cropped; no plate, ring or shape: owner
 * rule), else the monogram crest (flat team colours, readable ink). A badge that is missing or fails
 * to load falls back to the monogram (the shared badge store, so every crest of that URL at once).
 * The image is decorative (`alt=""`): it sits next to the visible team name. With `title` (no
 * visible name) the crest is exposed as an image named by the title.
 */
export const Crest: React.FC<CrestProps> = ({ team, name, primary, secondary, logo, size = 32, className = '', title }) => {
  const label = name ?? team?.name ?? '';
  const { fill, ink, edge } = useCrestColors(primary ?? team?.primary_color, secondary ?? team?.secondary_color);
  const url = badgeUrl({ logo_url: logo === undefined ? team?.logo_url : logo });
  const badge = useResolvedBadge(url ? { name: label, logo_url: url } : null);
  // Warm the badge (tone check for the contrast hairline; a broken URL falls back everywhere).
  useEffect(() => {
    if (url) void preloadBadge(url);
  }, [url]);
  const box = typeof size === 'number' ? `${size}px` : size;
  // A responsive (string) size is used for row-scale crests: treat it as small.
  const small = typeof size === 'number' ? size < 40 : true;
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true };
  if (url && badge.kind === 'logo') {
    // No data-badge-shape: the square box stays reserved (a wide wordmark is contained in it
    // rather than widening the slot once its aspect ratio is known).
    return (
      <span
        className={`tf-crest ${className}`}
        // A wide wordmark may spill a little past the square (overflow, not layout) so it is not a sliver.
        style={{ '--crest-size': box, '--badge-max-w': '130%' } as React.CSSProperties}
        title={title ?? (label || undefined)}
        data-badge=""
        data-badge-tone={badge.tone}
        data-small={small ? '' : undefined}
        {...a11y}
      >
        <BadgeImage badge={badge} />
      </span>
    );
  }
  const style = {
    '--crest-size': box,
    ...(fill ? { '--crest-fill': fill, '--crest-ink': ink } : {}),
    ...(edge ? { '--crest-edge': edge } : {}),
  } as React.CSSProperties;
  const empty = !label || /^tbd$/i.test(label.trim());
  return (
    <span
      className={`tf-crest ${className}`}
      style={style}
      title={title ?? (label || undefined)}
      data-empty={empty ? '' : undefined}
      data-small={small ? '' : undefined}
      {...a11y}
    >
      {empty ? '' : monogram(label)}
    </span>
  );
};
