import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { DeadlineGroupDrawReveal, DeadlineKnockoutDrawReveal } from './Reveal';
import { DeadlineBracketBoard, DeadlineChampionsBoard, DeadlineDrawBoard, DeadlineGroupsBoard } from './Boards';

/** Deadline Day's tournament dashboard screens (AuctionExperience.tournament): the draw as breaking news. */
export const deadlineTournament: TournamentVisuals = {
  GroupDrawReveal: DeadlineGroupDrawReveal,
  KnockoutDrawReveal: DeadlineKnockoutDrawReveal,
  DrawBoard: DeadlineDrawBoard,
  GroupsBoard: DeadlineGroupsBoard,
  BracketBoard: DeadlineBracketBoard,
  ChampionsBoard: DeadlineChampionsBoard,
};
