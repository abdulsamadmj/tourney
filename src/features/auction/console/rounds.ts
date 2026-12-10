/**
 * Pure helpers for the randomiser round and the squad reveal on the captain phone and the admin
 * console (docs/design/ROUNDS_AND_REVEAL.md). No React, unit-tested in src/__tests__/roundsConsole.test.ts.
 */
import type { AuctionPhase, Player, PlayerPosition, RandomiserPick, RandomiserRoundState, SquadRevealState, Team, TeamMember } from '@/types/database.types';
import { isCaptainMember } from '@/lib/teamCaptain';

/** Open squad slots of a team (members as dataService.getTeams returns them). */
export function openSlotsOf(team: Pick<Team, 'members'> | null | undefined, maxSquad: number): number {
  return Math.max(0, maxSquad - (team?.members?.length ?? 0));
}

/** Teams that can still take a player. */
export function teamsWithOpenSlots<T extends Pick<Team, 'members'>>(teams: T[], maxSquad: number): T[] {
  return teams.filter(t => openSlotsOf(t, maxSquad) > 0);
}

/**
 * Turns before `teamId` opens a pack: 0 = now, 1 = next, ... Follows the room's rule (the turn
 * moves cyclically through `order`, skipping teams with no open slot). Null when the team is not
 * in the round, is full, or the round is over.
 */
export function turnsUntil(state: RandomiserRoundState | null, teamId: string, hasOpen: (id: string) => boolean): number | null {
  if (!state || state.done || !state.order.length) return null;
  if (!state.order.includes(teamId) || !hasOpen(teamId)) return null;
  const n = state.order.length;
  let ahead = 0;
  for (let i = 0; i < n; i++) {
    const id = state.order[(state.turn + i) % n];
    if (id === teamId) return ahead;
    // The team on turn counts even if a snapshot shows it full a beat early.
    if (i === 0 || hasOpen(id)) ahead++;
  }
  return null;
}

export type CaptainRoundMode =
  | { kind: 'my_turn' }
  | { kind: 'waiting'; turnTeamId: string | null; ahead: number }
  /** My squad has no open slot. */
  | { kind: 'complete' }
  /** My team is not in the round's order (it was full when the round started). */
  | { kind: 'not_in_round' }
  /** No unsold players left / every team full: waiting for the admin to end the round. */
  | { kind: 'round_done' };

/** What the captain's OPEN PACK area shows. */
export function captainRoundMode(state: RandomiserRoundState | null, myTeamId: string, hasOpen: (id: string) => boolean): CaptainRoundMode {
  if (!hasOpen(myTeamId)) return { kind: 'complete' };
  if (!state || state.done) return { kind: 'round_done' };
  if (!state.order.includes(myTeamId)) return { kind: 'not_in_round' };
  const ahead = turnsUntil(state, myTeamId, hasOpen);
  if (ahead === 0) return { kind: 'my_turn' };
  if (ahead == null) return { kind: 'round_done' };
  return { kind: 'waiting', turnTeamId: state.order[state.turn] ?? null, ahead };
}

/** "You're next" / "2 teams before you". */
export function queueLine(ahead: number): string {
  if (ahead <= 0) return 'Your turn';
  if (ahead === 1) return "You're next";
  return `${ahead} teams before you`;
}

/* ---- detecting new picks (never replay on load) ------------------------------------------ */

/** What a screen has already seen of the randomiser round. */
export interface PickCursor {
  /** started_at of the round the seq belongs to (picks restart at 1 in a new round). */
  round: string | null;
  seq: number;
}

/**
 * Advance the cursor over a new snapshot and return the picks to animate (oldest first).
 * `cursor === null` is the first snapshot this screen sees: everything already there counts as
 * seen (a reload or a late join never replays packs). A round that starts while the screen
 * watches animates all of its picks.
 */
