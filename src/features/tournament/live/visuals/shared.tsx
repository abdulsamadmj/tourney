import React, { useEffect, useRef, useState } from 'react';
import type { Team } from '@/types/database.types';
import type { DrawVisualProps } from '@/lib/tournament/format/contract';
import { TeamCrest } from '@/features/auction/console/TeamCrest';

export type TeamLike = DrawVisualProps['teamsById'][string];
export type TeamsById = DrawVisualProps['teamsById'];

/**
 * A dashboard team as the app's Team shape for the shared crest components (TeamCrest, ShowCrest,
 * paintOf): missing colours fall back to a neutral fill and white.
 */
export function asTeam(t: TeamLike): Team {
  return {
    id: t.id,
    name: t.name,
    logo_url: t.logo_url ?? null,
    primary_color: t.primary_color || '#4B5563',
    secondary_color: t.secondary_color || '#FFFFFF',
  } as Team;
}

/** The team's crest: its logo bare (max width / height only), else the monogram. */
export const Crest: React.FC<{ team: TeamLike | null | undefined; size: number; className?: string }> = ({ team, size, className }) => (
  <TeamCrest team={team ? asTeam(team) : null} size={size} className={className} />
);

/**
 * A crest in a fixed-width slot (room for a wide wordmark, 1.6 x the size), centred, so the names
 * beside crests line up in a list whatever each logo's shape. Empty (no box) for a team not known
 * yet. Extra props (e.g. `data-slot-crest`) go on the slot.
 */
export const CrestSlot: React.FC<{ team: TeamLike | null | undefined; size: number; className?: string } & Record<`data-${string}`, string | undefined>> = ({
  team,
  size,
  className = '',
  ...rest
}) => (
  <span className={`tv-crest-slot ${className}`} style={{ width: Math.round(size * 1.6), height: size }} aria-hidden={team ? undefined : true} {...rest}>
    {team ? <Crest team={team} size={size} /> : null}
  </span>
);

/**
 * Keys whose value just became non-null (a slot filled, a team placed), for a short "arrived" pop.
 * The first render marks nothing (a reload never pops the whole board).
 */
export function useFreshKeys(values: Record<string, string | null | undefined>, ms = 1100): Set<string> {
  const prev = useRef<Record<string, string | null | undefined> | null>(null);
  const timers = useRef<number[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const sig = JSON.stringify(values);
  useEffect(() => {
    const before = prev.current;
    prev.current = values;
    if (!before) return;
    const add = Object.keys(values).filter(k => values[k] && values[k] !== before[k]);
    if (!add.length) return;
    setFresh(s => new Set([...s, ...add]));
    // Each pop clears itself (a later change never cancels an earlier one's timer).
    timers.current.push(window.setTimeout(() => setFresh(s => new Set([...s].filter(k => !add.includes(k)))), ms));
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => timers.current.forEach(t => window.clearTimeout(t)), []);
  return fresh;
}

/** Board root attributes (`data-tournament-board`: the draw reveal's hit shakes it). */
export const boardAttrs = (variant: 'stage' | 'phone', kind: string) => ({
  'data-tournament-board': kind,
  'data-variant': variant,
});
