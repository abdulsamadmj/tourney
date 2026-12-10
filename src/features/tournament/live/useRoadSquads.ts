import { useMemo } from 'react';
import type { Player, Team } from '@/types/database.types';
import type { RoadSquadPlayer } from '@/lib/tournament/format/contract';
import type { LiveAuctionState } from '@/features/auction/live/types';
import { usePlayerLookup } from '@/features/auction/console/useRounds';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { isCaptainMember } from '@/lib/teamCaptain';

/** Every team's squad as the Road to the Final parades it (captain first, then as the squad reveal orders it). */
export function roadSquadsOf(teams: readonly Team[], lookup: (id: string) => Player | undefined): Record<string, RoadSquadPlayer[]> {
  const out: Record<string, RoadSquadPlayer[]> = {};
  for (const t of teams) {
    const members = (t.members ?? []).map(m => ({ ...m, player: m.player ?? lookup(m.player_id) }));
    out[t.id] = sortMembers(members).map(m => ({
      id: m.player_id,
      full_name: m.player?.full_name ?? 'Player',
      nickname: m.player?.nickname ?? null,
      photo_url: m.player?.photo_url ?? null,
      position: m.player?.position ?? null,
      captain: isCaptainMember(m, t),
    }));
  }
  return out;
}

/**
 * Squads for the Road to the Final from the live auction snapshot (team members; players from the
 * auction rows, else the tournament's player list, fetched once while `enabled`).
 */
export function useRoadSquads(live: LiveAuctionState, enabled: boolean): Record<string, RoadSquadPlayer[]> {
  const lookup = usePlayerLookup(live, enabled);
  return useMemo(() => (enabled ? roadSquadsOf(live.teams, lookup) : {}), [enabled, live.teams, lookup]);
}
