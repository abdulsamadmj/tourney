import { useTheme } from '@/theme/ThemeProvider';
import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { GroupDrawReveal, KnockoutDrawReveal } from './DrawReveal';
import { SharedDrawBoard } from './DrawBoard';
import { SharedGroupsBoard } from './GroupsBoard';
import { SharedBracketBoard } from './BracketBoard';
import { SharedChampionsBoard } from './ChampionsBoard';
import { FixturesReveal } from './FixturesReveal';
import { SharedRoadToFinal } from './RoadToFinal';
import { SharedLiveMatchBoard } from '@/features/matchday/live/LiveMatchBoard';

/** The shared design of every tournament dashboard screen. */
export const SHARED_TOURNAMENT_VISUALS: Required<TournamentVisuals> = {
  GroupDrawReveal,
  KnockoutDrawReveal,
  DrawBoard: SharedDrawBoard,
  GroupsBoard: SharedGroupsBoard,
  BracketBoard: SharedBracketBoard,
  ChampionsBoard: SharedChampionsBoard,
  FixturesReveal,
  RoadToFinal: SharedRoadToFinal,
  LiveMatchBoard: SharedLiveMatchBoard,
  matchAnnouncer: {},
};

/**
 * The active theme's tournament visuals (AuctionExperience.tournament), each falling back to the
 * shared design. Used by the big screen and the captain phone (TournamentStage).
 */
export function useTournamentVisuals(): Required<TournamentVisuals> {
  const { experience } = useTheme();
  const own = experience.tournament ?? {};
  return {
    GroupDrawReveal: own.GroupDrawReveal ?? SHARED_TOURNAMENT_VISUALS.GroupDrawReveal,
    KnockoutDrawReveal: own.KnockoutDrawReveal ?? SHARED_TOURNAMENT_VISUALS.KnockoutDrawReveal,
    DrawBoard: own.DrawBoard ?? SHARED_TOURNAMENT_VISUALS.DrawBoard,
    GroupsBoard: own.GroupsBoard ?? SHARED_TOURNAMENT_VISUALS.GroupsBoard,
    BracketBoard: own.BracketBoard ?? SHARED_TOURNAMENT_VISUALS.BracketBoard,
    ChampionsBoard: own.ChampionsBoard ?? SHARED_TOURNAMENT_VISUALS.ChampionsBoard,
    FixturesReveal: own.FixturesReveal ?? SHARED_TOURNAMENT_VISUALS.FixturesReveal,
    RoadToFinal: own.RoadToFinal ?? SHARED_TOURNAMENT_VISUALS.RoadToFinal,
    LiveMatchBoard: own.LiveMatchBoard ?? SHARED_TOURNAMENT_VISUALS.LiveMatchBoard,
    matchAnnouncer: own.matchAnnouncer ?? SHARED_TOURNAMENT_VISUALS.matchAnnouncer,
  };
}
