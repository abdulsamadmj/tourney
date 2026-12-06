/**
 * React hooks for live matches (docs/design/MATCHDAY.md), used by the live match screens and the
 * referee console.
 *
 * useLiveMatches(tournamentId): matches live, at a break, or ended in the last 10 minutes, newest
 * state first. Cloudflare: from the pushed live snapshot (`liveMatches`) when this tab holds one,
 * else GET /api/tournaments/:id/live-matches (first load, private tournaments, right after this tab
 * wrote). Demo: the local store, live across tabs. Ended matches drop off after 10 minutes on their
 * own (checked every 30 s).
 *
 * useMatchClock(clock): the clock reading (minute, stoppage, mm:ss), ticking every second while the
 * clock runs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveMatch, MatchClock } from './contract';
import { readClock, type ClockReading } from './clock';
import { RECENT_END_MS } from './live';
import { liveApi, snapshotLiveMatches, subscribeLive } from './liveApi';

const stillListed = (m: LiveMatch, now: number) =>
  m.status === 'live' || m.status === 'half_time' || (m.status === 'completed' && !!m.ended_at && now - Date.parse(m.ended_at) < RECENT_END_MS);

export interface LiveMatchesState {
  liveMatches: LiveMatch[];
  loading: boolean;
  /** Reload now (after a write of this tab, for instance). */
  refresh: () => void;
}

export function useLiveMatches(tournamentId: string | undefined): LiveMatchesState {
  const [list, setList] = useState<LiveMatch[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const current = useRef(tournamentId);
  current.current = tournamentId;
  const inFlight = useRef(false);
  const dirty = useRef(false);

  const load = useCallback(async () => {
    const id = current.current;
    if (!id) return;
    const snap = snapshotLiveMatches(id);
    if (snap) {
      setList(snap);
      return;
    }
    if (inFlight.current) {
      dirty.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        dirty.current = false;
        try {
          const next = await liveApi.liveMatches(id);
          if (current.current === id) setList(next);
        } catch (err) {
          console.error('useLiveMatches: load failed', err);
          if (current.current === id) setList(prev => prev ?? []);
        }
      } while (dirty.current && current.current === id);
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    setList(null);
    if (!tournamentId) return;
    void load();
    const off = subscribeLive(tournamentId, () => void load());
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      off();
      clearInterval(tick);
    };
  }, [tournamentId, load]);

  // Stable while nothing changed (screens diff it for new events).
  const liveMatches = useMemo(() => (list ?? []).filter(m => stillListed(m, now)), [list, now]);
  const refresh = useCallback(() => void load(), [load]);
  return { liveMatches, loading: !!tournamentId && list === null, refresh };
}

/** The reading of a match clock, re-rendered every second while it runs (every 250 ms with `fine`). */
export function useMatchClock(clock: MatchClock | null | undefined, fine = false): ClockReading | null {
  const [now, setNow] = useState(() => Date.now());
  const running = !!clock?.running;
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), fine ? 250 : 1000);
    return () => clearInterval(t);
  }, [running, fine, clock?.started_at, clock?.elapsed_ms, clock?.period]);
  return clock ? readClock(clock, now) : null;
}
