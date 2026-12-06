import { useCallback, useEffect, useRef, useState } from 'react';
import type { TournamentLive } from '@/lib/tournament/format/contract';
import { OWNER_FORMAT } from '@/lib/tournament/format/contract';
import { dataService } from '@/lib/supabase/dataService';
import type { TournamentLiveData } from '@/lib/tournament/format/live';

const EMPTY: TournamentLiveData = { flow: null, format: OWNER_FORMAT, groups: [], standings: {}, matches: [], groupStageComplete: false };

/**
 * Live tournament state (stage, draw, groups, standings, matches) for the dashboard, admin console
 * and captain phones. Contract: src/lib/tournament/format/contract.ts TournamentLive.
 *
 * Cloud: rides the tournament's realtime socket (auction topic). Every draw command and every match
 * write pushes a new live snapshot carrying these fields, and dataService.getTournamentLive answers
 * from it without a request (GET /api/tournaments/:id/flow otherwise: first load, private
 * tournaments). Demo: the local store, live across tabs (storage events) like the demo auction.
 * Updates are coalesced: a burst of pushes makes one reload, never two at once.
 */
export function useTournamentLive(tournamentId: string | undefined): TournamentLive {
  const [data, setData] = useState<TournamentLiveData | null>(null);
  const inFlight = useRef(false);
  const dirty = useRef(false);
  const current = useRef(tournamentId);
  current.current = tournamentId;

  const load = useCallback(async () => {
    const id = current.current;
    if (!id) return;
    if (inFlight.current) {
      dirty.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        dirty.current = false;
        try {
          const next = await dataService.getTournamentLive(id);
          if (current.current === id) setData(next);
        } catch (err) {
          console.error('useTournamentLive: load failed', err);
        }
      } while (dirty.current && current.current === id);
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    setData(null);
    if (!tournamentId) return;
    void load();
    const unsubscribe = dataService.subscribeAuction(tournamentId, () => void load());
    const unsubscribeMatches = dataService.subscribeLiveMatches(tournamentId, () => void load());
    return () => {
      unsubscribe();
      unsubscribeMatches();
    };
  }, [tournamentId, load]);

  return { loading: !!tournamentId && data === null, ...(data ?? EMPTY) };
}