export function advancePickCursor(cursor: PickCursor | null, state: RandomiserRoundState | null): { cursor: PickCursor; fresh: RandomiserPick[] } {
  if (!state) return { cursor: cursor ?? { round: null, seq: 0 }, fresh: [] };
  const top = state.picks.reduce((m, p) => Math.max(m, p.seq), 0);
  if (!cursor) return { cursor: { round: state.started_at, seq: top }, fresh: [] };
  const sameRound = cursor.round === state.started_at;
  const after = sameRound ? cursor.seq : 0;
  const fresh = state.picks.filter(p => p.seq > after).sort((a, b) => a.seq - b.seq);
  return { cursor: { round: state.started_at, seq: Math.max(top, sameRound ? cursor.seq : 0) }, fresh };
}

/** Process-wide key of one pick (for claimOnce). */
export const pickKey = (round: string, seq: number) => `rpick:${round}:${seq}`;

/* ---- squad reveal ---------------------------------------------------------------------- */

export const revealTeamId = (s: SquadRevealState | null): string | null => (s ? s.order[s.index] ?? null : null);

/** "3 / 9". */
export const revealLabel = (s: SquadRevealState): string => `${Math.min(s.index + 1, s.order.length)} / ${s.order.length}`;

/** Changes on every step (next team, or replay of the same one). */
export const revealStepKey = (s: SquadRevealState): string => `${s.index}:${s.step_at}`;

/** Epoch ms of the current step (now when the timestamp is unreadable). */
export function stepAtMs(s: SquadRevealState, now = Date.now()): number {
  const t = Date.parse(s.step_at);
  return Number.isFinite(t) ? t : now;
}

/** Move one item (reveal order editing). Out-of-range moves return a copy unchanged. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = list.slice();
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

/* ---- squads ------------------------------------------------------------------------------ */

const POS_RANK: Record<PlayerPosition, number> = { GK: 0, DEF: 1, MID: 2, FWD: 3, ALL_ROUNDER: 4 };

export type SquadMember = TeamMember & { player?: Player };

/** Members with their players (from the member row, else the lookup). */
export function withPlayers(members: TeamMember[] | undefined, lookup: (id: string) => Player | undefined): SquadMember[] {
  return (members ?? []).map(m => ({ ...m, player: m.player ?? lookup(m.player_id) }));
}

/** Line-up order: captain first, then GK, DEF, MID, FWD, all-rounders; by name within a line. */
export function sortSquad(members: SquadMember[]): SquadMember[] {
  return members.slice().sort((a, b) => {
    const ca = isCaptainMember(a) ? 0 : 1;
    const cb = isCaptainMember(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    const pa = a.player ? POS_RANK[a.player.position] ?? 9 : 9;
    const pb = b.player ? POS_RANK[b.player.position] ?? 9 : 9;
    if (pa !== pb) return pa - pb;
    return (a.player?.full_name ?? '').localeCompare(b.player?.full_name ?? '');
  });
}

/** How a member joined: captain, pre-registered, randomiser (free) or a price. */
export function acquisitionLabel(m: SquadMember, randomIds: ReadonlySet<string>): string {
  if (isCaptainMember(m)) return 'Captain';
  if (m.assignment_type === 'pre_registered') return 'Pre-registered';
  if (m.assignment_type === 'replacement') return 'Replacement';
  if (randomIds.has(m.player_id)) return 'Randomiser';
  return `${m.acquisition_price} tkn`;
}

/* ---- admin: what can start ----------------------------------------------------------- */

export interface RoundsGate {
  phase: AuctionPhase;
  ringBusy: boolean;
  unsold: number;
  openTeams: number;
}

/** Why the randomiser round cannot start (null = it can). */
export function roundStartBlocker(g: RoundsGate): string | null {
  if (g.phase !== 'auction') return 'Only from the live auction';
  if (g.ringBusy) return 'Sell or mark the player in the ring unsold first';
  if (g.unsold <= 0) return 'No unsold players';
  if (g.openTeams <= 0) return 'Every squad is full';
  return null;
}

/** Why the squad reveal cannot start (null = it can). */
export function revealStartBlocker(g: Pick<RoundsGate, 'phase' | 'ringBusy'> & { teams: number }): string | null {
  if (g.phase !== 'auction' && g.phase !== 'done') return 'End the current round first';
  if (g.ringBusy) return 'Sell or mark the player in the ring unsold first';
  if (g.teams <= 0) return 'No teams';
  return null;
}
