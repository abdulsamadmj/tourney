/**
 * Lineup for the squad reveal: starters (players_on_field) on a pitch by line, the rest on the
 * bench. Pure, so it is unit tested (rounds/__tests__/formation.test.ts).
 */
import type { PlayerPosition } from '@/types/database.types';

export type Line = 'GK' | 'DEF' | 'MID' | 'FWD';
export const LINES: readonly Line[] = ['GK', 'DEF', 'MID', 'FWD'];

/** Pitch line of a position. ALL_ROUNDER (and unknown) count as MID. */
export function lineOf(pos: PlayerPosition | null | undefined): Line {
  if (pos === 'GK' || pos === 'DEF' || pos === 'FWD') return pos;
  return 'MID';
}

/** Target outfield shape for `n` outfield starters: DEF ≈ 40 %, FWD ≈ 20 % (at least 1), MID the rest. 6 → 2-3-1, 10 → 4-4-2. */
export function targetShape(n: number): Record<Exclude<Line, 'GK'>, number> {
  if (n <= 0) return { DEF: 0, MID: 0, FWD: 0 };
  const DEF = Math.round(n * 0.4);
  const FWD = Math.min(n - DEF, Math.max(1, Math.round(n * 0.2)));
  return { DEF, MID: n - DEF - FWD, FWD };
}

export interface Lineup<T> {
  /** Starters by line (GK has 0 or 1). */
  lines: Record<Line, T[]>;
  bench: T[];
  /** Outfield shape, e.g. "2-3-1" (empty lines left out). */
  formation: string;
  /** Reveal order: GK, defenders, midfielders, forwards, then the bench. */
  order: T[];
  /** Line of each item as placed (a spare keeper who has to play outfield is MID). */
  lineOfItem: Map<T, Line | 'BENCH'>;
}

/**
 * Pick the starters: one goalkeeper if there is one, then the outfield filled to the target shape
 * from each line; slots a line cannot fill go to the lines with spare players (MID, DEF, FWD
 * in turn), then to spare keepers. Input order is kept within a line (pass members sorted by
 * importance, e.g. captain first). Fewer players than `onField`: everyone starts.
 */
export function buildLineup<T>(items: readonly T[], positionOf: (t: T) => PlayerPosition | null | undefined, onField: number): Lineup<T> {
  const pools: Record<Line, T[]> = { GK: [], DEF: [], MID: [], FWD: [] };
  for (const it of items) pools[lineOf(positionOf(it))].push(it);
  const lines: Record<Line, T[]> = { GK: [], DEF: [], MID: [], FWD: [] };
  const lineOfItem = new Map<T, Line | 'BENCH'>();
  const slots = Math.max(0, Math.floor(onField));

  if (slots > 0 && pools.GK.length) lines.GK.push(pools.GK.shift() as T);
  const outfield = slots - lines.GK.length;
  const target = targetShape(outfield);
  for (const l of ['DEF', 'MID', 'FWD'] as const) {
    lines[l].push(...pools[l].splice(0, target[l]));
  }
  let left = outfield - lines.DEF.length - lines.MID.length - lines.FWD.length;
  // Fill gaps by balance: round-robin over lines that still have players.
  while (left > 0 && (pools.MID.length || pools.DEF.length || pools.FWD.length)) {
    for (const l of ['MID', 'DEF', 'FWD'] as const) {
      if (left > 0 && pools[l].length) {
        lines[l].push(pools[l].shift() as T);
        left--;
      }
    }
  }
  // Still short: spare keepers play outfield (shown in midfield).
  while (left > 0 && pools.GK.length) {
    const k = pools.GK.shift() as T;
    lines.MID.push(k);
    left--;
  }

  for (const l of LINES) for (const it of lines[l]) lineOfItem.set(it, l);
  const starters = new Set<T>(LINES.flatMap(l => lines[l]));
  const bench = items.filter(it => !starters.has(it));
  for (const it of bench) lineOfItem.set(it, 'BENCH');
  const formation = [lines.DEF.length, lines.MID.length, lines.FWD.length].filter(n => n > 0).join('-');
  return { lines, bench, formation, order: [...LINES.flatMap(l => lines[l]), ...bench], lineOfItem };
}
