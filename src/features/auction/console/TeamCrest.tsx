import React from 'react';
import type { Team } from '@/types/database.types';
import { monogram, readableInk, teamFill } from '../live';
import { useThemeInk } from './useThemeInk';

export interface TeamCrestProps {
  team: Pick<Team, 'name' | 'primary_color' | 'secondary_color'> | null | undefined;
  /** Edge length in px. */
  size?: number;
  className?: string;
}

/**
 * Flat monogram crest (spec 0.2): team fill, readable ink, primary kept as a 4px edge when the
 * fill falls back to the secondary colour.
 */
export const TeamCrest: React.FC<TeamCrestProps> = ({ team, size = 32, className = '' }) => {
  const { bg, darkInk } = useThemeInk();
  if (!team) {
    return (
      <span
        className={`tf-crest text-muted ${className}`}
        style={{ ['--crest-size' as string]: `${size}px` } as React.CSSProperties}
        aria-hidden
      >
        --
      </span>
    );
  }
  const fill = teamFill(team, bg);
  const edge = fill !== team.primary_color;
  return (
    <span
      className={`tf-crest ${className}`}
      style={
        {
          '--crest-size': `${size}px`,
          '--crest-fill': fill,
          '--crest-ink': readableInk(fill, darkInk),
          '--crest-edge': edge ? team.primary_color : 'transparent',
        } as React.CSSProperties
      }
      title={team.name}
      aria-hidden
    >
      {monogram(team.name)}
    </span>
  );
};

/** Team colour + matching ink for full-width fills (e.g. the captain's "you lead" strip). */
export function useTeamPaint(team: Pick<Team, 'primary_color' | 'secondary_color'> | null | undefined) {
  const { bg, darkInk } = useThemeInk();
  if (!team) return null;
  const fill = teamFill(team, bg);
  return { fill, ink: readableInk(fill, darkInk), edge: team.primary_color };
}
