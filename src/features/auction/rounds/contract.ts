/**
 * Contract for the randomiser round and the squad reveal (docs/design/ROUNDS_AND_REVEAL.md).
 * WP2 owns the visual components (PackOpening, SquadReveal, RoundsStage); WP3 consumes them on
 * the captain page and the admin console. Props here are the agreed interface.
 */
import type { Auction, AuctionPhase, Player, RandomiserPick, RandomiserRoundState, SquadRevealState, Team, TeamMember } from '@/types/database.types';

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
