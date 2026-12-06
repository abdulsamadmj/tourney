import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { HammerGroupDrawReveal, HammerKnockoutDrawReveal } from './Reveal';
import { HammerBracketBoard, HammerChampionsBoard, HammerDrawBoard, HammerGroupsBoard } from './Boards';

/** Hammer Price tournament dashboard screens (AuctionExperience.tournament): the draw as the night saleroom. */
export const hammerTournament: TournamentVisuals = {
  GroupDrawReveal: HammerGroupDrawReveal,
  KnockoutDrawReveal: HammerKnockoutDrawReveal,
  DrawBoard: HammerDrawBoard,
  GroupsBoard: HammerGroupsBoard,
  BracketBoard: HammerBracketBoard,
  ChampionsBoard: HammerChampionsBoard,
};
