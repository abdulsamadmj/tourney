import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { PressGroupDrawReveal, PressKnockoutDrawReveal } from './Reveal';
import { PressBracketBoard, PressChampionsBoard, PressDrawBoard, PressGroupsBoard } from './Boards';

/** Matchday Press tournament dashboard screens (AuctionExperience.tournament): the draw printed while you watch. */
export const pressTournament: TournamentVisuals = {
  GroupDrawReveal: PressGroupDrawReveal,
  KnockoutDrawReveal: PressKnockoutDrawReveal,
  DrawBoard: PressDrawBoard,
  GroupsBoard: PressGroupsBoard,
  BracketBoard: PressBracketBoard,
  ChampionsBoard: PressChampionsBoard,
};
