import type { RoundsVisuals } from '@/features/auction/rounds/contract';
import { TinkerPackOpening } from './PackOpening';
import { TinkerSquadReveal } from './SquadReveal';
import { TinkerRandomiserBoard, TinkerSquadsBoard } from './Boards';

/** Tinker's randomiser round and squad reveal: the maker's bench (light). */
export const tinkerRounds: RoundsVisuals = {
  PackOpening: TinkerPackOpening,
  SquadReveal: TinkerSquadReveal,
  RandomiserBoard: TinkerRandomiserBoard,
  SquadsBoard: TinkerSquadsBoard,
};
