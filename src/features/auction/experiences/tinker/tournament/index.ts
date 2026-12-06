import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { TinkerGroupDrawReveal, TinkerKnockoutDrawReveal } from './DrawReveal';
import { TinkerDrawBoard } from './DrawBoard';
import { TinkerGroupsBoard } from './GroupsBoard';
import { TinkerBracketBoard } from './BracketBoard';
import { TinkerChampionsBoard } from './ChampionsBoard';

/** Tinker's tournament dashboard: the draws, groups, bracket and champions on the maker's bench. */
export const tinkerTournament: TournamentVisuals = {
  GroupDrawReveal: TinkerGroupDrawReveal,
  KnockoutDrawReveal: TinkerKnockoutDrawReveal,
  DrawBoard: TinkerDrawBoard,
  GroupsBoard: TinkerGroupsBoard,
  BracketBoard: TinkerBracketBoard,
  ChampionsBoard: TinkerChampionsBoard,
};
