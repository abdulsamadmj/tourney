import { useTheme } from '@/theme/ThemeProvider';
import type { RoundsVisuals } from './contract';
import { PackOpening } from './PackOpening';
import { SquadReveal } from './SquadReveal';
import { SharedRandomiserBoard, SharedSquadsBoard } from './RoundsStage';

/**
 * The active theme's rounds visuals (AuctionExperience.rounds), each falling back to the shared
 * design. Used by the big screen (RoundsStage) and the captain page.
 */
export function useRoundsVisuals(): Required<RoundsVisuals> {
  const { experience } = useTheme();
  const own = experience.rounds ?? {};
  return {
    PackOpening: own.PackOpening ?? PackOpening,
    SquadReveal: own.SquadReveal ?? SquadReveal,
    RandomiserBoard: own.RandomiserBoard ?? SharedRandomiserBoard,
    SquadsBoard: own.SquadsBoard ?? SharedSquadsBoard,
  };
}
