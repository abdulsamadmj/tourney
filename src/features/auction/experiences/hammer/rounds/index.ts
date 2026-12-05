import type { RoundsVisuals } from '@/features/auction/rounds/contract';
import { HammerPackOpening } from './PackOpening';
import { HammerSquadReveal } from './SquadReveal';
import { HammerRandomiserBoard, HammerSquadsBoard } from './Boards';

/** Hammer Price's own randomiser round and squad reveal (the night saleroom). */
export const hammerRounds: RoundsVisuals = {
  PackOpening: HammerPackOpening,
  SquadReveal: HammerSquadReveal,
  RandomiserBoard: HammerRandomiserBoard,
  SquadsBoard: HammerSquadsBoard,
};
