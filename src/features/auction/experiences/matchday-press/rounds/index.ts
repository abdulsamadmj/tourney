import type { RoundsVisuals } from '../../../rounds/contract';
import { PressPackOpening } from './PackOpening';
import { PressSquadReveal } from './SquadReveal';
import { PressRandomiserBoard, PressSquadsBoard } from './Boards';

/** Matchday Press's own rounds visuals (AuctionExperience.rounds): the paper prints it. */
export const pressRounds: RoundsVisuals = {
  PackOpening: PressPackOpening,
  SquadReveal: PressSquadReveal,
  RandomiserBoard: PressRandomiserBoard,
  SquadsBoard: PressSquadsBoard,
};
