import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { HomeGroupDrawReveal, HomeKnockoutDrawReveal } from './Reveal';
import { HomeBracketBoard, HomeChampionsBoard, HomeDrawBoard, HomeGroupsBoard } from './Boards';

/** Home Colours' tournament dashboard screens (AuctionExperience.tournament): the terrace turns your colours. */
export const homeColoursTournament: TournamentVisuals = {
  GroupDrawReveal: HomeGroupDrawReveal,
  KnockoutDrawReveal: HomeKnockoutDrawReveal,
  DrawBoard: HomeDrawBoard,
  GroupsBoard: HomeGroupsBoard,
  BracketBoard: HomeBracketBoard,
  ChampionsBoard: HomeChampionsBoard,
};
