import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { PitWallGroupDrawReveal, PitWallKnockoutDrawReveal } from './DrawReveal';
import { PitWallDrawBoard } from './DrawBoard';
import { PitWallGroupsBoard } from './GroupsBoard';
import { PitWallBracketBoard } from './BracketBoard';
import { PitWallChampionsBoard } from './ChampionsBoard';

/** Pit Wall's tournament dashboard: the draws as race starts, the boards as timing towers. */
export const pitWallTournament: TournamentVisuals = {
  GroupDrawReveal: PitWallGroupDrawReveal,
  KnockoutDrawReveal: PitWallKnockoutDrawReveal,
  DrawBoard: PitWallDrawBoard,
  GroupsBoard: PitWallGroupsBoard,
  BracketBoard: PitWallBracketBoard,
  ChampionsBoard: PitWallChampionsBoard,
};
