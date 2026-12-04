/**
 * Randomiser round and squad reveal: the pure rules shared by the Worker (AuctionRoom) and the
 * offline demo store (docs/design/ROUNDS_AND_REVEAL.md, section 2). No I/O here: callers load
 * squad sizes and the unsold pool, call these, then write.
 */
import type { AuctionPhase, RandomiserPick, RandomiserRoundState, SquadRevealState } from '../../types/database.types';
import { fairIndex } from '../fairRandom';
import { fairShuffle } from './randomiser';

/** Members per team id. Teams missing from the map count as empty. */
export type SquadCounts = Readonly<Record<string, number>>;

export const hasOpenSlot = (counts: SquadCounts, teamId: string, maxSquad: number): boolean => (counts[teamId] ?? 0) < maxSquad;

/**
 * Turn order for a new round: the teams with open slots, fewest members first; teams with the same
 * number of members are in fair random order (fairShuffle, then a stable sort by size).
 */
export function roundOrder(
  teams: readonly { id: string; members: number }[],
  maxSquad: number,
  index: (n: number) => number = fairIndex,
): string[] {
  return fairShuffle(teams.filter(t => t.members < maxSquad), index)
    .sort((a, b) => a.members - b.members)
    .map(t => t.id);
}

/**
 * The next turn after `turn`: the next team in `order` (cyclic) that still has an open slot.
 * Passing the end of `order` starts a new lap (`round` + 1); a team that is the only one left with
 * slots gets the turn again on the next lap. null when no team in `order` has an open slot.
 */
export function nextTurn(
  order: readonly string[],
  counts: SquadCounts,
  maxSquad: number,
  turn: number,
  round: number,
): { turn: number; round: number } | null {
  const n = order.length;
  for (let step = 1; step <= n; step++) {
    const i = turn + step;
    const idx = i % n;
    if (hasOpenSlot(counts, order[idx], maxSquad)) return { turn: idx, round: round + Math.floor(i / n) };
  }
  return null;
}

/** The first turn of a round: order[0] if it has an open slot, else the next one that has. */
export function firstTurn(order: readonly string[], counts: SquadCounts, maxSquad: number): { turn: number; round: number } | null {
  if (!order.length) return null;
  if (hasOpenSlot(counts, order[0], maxSquad)) return { turn: 0, round: 1 };
  const next = nextTurn(order, counts, maxSquad, 0, 1);
  // Wrapping back to 0 here would mean order[0] has a slot, which it does not: no turn at all.
  return next && next.turn !== 0 ? { turn: next.turn, round: 1 } : null;
}

/** A new randomiser round (phase_state). `done` already when nobody can take a turn. */
export function startRound(order: string[], counts: SquadCounts, maxSquad: number, poolLeft: number, now: string): RandomiserRoundState {
  const first = firstTurn(order, counts, maxSquad);
  return { kind: 'randomiser', order, turn: first?.turn ?? 0, round: 1, picks: [], done: !first || poolLeft <= 0, started_at: now };
}

/**
 * Move the turn on (after a pick, or a skip). `counts` and `poolLeft` are AFTER the pick. The round
 * is done when no unsold player is left or no team in the order has an open slot.
 */
export function advanceRound(state: RandomiserRoundState, counts: SquadCounts, maxSquad: number, poolLeft: number): RandomiserRoundState {
  if (poolLeft <= 0) return { ...state, done: true };
  const next = nextTurn(state.order, counts, maxSquad, state.turn, state.round);
  return next ? { ...state, ...next, done: false } : { ...state, done: true };
}

/** Record one opened pack and move the turn on. `counts` / `poolLeft` are BEFORE the pick. */
export function applyPick(
  state: RandomiserRoundState,
  pick: Omit<RandomiserPick, 'seq'>,
  counts: SquadCounts,
  maxSquad: number,
  poolLeft: number,
): { state: RandomiserRoundState; pick: RandomiserPick } {
  const full: RandomiserPick = { ...pick, seq: state.picks.length + 1 };
  const after = { ...counts, [pick.team_id]: (counts[pick.team_id] ?? 0) + 1 };
  const next = advanceRound({ ...state, picks: [...state.picks, full] }, after, maxSquad, poolLeft - 1);
  return { state: next, pick: full };
}

/** Whether the squad reveal may start from this phase (an ended randomiser round counts). */
export function canStartReveal(phase: AuctionPhase, state: { kind?: string; done?: boolean } | null | undefined): boolean {
  if (phase === 'auction' || phase === 'done') return true;
  return phase === 'randomiser' && state?.kind === 'randomiser' && state.done === true;
}

/** A new squad reveal (phase_state) over `order` (team ids), first team on screen. */
export function startReveal(order: string[], now: string): SquadRevealState {
  return { kind: 'squad_reveal', order, index: 0, step_at: now, started_at: now };
}

/**
 * Validate an admin-chosen reveal order: non-empty, no duplicates, every id one of `teamIds`.
 * Returns an error message, or null when it is fine.
 */
export function revealOrderProblem(order: readonly string[], teamIds: readonly string[]): string | null {
  if (!order.length) return 'order must name at least one team';
  if (new Set(order).size !== order.length) return 'order lists a team twice';
  const known = new Set(teamIds);
  const unknown = order.find(id => !known.has(id));
  return unknown ? `order has a team that is not in this tournament: ${unknown}` : null;
}

/** Statuses an auction_players row can be removed from the auction in (never in the ring or sold). */
export const REMOVABLE_STATUSES = ['upcoming', 'unsold', 'passed'] as const;
export const UNSOLD_STATUSES = ['unsold', 'passed'] as const;
