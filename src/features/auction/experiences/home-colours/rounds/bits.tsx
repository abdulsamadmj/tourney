import type React from 'react';
import type { Team } from '@/types/database.types';
import { fillOf, inkOn } from '../shared';

export interface ScarfPaint {
  fill: string;
  second: string;
  ink: string;
  style: React.CSSProperties;
}

/** The team's colours as flat, full-strength paint: fill, second colour and ink on the fill. */
export function scarfVars(team: Pick<Team, 'name' | 'primary_color' | 'secondary_color'> | null | undefined): ScarfPaint {
  const fill = fillOf(team) ?? '#32312F';
  const ink = inkOn(fill);
  const sec = team?.secondary_color && team.secondary_color.toLowerCase() !== fill.toLowerCase() ? team.secondary_color : team?.primary_color ?? '#FFFFFF';
  const second = sec.toLowerCase() === fill.toLowerCase() ? '#FFFFFF' : sec;
  return { fill, second, ink, style: { '--team': fill, '--team-2': second, '--team-ink': ink } as React.CSSProperties };
}

/** The 12-step LED chase (theme atom), or a 150ms fade with reduced motion. */
export function chase(reduced: boolean, ms: number, delay = 0, steps = 12, dir: 'x' | 'down' | 'up' = 'x'): { className: string; style?: React.CSSProperties } {
  if (reduced) return { className: 'hcr-fade' };
  return {
    className: `hcr-chase hcr-chase-${dir}`,
    style: { '--chase-dur': `${ms}ms`, '--chase-delay': `${delay}ms`, '--chase-steps': steps } as React.CSSProperties,
  };
}
