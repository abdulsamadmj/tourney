import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuctionPlayer, Player, Team } from '@/types/database.types';
import type { LiveAuctionState } from '../live/types';

/** One player placed in a team by the randomiser (free, no bids). */
export interface RandomAllocation {
  /** Stable identity of this allocation: the row id plus when it was allocated (a re-run is new). */
  key: string;
  auctionPlayer: AuctionPlayer;
  player: Player | null;
  teamId: string;
  /** auctioned_at as epoch ms (0 when missing). */
  at: number;
}

/** Pacing of a reveal run (ms). */
export interface RevealTimings {
  intro: number;
  perPlayer: number;
  summary: number;
}

/** Above this many players a run plays faster. */
export const FAST_RUN_THRESHOLD = 10;

/** ~4.5 s per player; more than 10 queued → ~3 s each. Intro 2.6 s, summary 6 s. */
export function revealTimings(count: number): RevealTimings {
  return {
    intro: 2600,
    perPlayer: count > FAST_RUN_THRESHOLD ? 3000 : 4500,
    summary: 6000,
  };
}

const toMs = (iso: string | null | undefined): number => {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

export function allocationKey(ap: Pick<AuctionPlayer, 'id' | 'auctioned_at'>): string {
  return `${ap.id}@${ap.auctioned_at ?? ''}`;
}

export function isRandomAllocation(ap: AuctionPlayer): boolean {
  return ap.allocation === 'random' && ap.status === 'sold' && Boolean(ap.winning_team_id);
}

/** Order for a reveal: auctioned_at ascending, then order_index, then id (stable). */
export function compareAllocations(a: RandomAllocation, b: RandomAllocation): number {
  return (
    a.at - b.at ||
    (a.auctionPlayer.order_index ?? 0) - (b.auctionPlayer.order_index ?? 0) ||
    a.auctionPlayer.id.localeCompare(b.auctionPlayer.id)
  );
}

/** Every random allocation in the rows, in reveal order. */
export function randomAllocationsOf(rows: readonly AuctionPlayer[]): RandomAllocation[] {
  return rows
    .filter(isRandomAllocation)
    .map(ap => ({
      key: allocationKey(ap),
      auctionPlayer: ap,
      player: ap.player ?? null,
      teamId: ap.winning_team_id as string,
      at: toMs(ap.auctioned_at),
    }))
    .sort(compareAllocations);
}

export interface DetectResult {
  /** Keys seen so far (including this snapshot). */
  seen: Set<string>;
  /** Allocations not seen before, in reveal order. */
  fresh: RandomAllocation[];
}

/**
 * Diff a snapshot against the keys seen so far. `seen === null` means "first loaded snapshot":
 * everything present is marked seen and nothing is fresh (no replay on page load / reload).
 */
export function detectNewAllocations(seen: ReadonlySet<string> | null, rows: readonly AuctionPlayer[]): DetectResult {
  const all = randomAllocationsOf(rows);
  if (seen === null) return { seen: new Set(all.map(a => a.key)), fresh: [] };
  const next = new Set(seen);
  const fresh: RandomAllocation[] = [];
  for (const a of all) {
    if (next.has(a.key)) continue;
    next.add(a.key);
    fresh.push(a);
  }
  return { seen: next, fresh };
}

/** Append fresh allocations to a queue (dropping duplicates), keeping reveal order of the new ones after the old. */
export function enqueue(queue: readonly RandomAllocation[], fresh: readonly RandomAllocation[]): RandomAllocation[] {
  if (!fresh.length) return queue as RandomAllocation[];
  const have = new Set(queue.map(a => a.key));
  const add = fresh.filter(a => !have.has(a.key));
  return add.length ? [...queue, ...add] : (queue as RandomAllocation[]);
}

/* ------------------------------------------------------------------ squad board */

export interface BoardTeam {
  team: Team;
  /** Squad slots (max squad size, or more if the team is already over it). */
  slots: number;
  /** Filled slots as the screen should show them right now. */
  filled: number;
}

/**
 * Squad counts as of "now" in the reveal. The snapshot's `members` already include every
 * randomised player, so allocations that are still pending (queued, not yet revealed) are
 * subtracted, but only when the member row is really there (never double counted, never
 * negative). An allocation that is revealed but whose member row has not arrived yet is added.
 */
export function boardCounts(
  teams: readonly Team[],
  maxSquad: number,
  pending: readonly RandomAllocation[],
  revealed: readonly RandomAllocation[] = []
): BoardTeam[] {
  return teams.map(team => {
    const memberIds = new Set((team.members ?? []).map(m => m.player_id));
    let filled = memberIds.size;
    for (const a of pending) if (a.teamId === team.id && memberIds.has(a.auctionPlayer.player_id)) filled--;
    for (const a of revealed) if (a.teamId === team.id && !memberIds.has(a.auctionPlayer.player_id)) filled++;
    filled = Math.max(0, filled);
    return { team, slots: Math.max(maxSquad, filled), filled };
  });
}

/** Open spots across the board. */
export function openSpots(board: readonly BoardTeam[]): number {
  return board.reduce((n, b) => n + Math.max(0, b.slots - b.filled), 0);
}

/* ------------------------------------------------------------------ hook */

export interface RandomiserReveals {
  /** Allocations waiting to be (or being) revealed, in order. */
  queue: RandomAllocation[];
  /** Remove these keys from the queue (the overlay calls it when a run has played). */
  dismiss: (keys: readonly string[]) => void;
}

/**
 * Watches the live snapshot for NEW random allocations. The first loaded snapshot only marks
 * what is there as seen; afterwards each unseen allocation is queued (auctioned_at ascending).
 */
export function useRandomiserReveals(live: Pick<LiveAuctionState, 'loading' | 'auctionPlayers'>): RandomiserReveals {
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<RandomAllocation[]>([]);
  const { loading, auctionPlayers } = live;

  useEffect(() => {
    if (loading) return;
    const { seen: next, fresh } = detectNewAllocations(seen.current, auctionPlayers);
    seen.current = next;
    if (fresh.length) setQueue(q => enqueue(q, fresh));
  }, [loading, auctionPlayers]);

  const dismiss = useCallback((keys: readonly string[]) => {
    if (!keys.length) return;
    const drop = new Set(keys);
    setQueue(q => q.filter(a => !drop.has(a.key)));
  }, []);

  return { queue, dismiss };
}
