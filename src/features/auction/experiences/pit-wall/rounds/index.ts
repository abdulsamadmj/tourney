import type { RoundsVisuals } from '../../../rounds/contract';
import { PitWallPackOpening } from './PackOpening';
import { PitWallSquadReveal } from './SquadReveal';
import { PitWallRandomiserBoard, PitWallSquadsBoard } from './Boards';

/** Pit Wall's rounds visuals: the pit stop and the starting grid (contract: rounds/contract.ts RoundsVisuals). */
export const pitWallRounds: RoundsVisuals = {
  PackOpening: PitWallPackOpening,
  SquadReveal: PitWallSquadReveal,
  RandomiserBoard: PitWallRandomiserBoard,
  SquadsBoard: PitWallSquadsBoard,
};
