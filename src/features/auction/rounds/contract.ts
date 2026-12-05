/**
 * Contract for the randomiser round and the squad reveal (docs/design/ROUNDS_AND_REVEAL.md).
 * WP2 owns the visual components (PackOpening, SquadReveal, RoundsStage); WP3 consumes them on
 * the captain page and the admin console. Props here are the agreed interface.
 */
import type React from 'react';
import type { Auction, AuctionPhase, Player, RandomiserPick, RandomiserRoundState, SquadRevealState, Team, TeamMember } from '@/types/database.types';
import type { LiveAuctionState } from '@/features/auction/live/types';

export type RoundsVariant = 'stage' | 'phone';

export interface PackOpeningProps {
  pick: RandomiserPick;
  player: Player;
  team: Team;
  /** Big screen (full stage) or a captain's phone (fits a phone viewport). */
  variant: RoundsVariant;
  /** e.g. "Pack 5 of 14 · Lap 2". */
  label?: string;
  reducedMotion: boolean;
  /** Play sounds / vibrate (the viewer's sound pref; haptics only on touch devices). */
  sound: boolean;
  onDone?: () => void;
}

export interface SquadRevealProps {
  team: Team;
  /** The team's members with their players (from Team.members). */
  members: (TeamMember & { player?: Player })[];
  variant: RoundsVariant;
  /** settings.players_on_field (e.g. 7): starters in the lineup, the rest on the bench. */
  playersOnField: number;
  /** "3 / 9" etc. */
  label?: string;
  /** The viewer's own team (captain phone): stronger haptics, "YOUR SQUAD". */
  mine?: boolean;
  /** Epoch ms the reveal started (SquadRevealState.step_at): late joiners land mid-sequence or on the end state. */
  startedAt: number;
  reducedMotion: boolean;
  sound: boolean;
}

export const phaseOf = (a: Pick<Auction, 'phase'> | null | undefined): AuctionPhase => a?.phase ?? 'auction';

export function randomiserState(a: Pick<Auction, 'phase' | 'phase_state'> | null | undefined): RandomiserRoundState | null {
  return phaseOf(a) === 'randomiser' && a?.phase_state?.kind === 'randomiser' ? a.phase_state : null;
}

export function squadRevealState(a: Pick<Auction, 'phase' | 'phase_state'> | null | undefined): SquadRevealState | null {
  return phaseOf(a) === 'squad_reveal' && a?.phase_state?.kind === 'squad_reveal' ? a.phase_state : null;
}

/** The team whose turn it is in the randomiser round (null when the round is done / not running). */
export function currentTurnTeam(s: RandomiserRoundState | null): string | null {
  return s && !s.done ? s.order[s.turn] ?? null : null;
}

/** Big-screen board during the randomiser round (between pack openings). */
export interface RandomiserBoardProps {
  live: LiveAuctionState;
  state: RandomiserRoundState;
  players: Map<string, Player>;
  /** Pick keys (`${started_at}#${seq}`) still waiting to play: hide them from the board. */
  queued: string[];
  maxSquad: number;
}

/** Big-screen board after the squad reveal (phase 'done'). */
export interface SquadsBoardProps {
  live: LiveAuctionState;
  players: Map<string, Player>;
  /**
   * Extra content for the board's header, right-aligned in the theme's header band (the Auction
   * Wrapped QR badge once the auction is over). `--wq-h` tall: the theme makes its header at
   * least that tall so it never sits over a squad. Mark the board root `data-aside` when given.
   */
  headerAside?: React.ReactNode;
}

/**
 * A theme's own versions of the rounds visuals (AuctionExperience.rounds). Each is optional; the
 * shared design in src/features/auction/rounds is the fallback. Variants keep the shared contract:
 * same props, PackOpening calls onDone when finished (about 5-6 s), SquadReveal follows
 * rounds/timing.ts (revealTimeline) so every screen lands each card at the same moment and late
 * joiners land mid-sequence, both honour reducedMotion and sound, and both work in the 'phone'
 * variant (captain page) as well as 'stage'.
 */
export interface RoundsVisuals {
  PackOpening?: React.FC<PackOpeningProps>;
  SquadReveal?: React.FC<SquadRevealProps>;
  RandomiserBoard?: React.FC<RandomiserBoardProps>;
  SquadsBoard?: React.FC<SquadsBoardProps>;
}
