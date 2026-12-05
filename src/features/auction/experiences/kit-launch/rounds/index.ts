import type { RoundsVisuals } from '@/features/auction/rounds/contract';
import { KitPackOpening } from './PackOpening';
import { KitSquadReveal } from './SquadReveal';
import { KitRandomiserBoard, KitSquadsBoard } from './Boards';

/** Kit Launch's own randomiser round and squad reveal (the studio: kit drops, the team shoot). */
export const kitLaunchRounds: RoundsVisuals = {
  PackOpening: KitPackOpening,
  SquadReveal: KitSquadReveal,
  RandomiserBoard: KitRandomiserBoard,
  SquadsBoard: KitSquadsBoard,
};
