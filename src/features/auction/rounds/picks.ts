/**
 * New-pick detection for the randomiser round (big screen). Pure, unit tested
 * (rounds/__tests__/picks.test.ts).
 */
import type { RandomiserPick, RandomiserRoundState } from '@/types/database.types';
import { stageNow } from '../live/stageClock';

/** Stable identity of a pick: the round's start plus its sequence number (a new round restarts seq). */
export const pickKey = (state: Pick<RandomiserRoundState, 'started_at'>, pick: Pick<RandomiserPick, 'seq'>): string =>
  `${state.started_at}#${pick.seq}`;

/** Picks older than this (by their `at`) when first seen are not animated (a tab waking up from sleep). */
export const STALE_PICK_MS = 2 * 60_000;

export interface PickDetection {
  /** Keys seen so far. */
  seen: Set<string>;
  /** Picks to animate, by seq ascending. */
  fresh: RandomiserPick[];
}

/**
 * Diff the round state against the keys seen so far. `seen === null` is the first loaded snapshot:
 * everything present is marked seen and nothing is fresh (a reload never replays). Picks older than
 * STALE_PICK_MS are marked seen without animating.
 */
export function detectNewPicks(seen: ReadonlySet<string> | null, state: RandomiserRoundState | null, now = stageNow()): PickDetection {
  const picks = state ? [...state.picks].sort((a, b) => a.seq - b.seq) : [];
  if (seen === null) return { seen: new Set(state ? picks.map(p => pickKey(state, p)) : []), fresh: [] };
  if (!state || !picks.length) return { seen: seen as Set<string>, fresh: [] };
  const next = new Set(seen);
  const fresh: RandomiserPick[] = [];
  for (const p of picks) {
    const k = pickKey(state, p);
    if (next.has(k)) continue;
    next.add(k);
    const at = Date.parse(p.at);
    if (Number.isFinite(at) && now - at > STALE_PICK_MS) continue;
    fresh.push(p);
  }
  return { seen: fresh.length || next.size !== seen.size ? next : (seen as Set<string>), fresh };
}
