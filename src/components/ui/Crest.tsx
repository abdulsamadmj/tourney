import React, { useEffect, useState } from 'react';
import type { Team } from '@/types/database.types';
import { monogram, relativeLuminance } from '@/features/auction/live/teamIdentity';
import { useTheme } from '@/theme/ThemeProvider';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'>;

export interface CrestProps {
  /** Team to draw. Alternatively pass `name` / `primary` / `secondary`. */
  team?: Partial<TeamLike> | null;
  name?: string | null;
  primary?: string | null;
  secondary?: string | null;
  /** Edge length in px (default 32). */
  size?: number;
  className?: string;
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

/** Team monogram crest (`tf-crest`). Flat team colours, readable ink, no stock logo. */
export const Crest: React.FC<CrestProps> = ({ team, name, primary, secondary, size = 32, className = '', title }) => {
  const label = name ?? team?.name ?? '';
  const { fill, ink, edge } = useCrestColors(primary ?? team?.primary_color, secondary ?? team?.secondary_color);
  const style = {
    '--crest-size': `${size}px`,
    ...(fill ? { '--crest-fill': fill, '--crest-ink': ink } : {}),
    ...(edge ? { '--crest-edge': edge } : {}),
  } as React.CSSProperties;
  const empty = !label || /^tbd$/i.test(label.trim());
  return (
    <span
      className={`tf-crest ${className}`}
      style={style}
      title={title ?? (label || undefined)}
      aria-hidden={!title}
      data-empty={empty ? '' : undefined}
      data-small={size < 40 ? '' : undefined}
    >
      {empty ? '' : monogram(label)}
    </span>
  );
};
