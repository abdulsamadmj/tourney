import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { SolariGroupDrawReveal, SolariKnockoutDrawReveal } from './DrawShow';
import { SolariDrawBoard } from './DrawBoard';

/** Solari's tournament dashboard: the departures board (contract: TournamentVisuals). */
export const solariTournament: TournamentVisuals = {
  GroupDrawReveal: SolariGroupDrawReveal,
  KnockoutDrawReveal: SolariKnockoutDrawReveal,
  DrawBoard: SolariDrawBoard,
};
