import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { KitGroupDrawReveal, KitKnockoutDrawReveal } from './Reveal';
import { KitDrawBoard } from './DrawBoard';
import { KitGroupsBoard } from './GroupsBoard';
import { KitBracketBoard } from './BracketBoard';
import { KitChampionsBoard } from './ChampionsBoard';

/** Kit Launch's tournament dashboard: the draws as kit drops in the studio, the boards as campaign posters. */
export const kitLaunchTournament: TournamentVisuals = {
  GroupDrawReveal: KitGroupDrawReveal,
  KnockoutDrawReveal: KitKnockoutDrawReveal,
  DrawBoard: KitDrawBoard,
  GroupsBoard: KitGroupsBoard,
  BracketBoard: KitBracketBoard,
  ChampionsBoard: KitChampionsBoard,
};
