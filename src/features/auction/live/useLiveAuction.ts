import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import type { Auction, AuctionPlayer, Bid, Team } from '@/types/database.types';
import { clockEndsAt, clockSeconds } from '@/lib/auction/clock';
import { useSettingsSync } from '@/features/tournament/settingsSync';
import { diffSnapshots, type LiveSnapshot } from './diff';
import type { AuctionEvent, LiveAuctionState } from './types';

export interface UseLiveAuctionOptions {
  /** How many recent bids to load (default 30). */
  bidLimit?: number;
  /** Max events kept in `events` (default 50). */
  maxEvents?: number;
}

const EMPTY: AuctionPlayer[] = [];

/** Parse an ISO timestamp; null for missing/invalid. */
function toMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
}

async function loadSnapshot(bidLimit: number): Promise<LiveSnapshot> {
  const { tournament, settings } = await dataService.getTournament();
  const [auction, auctionPlayers, teams] = await Promise.all([
    dataService.getAuctionSession(tournament.id),
    dataService.getAuctionPlayers(tournament.id),
    dataService.getTeams(tournament.id),
  ]);
  const bids = auction ? await dataService.getBids(auction.id, bidLimit) : [];
  return { tournament, settings, auction, auctionPlayers, teams, bids };
}

/**
 * Live auction data + typed events, for any screen (public stage, captain, admin).
 * Uses only dataService, so it behaves the same in Supabase and local demo mode.
 * Successive snapshots are diffed into events (see ./diff.ts); nothing is emitted on the first load.
 */
