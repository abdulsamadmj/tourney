import type { RoundsVisuals } from '@/features/auction/rounds/contract';
import { HomePackOpening } from './PackOpening';
import { HomeSquadReveal } from './SquadReveal';
import { HomeRandomiserBoard, HomeSquadsBoard } from './Boards';

/** Home Colours' randomiser round and squad reveal: the terrace in the club's colours. */
export const homeColoursRounds: RoundsVisuals = {
  PackOpening: HomePackOpening,
  SquadReveal: HomeSquadReveal,
  RandomiserBoard: HomeRandomiserBoard,
  SquadsBoard: HomeSquadsBoard,
};
