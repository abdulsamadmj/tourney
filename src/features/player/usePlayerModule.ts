/**
 * Data for the player pages (home, public profile, stats): players, teams (with squads), matches
 * (with events) and every player's match stats, refreshed when matches change (live updates).
 * Plus a small per-tournament stats cache for places that only need stats (the captain's player
 * dialog).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { getTournamentStats } from '@/lib/matchday/playerApi';
import type { PlayerStats } from '@/lib/matchday/contract';
import type { Match, Player, Team, TeamMember } from '@/types/database.types';

export interface PlayerModuleData {
  players: Player[];
  teams: Team[];
  matches: Match[];
  stats: PlayerStats[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  /** Update one player in place (after the photo changed). */
  patchPlayer: (player: Player) => void;
}

export function usePlayerModule(tournamentId: string): PlayerModuleData {
  const [players, setPlayers] = useState<Player[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [stats, setStats] = useState<PlayerStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [p, t, m, s] = await Promise.all([
      dataService.getPlayers(tournamentId),
      dataService.getTeams(tournamentId),
      dataService.getMatches(tournamentId),
      getTournamentStats(tournamentId).catch(() => [] as PlayerStats[]),
    ]);
    setPlayers(p);
    setTeams(t);
    setMatches(m);
    setStats(s);
    statsCache.set(tournamentId, { at: Date.now(), stats: Promise.resolve(s) });
    setError(null);
  }, [tournamentId]);

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    setLoading(true);
    load()
      .then(() => {
        if (alive) unsubscribe = dataService.subscribeLiveMatches(tournamentId, () => void load().catch(() => undefined));
      })
      .catch(e => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [tournamentId, load]);

  const patchPlayer = useCallback((player: Player) => {
    setPlayers(list => list.map(p => (p.id === player.id ? { ...p, ...player } : p)));
    setTeams(list =>
      list.map(t => ({
        ...t,
        members: t.members?.map(m => (m.player_id === player.id && m.player ? { ...m, player: { ...m.player, ...player } } : m)),
      })),
    );
  }, []);

  return { players, teams, matches, stats, loading, error, reload: load, patchPlayer };
}

/** Lookups the player pages share. */
export function usePlayerLookups(data: Pick<PlayerModuleData, 'players' | 'teams' | 'stats'>) {
  return useMemo(() => {
    const playerById = new Map(data.players.map(p => [p.id, p]));
    const teamById = new Map(data.teams.map(t => [t.id, t]));
    const memberOf = new Map<string, { team: Team; member: TeamMember }>();
    for (const t of data.teams) for (const m of t.members ?? []) memberOf.set(m.player_id, { team: t, member: m });
    // Squad players may be missing from a players list (older backends): take them from the squads.
    for (const t of data.teams) for (const m of t.members ?? []) if (m.player && !playerById.has(m.player_id)) playerById.set(m.player_id, m.player);
    const statsById = new Map(data.stats.map(s => [s.player_id, s]));
    return { playerById, teamById, memberOf, statsById };
  }, [data.players, data.teams, data.stats]);
}

/* ------------------------------------------------------------------ stats cache (dialogs) */

const STATS_TTL_MS = 30_000;
const statsCache = new Map<string, { at: number; stats: Promise<PlayerStats[]> }>();

/** Every player's stats of a tournament, cached for 30 s per tab (null until loaded or on error). */
export function useTournamentStats(tournamentId: string | null | undefined): Map<string, PlayerStats> | null {
  const [stats, setStats] = useState<Map<string, PlayerStats> | null>(null);
  useEffect(() => {
    if (!tournamentId) return;
    let alive = true;
    let hit = statsCache.get(tournamentId);
    if (!hit || Date.now() - hit.at > STATS_TTL_MS) {
      hit = { at: Date.now(), stats: getTournamentStats(tournamentId) };
      statsCache.set(tournamentId, hit);
      hit.stats.catch(() => statsCache.delete(tournamentId));
    }
    hit.stats.then(
      list => alive && setStats(new Map(list.map(s => [s.player_id, s]))),
      () => alive && setStats(null),
    );
    return () => {
      alive = false;
    };
  }, [tournamentId]);
  return stats;
}
