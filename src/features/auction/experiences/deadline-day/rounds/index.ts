import type { RoundsVisuals } from '../../../rounds/contract';
import { DeadlinePackOpening } from './PackOpening';
import { DeadlineSquadReveal } from './SquadReveal';
import { DeadlineRandomiserBoard, DeadlineSquadsBoard } from './Boards';

/** Deadline Day's own rounds visuals (AuctionExperience.rounds): breaking transfer news. */
export const deadlineRounds: RoundsVisuals = {
  PackOpening: DeadlinePackOpening,
  SquadReveal: DeadlineSquadReveal,
  RandomiserBoard: DeadlineRandomiserBoard,
  SquadsBoard: DeadlineSquadsBoard,
};
