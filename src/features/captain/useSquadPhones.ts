import { useEffect, useMemo, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';

/**
 * Phone numbers of a captain's own squad, by player id, for the WhatsApp buttons.
 *
 * Read from GET /api/tournaments/:id/players, never from the live auction snapshot (which carries
 * no phones for anyone). The Worker only puts `phone` on the players of the viewer's own team
 * (and on every player for admins), and this hook keeps only the ids it is given, so a captain
 * never sees another team's numbers. Missing or failing: an empty map (no buttons).
 */
export function useSquadPhones(tournamentId: string | null | undefined, playerIds: readonly string[]): Record<string, string> {
  const key = useMemo(() => [...playerIds].sort().join(','), [playerIds]);
  const [phones, setPhones] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!tournamentId || !key) {
      setPhones({});
      return;
    }
    let cancelled = false;
    const wanted = new Set(key.split(','));
    dataService
      .getPlayers(tournamentId)
      .then(players => {
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const p of players) if (p.phone && wanted.has(p.id)) next[p.id] = p.phone;
        setPhones(next);
      })
      .catch(() => {
        if (!cancelled) setPhones({});
      });
    return () => {
      cancelled = true;
    };
  }, [tournamentId, key]);

  return phones;
}