export function useLiveAuction(options: UseLiveAuctionOptions = {}): LiveAuctionState {
  const bidLimit = options.bidLimit ?? 30;
  const maxEvents = options.maxEvents ?? 50;

  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [events, setEvents] = useState<AuctionEvent[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const prevRef = useRef<LiveSnapshot | null>(null);
  const seenBidIds = useRef(new Set<string>());
  const seqRef = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const dirty = useRef(false);
  const mounted = useRef(true);
  // Fresh settings go back to the tournament context too: a theme the admin picks reaches every
  // open screen with the next pushed snapshot (the Worker notifies 'settings' on each change).
  const syncSettings = useSettingsSync();
  const syncRef = useRef(syncSettings);
  syncRef.current = syncSettings;

  const loadOnce = useCallback(async () => {
    const next = await loadSnapshot(bidLimit);
    if (!mounted.current) return;
    const drafts = diffSnapshots(prevRef.current, next, seenBidIds.current);
    prevRef.current = next;
    setSnapshot(next);
    setError(null);
    syncRef.current?.(next.settings);
    if (drafts.length) {
      const at = Date.now();
      const stamped = drafts.map(d => {
        const seq = ++seqRef.current;
        return { ...d, id: `${d.type}-${at}-${seq}`, seq, at } as AuctionEvent;
      });
      setEvents(prev => [...prev, ...stamped].slice(-maxEvents));
    }
  }, [bidLimit, maxEvents]);

  /** Coalescing loader: overlapping triggers collapse into one follow-up load. */
  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current) {
      dirty.current = true;
      return inFlight.current;
    }
    const run = (async () => {
      try {
        do {
          dirty.current = false;
          try {
            await loadOnce();
          } catch (err) {
            if (mounted.current) setError(err instanceof Error ? err : new Error(String(err)));
            console.error('useLiveAuction: load failed', err);
          }
        } while (dirty.current && mounted.current);
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [loadOnce]);

  // Initial load + realtime subscription
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    (async () => {
      await refresh();
      const tid = prevRef.current?.tournament.id;
      if (cancelled || !tid) return;
      unsubscribe = dataService.subscribeAuction(tid, () => {
        void refresh();
      });
    })();
    return () => {
      cancelled = true;
      mounted.current = false;
      unsubscribe?.();
    };
  }, [refresh]);

  // Bid clock. A lot opens with timer_seconds; each bid resets it to bid_reset_seconds. Screens
  // read `auction.timer_seconds` as the length of the CURRENT window (for their progress bars),
  // so it is replaced here by that window (src/lib/auction/clock.ts, shared with the Worker).
  const rawAuction = snapshot?.auction ?? null;
  const auction = useMemo(() => withClockWindow(rawAuction), [rawAuction]);
  const timerSeconds = auction?.timer_seconds ?? 0;
  const timerEndsAt = rawAuction ? clockEndsAt(rawAuction) : null;

  useEffect(() => {
    if (timerEndsAt == null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timerEndsAt]);

  const derived = useMemo(() => deriveLiveState(snapshot, auction), [snapshot, auction]);

  const timeLeft = timerEndsAt != null ? Math.max(0, (timerEndsAt - now) / 1000) : null;
  const timerFraction = timeLeft != null && timerSeconds > 0 ? Math.min(1, timeLeft / timerSeconds) : null;

  return useMemo<LiveAuctionState>(
    () => ({
      loading: snapshot === null,
      error,
      tournament: snapshot?.tournament ?? null,
      settings: snapshot?.settings ?? null,
      auction,
      openingSeconds: rawAuction?.timer_seconds ?? null,
      ...derived,
      events,
      lastEvent: events.length ? events[events.length - 1] : null,
      timeLeft,
      timerFraction,
      timerEndsAt,
      refresh,
    }),
    [snapshot, error, auction, rawAuction, derived, events, timeLeft, timerFraction, timerEndsAt, refresh]
  );
}

/** The auction with `timer_seconds` replaced by the current clock window (opening time, or the reset after a bid). */
export function withClockWindow(raw: Auction | null): Auction | null {
  return raw ? { ...raw, timer_seconds: clockSeconds(raw) } : null;
}

export type DerivedLiveState = Pick<
  LiveAuctionState,
  'teams' | 'teamsById' | 'auctionPlayers' | 'bids' | 'currentBids' | 'currentAuctionPlayer' | 'currentPlayer' | 'currentBidderTeam' | 'upcoming' | 'sold' | 'randomised' | 'unsold'
>;

/**
 * Everything a screen reads, derived from one snapshot (`auction` = withClockWindow(snapshot.auction)).
 * Shared by useLiveAuction and the auction replay (src/features/auction/replay), which feeds
 * simulated snapshots through the same path.
 */
export function deriveLiveState(snapshot: LiveSnapshot | null, auction: Auction | null): DerivedLiveState {
  const teams: Team[] = snapshot?.teams ?? [];
  const teamsById: Record<string, Team> = {};
  teams.forEach(t => (teamsById[t.id] = t));
  const auctionPlayers = [...(snapshot?.auctionPlayers ?? EMPTY)].sort((a, b) => a.order_index - b.order_index);
  const withTeam = (ap: AuctionPlayer): AuctionPlayer =>
    ap.winning_team_id && teamsById[ap.winning_team_id] ? { ...ap, winning_team: teamsById[ap.winning_team_id] } : ap;
  const recentFirst = (a: AuctionPlayer, b: AuctionPlayer) => (toMs(b.auctioned_at) ?? 0) - (toMs(a.auctioned_at) ?? 0);

  const bids: Bid[] = (snapshot?.bids ?? []).map(b => ({ ...b, team: teamsById[b.team_id] ?? b.team }));
  const currentId = auction?.current_player_id ?? null;
  const currentAuctionPlayer = currentId ? auctionPlayers.find(ap => ap.player_id === currentId) ?? null : null;

  return {
    teams,
    teamsById,
    auctionPlayers,
    bids,
    // This lot's bids only: a player back in the ring (unsold, then back to auction; or a sale
    // undone) keeps the bids of the earlier lot in history, and those must not show as live bids.
    currentBids: currentId ? currentLotBids(bids, currentId, auction?.bid_count ?? 0) : [],
    currentAuctionPlayer,
    currentPlayer: currentId ? auction?.current_player ?? currentAuctionPlayer?.player ?? null : null,
    currentBidderTeam: auction?.current_bidder_team_id ? teamsById[auction.current_bidder_team_id] ?? auction.current_bidder_team ?? null : null,
    upcoming: auctionPlayers.filter(ap => ap.status === 'upcoming'),
    // Randomiser placements are not sales (no bids, free): kept apart from `sold`.
    sold: auctionPlayers.filter(ap => ap.status === 'sold' && ap.allocation !== 'random').map(withTeam).sort(recentFirst),
    randomised: auctionPlayers.filter(ap => ap.status === 'sold' && ap.allocation === 'random').map(withTeam).sort(recentFirst),
    unsold: auctionPlayers.filter(ap => ap.status === 'unsold' || ap.status === 'passed').sort(recentFirst),
  };
}

/**
 * The bids of the lot in the ring: the newest `bidCount` bids on that player (auctions.bid_count is
 * reset to 0 at every nomination and counts this lot's bids), in the original order.
 */
export function currentLotBids<B extends { id: string; player_id: string; created_at: string }>(bids: B[], playerId: string, bidCount: number): B[] {
  if (bidCount <= 0) return [];
  const mine = bids.filter(b => b.player_id === playerId);
  if (mine.length <= bidCount) return mine;
  const keep = new Set(
    [...mine]
      .sort((a, b) => (b.created_at < a.created_at ? -1 : b.created_at > a.created_at ? 1 : 0))
      .slice(0, bidCount)
      .map(b => b.id),
  );
  return mine.filter(b => keep.has(b.id));
}
