import React, { useEffect, useState } from 'react';
import { asTeam, type TeamLike } from '@/features/tournament/live/visuals/shared';
import { boardName } from '../Flap';
import { Crest, fillOf, teamInk } from '../parts';
import { useTeamBadge } from '../../../console/TeamBadge';
import { clockText } from '../rounds/util';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

export const DARK = '#0C0B09';

/** Board name of a dashboard team (no FC / United), at most `max` characters. */
export const nameOf = (t: TeamLike | null | undefined, max = 16) => boardName(t?.name ?? '').slice(0, max);

/** Team tile colours for a landed name (fill + readable ink). */
export function paintOfTeam(t: TeamLike): { fill: string; ink: string } {
  const team = asTeam(t);
  return { fill: fillOf(team), ink: teamInk(team) };
}

/**
 * A dashboard team's crest at `size` px: the bare club logo (max width / height only), else the
 * theme's monogram tile. `anchor` marks it as the draw flight's landing spot (`data-slot-crest`).
 */
export const TCrest: React.FC<{
  team: TeamLike | null | undefined;
  size: number;
  anchor?: boolean;
  /** Keep a wide wordmark inside the `size` square (the hero crests); rows let it run wider. */
  box?: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ team, size, anchor, box, className, style }) => {
  const badge = useTeamBadge(team ?? null);
  const wide = box && badge.kind === 'logo' && badge.aspect > 1.3;
  return (
    <span
      className={`sft-crest ${className ?? ''}`}
      style={{ fontSize: wide ? Math.round(size / 1.45) : size, minWidth: size, height: size, ...style }}
      data-slot-crest={anchor ? '' : undefined}
      data-empty={team ? undefined : ''}
    >
      {team && <Crest team={asTeam(team)} />}
    </span>
  );
};

/** Board names of several teams, the longest, clamped to [min, max] tiles. */
export function nameTiles(teams: (TeamLike | null | undefined)[], min = 8, max = 16): number {
  let n = min;
  for (const t of teams) if (t) n = Math.max(n, nameOf(t, max).length);
  return Math.min(max, n);
}

/** Split a board name over two rows when longer than `max` (phone): at the most balanced space. */
export function splitRows(name: string, max: number): string[] {
  if (name.length <= max || !name.includes(' ')) return [name];
  let cut = -1;
  let worst = Infinity;
  for (let i = 0; i < name.length; i++) {
    if (name[i] !== ' ') continue;
    const longer = Math.max(i, name.length - i - 1);
    if (longer < worst) {
      worst = longer;
      cut = i;
    }
  }
  return [name.slice(0, cut), name.slice(cut + 1)];
}

/** The station clock, HH:MM, ticking on the minute. */
export function useStationClock(): string {
  const [now, setNow] = useState(() => clockText(new Date()));
  useEffect(() => {
    let id = 0;
    const arm = () => {
      const d = new Date();
      id = stageTimeout(
        () => {
          setNow(clockText(new Date()));
          arm();
        },
        60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 30,
      );
    };
    arm();
    return () => stageClearTimeout(id);
  }, []);
  return now;
}

export const two = (n: number) => String(Math.max(0, n)).padStart(2, '0');
