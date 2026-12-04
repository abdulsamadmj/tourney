import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { claimOnce } from '@/lib/sfx';
import type { Player, RandomiserPick } from '@/types/database.types';
import { randomiserState } from '../rounds/contract';
import type { LiveAuctionState } from '../live';
import { advancePickCursor, pickKey, type PickCursor } from './rounds';

/** A pick waiting to be animated on this screen. */
export interface PickShow {
  pick: RandomiserPick;
  /** The round it belongs to (RandomiserRoundState.started_at). */
  round: string;
}

/** Keep a played pick claimed long enough that a late snapshot never replays it. */
const PICK_TTL_MS = 30 * 60 * 1000;

/**
 * New randomiser picks, one at a time (oldest first). Never replays what was already there when
 * the screen loaded; `push` shows a pick straight from the openPack response (the snapshot
 * carrying it later is ignored).
 */
export function useRandomiserFeed(live: LiveAuctionState) {
  const cursor = useRef<PickCursor | null>(null);
  const [queue, setQueue] = useState<PickShow[]>([]);
  const state = randomiserState(live.auction);

  const enqueue = useCallback((items: PickShow[]) => {
    const take = items.filter(it => claimOnce(pickKey(it.round, it.pick.seq), PICK_TTL_MS));
    if (take.length) setQueue(q => [...q, ...take]);
  }, []);

  useEffect(() => {
    if (live.loading || !live.auction) return;
    const r = advancePickCursor(cursor.current, state);
    cursor.current = r.cursor;
    if (state && r.fresh.length) enqueue(r.fresh.map(pick => ({ pick, round: state.started_at })));
    // phase_state is replaced on every change, so its identity is the right dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.loading, live.auction?.phase_state, enqueue]);

  const push = useCallback((pick: RandomiserPick, round: string) => enqueue([{ pick, round }]), [enqueue]);
  /** The item finished (a second call for the same item is ignored). */
  const done = useCallback((item: PickShow) => setQueue(q => (q[0] === item ? q.slice(1) : q)), []);
  return { current: queue[0] ?? null, pending: queue.length, push, done };
}

/**
 * Player lookup for picks and squads: the auction rows and team members carry players; the full
 * tournament list is fetched once when `fetchAll` (squad reveal / final squads: pre-registered
 * members are not auction rows).
 */
export function usePlayerLookup(live: LiveAuctionState, fetchAll: boolean): (id: string) => Player | undefined {
  const tournamentId = live.auction?.tournament_id ?? null;
  const [all, setAll] = useState<Record<string, Player> | null>(null);
  useEffect(() => {
    if (!fetchAll || !tournamentId || all) return;
    let cancelled = false;
    dataService
      .getPlayers(tournamentId)
      .then(list => {
        if (!cancelled) setAll(Object.fromEntries(list.map(p => [p.id, p])));
      })
      .catch(() => {
        /* the auction rows still cover most players */
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAll, tournamentId, all]);

  const map = useMemo(() => {
    const m: Record<string, Player> = { ...(all ?? {}) };
    for (const t of live.teams) for (const mem of t.members ?? []) if (mem.player) m[mem.player_id] = mem.player;
    for (const ap of live.auctionPlayers) if (ap.player) m[ap.player_id] = ap.player;
    return m;
  }, [all, live.teams, live.auctionPlayers]);

  return useCallback((id: string) => map[id], [map]);
}
