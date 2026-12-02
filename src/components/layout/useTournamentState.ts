import { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import type { Auction, Tournament } from '@/types/database.types';

export interface TournamentState {
  tournament: Tournament | null;
  auctionStatus: Auction['status'] | null;
}

/**
 * Lightweight shell data: the tournament row and the auction status, kept live through
 * dataService.subscribeAuction (Supabase realtime or local-store events). Used by the nav's
 * LIVE marker and the admin/captain top bar.
 *
 * Only inside /t/:slug: outside a tournament (landing, sign-up, dashboard) there is nothing to
 * mark live, and loading "the" tournament there would fetch the default one and hold a realtime
 * socket on its auction room for every visitor of those pages.
 */
export function useTournamentState(): TournamentState {
  const [state, setState] = useState<TournamentState>({ tournament: null, auctionStatus: null });
  const slug = useOptionalTournament()?.slug ?? null;

  useEffect(() => {
    if (!slug) {
      setState(prev => (prev.tournament ? { tournament: null, auctionStatus: null } : prev));
      return;
    }
    let alive = true;
    let unsubscribe: (() => void) | undefined;

    const load = async () => {
      try {
        const { tournament } = await dataService.getTournament(slug);
        const auction = await dataService.getAuctionSession(tournament.id);
        if (!alive) return;
        setState(prev =>
          prev.tournament?.id === tournament.id &&
          prev.tournament.status === tournament.status &&
          prev.tournament.name === tournament.name &&
          prev.auctionStatus === (auction?.status ?? null)
            ? prev
            : { tournament, auctionStatus: auction?.status ?? null }
        );
        if (!unsubscribe) {
          unsubscribe = dataService.subscribeAuction(tournament.id, () => {
            void load();
          });
        }
      } catch {
        // shell chrome degrades silently: no LIVE marker
      }
    };
    void load();

    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [slug]);

  return state;
}
