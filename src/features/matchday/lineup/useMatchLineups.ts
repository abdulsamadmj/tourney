import { useCallback, useEffect, useRef, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import type { MatchLineups } from '@/lib/matchday/contract';
import { getMatchLineups, lineupsAvailable } from '@/lib/matchday/lineupApi';

export interface MatchLineupsState {
  data: MatchLineups | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * Both teams' lineups of a match, refreshed whenever the tournament's `matches` topic changes
 * (a captain saves, the referee logs a substitution...). `tournamentId` defaults to the current
 * tournament. Null matchId: nothing is loaded.
 */
export function useMatchLineups(matchId: string | null | undefined, tournamentId?: string | null): MatchLineupsState {
  const ctx = useOptionalTournament();
  const tid = tournamentId ?? ctx?.tournament.id ?? null;
  const [data, setData] = useState<MatchLineups | null>(null);
  const [loading, setLoading] = useState(!!matchId && lineupsAvailable);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(matchId);
  current.current = matchId;

  const reload = useCallback(async () => {
    if (!matchId || !lineupsAvailable) return;
    try {
      const next = await getMatchLineups(matchId);
      if (current.current === matchId) {
        setData(next);
        setError(null);
      }
    } catch (e) {
      if (current.current === matchId) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current.current === matchId) setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    setData(null);
    setError(null);
    setLoading(!!matchId && lineupsAvailable);
    void reload();
  }, [reload, matchId]);

  useEffect(() => {
    if (!tid || !matchId || !lineupsAvailable) return;
    return dataService.subscribeLiveMatches(tid, () => void reload());
  }, [tid, matchId, reload]);

  return { data, loading, error, reload };
}
