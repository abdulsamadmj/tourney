import { useEffect, useMemo, useRef, useState } from 'react';
import type { Lineup, LiveMatch } from '@/lib/matchday/contract';
import type { Team } from '@/types/database.types';
import { EMPTY_FEED_MEMORY, liveMatchFromBoard, mergeFeed, withLineups, type BoardMatch, type FeedMemory, type MatchPlayer, type PlayersById } from './model';
import { isCaptainMember } from '@/lib/teamCaptain';

export interface LiveMatchFeedInput {
  /**
   * The referee's live snapshot: `useLiveMatches(tournamentId).liveMatches`
   * (src/lib/matchday/liveApi.ts; lineups included). `undefined` / `null` = not wired: the feed
   * falls back to `matches`.
   */
  liveMatches?: LiveMatch[] | null;
  /**
   * The live snapshot is still loading: the feed is null (no board, nothing diffed yet), so the
   * first real snapshot is the one marked seen and a reload mid-match never replays its events.
   */
  loading?: boolean;
  /** The dashboard's compact matches (useTournamentLive().matches): status and score only. */
  matches?: BoardMatch[] | null;
  /** Lineups by match id merged over the snapshot's (the snapshot already carries them). */
  lineups?: Record<string, { home: Lineup | null; away: Lineup | null }> | null;
}

/**
 * The live matches before the finished-match hold: the referee's snapshot when wired, else every
 * dashboard match that is live (or at half time) as a LiveMatch without clock, events or lineups.
 */
export function liveMatchFeedOf({ liveMatches, matches, lineups }: LiveMatchFeedInput): LiveMatch[] {
  const base = liveMatches ?? (matches ?? []).filter(m => m.status === 'live' || m.status === 'half_time').map(liveMatchFromBoard);
  return withLineups(base, lineups);
}

/**
 * Thin adapter between the live match data and the live match screen: on-air matches, plus a
 * match that just finished held on screen for FINISHED_HOLD_MS (re-renders when the hold ends).
 */
export function useLiveMatchFeed(input: LiveMatchFeedInput): LiveMatch[] | null {
  const { liveMatches, matches, lineups, loading = false } = input;
  const incoming = useMemo(() => liveMatchFeedOf({ liveMatches, matches, lineups }), [liveMatches, matches, lineups]);
  const memory = useRef<FeedMemory>(EMPTY_FEED_MEMORY);
  const [tick, setTick] = useState(0);
  const out = useMemo(() => {
    const r = mergeFeed(memory.current, incoming);
    memory.current = r.memory;
    return r.matches;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming, tick]);
  // Wake up when the next hold ends.
  const nextEnd = Math.min(Infinity, ...Object.values(memory.current.holdUntil));
  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return;
    const t = window.setTimeout(() => setTick(x => x + 1), Math.max(50, nextEnd - Date.now() + 20));
    return () => window.clearTimeout(t);
  }, [nextEnd]);
  return loading ? null : out;
}

type AuctionLike = { teams: Team[]; auctionPlayers?: { player_id: string; winning_team_id?: string | null; player?: { id: string; full_name: string; nickname?: string | null; photo_url?: string | null; player_number?: number | null } }[] };

/**
 * Players by id from the live auction snapshot: every squad member (team, jersey number) and every
 * auction row's player. Names and photos for the lineups, the timeline and the narrator.
 */
export function playersFromAuction(live: AuctionLike): PlayersById {
  const out: PlayersById = {};
  for (const ap of live.auctionPlayers ?? []) {
    const p = ap.player;
    if (!p) continue;
    out[p.id] = { id: p.id, name: p.full_name, nickname: p.nickname ?? null, photo_url: p.photo_url ?? null, jersey_number: p.player_number ?? null, team_id: ap.winning_team_id ?? null };
  }
  for (const t of live.teams ?? []) {
    for (const m of t.members ?? []) {
      const p = m.player;
      const prev: MatchPlayer | undefined = out[m.player_id];
      out[m.player_id] = {
        id: m.player_id,
        name: p?.full_name ?? prev?.name ?? 'Player',
        nickname: p?.nickname ?? prev?.nickname ?? null,
        photo_url: p?.photo_url ?? prev?.photo_url ?? null,
        jersey_number: m.jersey_number ?? p?.player_number ?? prev?.jersey_number ?? null,
        team_id: t.id,
        is_captain: isCaptainMember(m, t),
      };
    }
  }
  return out;
}

/** playersFromAuction, memoised on the snapshot's teams and rows. */
export function useAuctionPlayers(live: AuctionLike): PlayersById {
  return useMemo(() => playersFromAuction(live), [live.teams, live.auctionPlayers]); // eslint-disable-line react-hooks/exhaustive-deps
}
