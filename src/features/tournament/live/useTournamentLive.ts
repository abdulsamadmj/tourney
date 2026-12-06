import type { TournamentLive } from '@/lib/tournament/format/contract';
import { OWNER_FORMAT } from '@/lib/tournament/format/contract';

/**
 * Live tournament state (stage, draw, groups, standings, matches) for the dashboard, admin console
 * and captain phones. Contract: src/lib/tournament/format/contract.ts TournamentLive.
 * STUB: replaced by the engine work (rides the auction live snapshot, demo store in demo mode).
 */
export function useTournamentLive(_tournamentId: string | undefined): TournamentLive {
  return { loading: false, flow: null, format: OWNER_FORMAT, groups: [], standings: {}, matches: [], groupStageComplete: false };
}
