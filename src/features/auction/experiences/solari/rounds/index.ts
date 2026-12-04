import type { RoundsVisuals } from '../../../rounds/contract';
import { SolariPackOpening } from './PackOpening';
import { SolariSquadReveal } from './SquadReveal';
import { SolariRandomiserBoard, SolariSquadsBoard } from './Boards';

/** Solari's rounds visuals: the departures board (contract: rounds/contract.ts RoundsVisuals). */
export const solariRounds: RoundsVisuals = {
  PackOpening: SolariPackOpening,
  SquadReveal: SolariSquadReveal,
  RandomiserBoard: SolariRandomiserBoard,
  SquadsBoard: SolariSquadsBoard,
};
