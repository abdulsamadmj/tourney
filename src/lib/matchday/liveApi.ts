/**
 * Client for the referee module and live matches, on both backends: the Worker API
 * (worker/routes/referee.ts) on Cloudflare, the offline demo store otherwise
 * (src/lib/supabase/dataService.ts demoMatchday; same shapes and rules).
 *
 * Realtime: subscribeLive() fires after any match write (the `matches` topic and the auction topic's
 * snapshot pushes on Cloudflare; store writes in the demo). The live snapshot carries
 * `liveMatches`, so useLiveMatches() needs no request while a fresh one is here.
 */
import { BACKEND } from '@/lib/backend';
import { del, get, patch, post } from '@/lib/cloudflare/api';
import { getLiveSnapshot } from '@/lib/cloudflare/liveCache';
import { subscribeTopic } from '@/lib/cloudflare/realtime';
import { demoMatchday, subscribeLocalStore } from '@/lib/supabase/dataService';
import { getMatchLineups, lineupsAvailable } from './lineupApi';
import type { LiveAction } from './clock';
import type { Lineup, LiveMatch } from './contract';
import type { BadmintonProgressResult } from '@/lib/sport/badmintonProgress';
import type {
  BadmintonActionBody,
  BadmintonActionResult,
  BadmintonDrawResult,
  EventBody,
  EventResult,
  LiveActionResult,
  RefereeBoard,
  RefereeLink,
  RefereeSummary,
} from './refereeTypes';

const CLOUD = BACKEND === 'cloudflare';
const enc = encodeURIComponent;

/** Run a demo call as a promise (its errors reject, like the API's). */
const demo = <T,>(fn: () => T): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (e) {
    return Promise.reject(e);
  }
};

export type MatchLineups = { home: Lineup | null; away: Lineup | null };

/** Lineups of a match from the lineup module's API, in either shape it may answer with. */
function normaliseLineups(raw: unknown, home: string | null, away: string | null): MatchLineups | null {
  if (!raw || typeof raw !== 'object') return null;
  const list: Lineup[] = Array.isArray(raw)
    ? (raw as Lineup[])
    : 'home' in (raw as object) || 'away' in (raw as object)
      ? ([(raw as MatchLineups).home, (raw as MatchLineups).away].filter(Boolean) as Lineup[])
      : Array.isArray((raw as { lineups?: unknown }).lineups)
        ? ((raw as { lineups: Lineup[] }).lineups)
        : [];
  const by = (team: string | null) => (team ? list.find(l => l?.team_id === team) ?? null : null);
  return { home: by(home), away: by(away) };
}

export const liveApi = {
  /** The referee console's data (admins and referees). */
  board(tournamentId: string): Promise<RefereeBoard> {
    return CLOUD ? get<RefereeBoard>(`/api/tournaments/${enc(tournamentId)}/referee`) : demo(() => demoMatchday.board(tournamentId));
  },

  /** Matches live, at a break, or ended in the last 10 minutes. */
  liveMatches(tournamentId: string): Promise<LiveMatch[]> {
    return CLOUD ? get<LiveMatch[]>(`/api/tournaments/${enc(tournamentId)}/live-matches`) : demo(() => demoMatchday.liveMatches(tournamentId));
  },

  /** One match (any status). */
  match(matchId: string): Promise<LiveMatch> {
    return CLOUD ? get<LiveMatch>(`/api/matches/${enc(matchId)}/live`) : demo(() => demoMatchday.matchLive(matchId));
  },

  /** start | pause | resume | half_time | second_half | extra_time | shootout | end ({home_pens, away_pens}) | reopen */
  action(matchId: string, action: LiveAction, extra: { home_pens?: number | null; away_pens?: number | null } = {}): Promise<LiveActionResult> {
    return CLOUD
      ? post<LiveActionResult>(`/api/matches/${enc(matchId)}/live`, { action, ...extra })
      : demo(() => demoMatchday.liveAction(matchId, action, extra));
  },

  addEvent(matchId: string, body: EventBody): Promise<EventResult> {
    return CLOUD ? post<EventResult>(`/api/matches/${enc(matchId)}/events`, body) : demo(() => demoMatchday.addEvent(matchId, body));
  },

  updateEvent(matchId: string, eventId: string, body: EventBody): Promise<EventResult> {
    return CLOUD
      ? patch<EventResult>(`/api/matches/${enc(matchId)}/events/${enc(eventId)}`, body)
      : demo(() => demoMatchday.updateEvent(matchId, eventId, body));
  },

  deleteEvent(matchId: string, eventId: string): Promise<{ success: boolean; live: LiveMatch | null }> {
    return CLOUD
      ? del<{ success: boolean; live: LiveMatch | null }>(`/api/matches/${enc(matchId)}/events/${enc(eventId)}`)
      : demo(() => demoMatchday.deleteEvent(matchId, eventId));
  },

  // ---- badminton (worker/routes/badminton.ts; the demo: same rules in demoReferee.ts)

  /** Scorer action: start (first_server) | rally (side, seq) | undo (seq) | retire (side) | reopen. */
  badminton(matchId: string, body: BadmintonActionBody): Promise<BadmintonActionResult> {
    return CLOUD ? post<BadmintonActionResult>(`/api/matches/${enc(matchId)}/badminton`, body) : demo(() => demoMatchday.badminton(matchId, body));
  },

  /** Admins: round 1 of a category from its entries (in entry order, or shuffled). */
  badmintonDraw(tournamentId: string, category: string, order: 'as_entered' | 'shuffle' = 'as_entered'): Promise<BadmintonDrawResult> {
    return CLOUD
      ? post<BadmintonDrawResult>(`/api/tournaments/${enc(tournamentId)}/badminton/draw`, { category, order })
      : demo(() => demoMatchday.badmintonDraw(tournamentId, category, order));
  },

  /** Admins: run a category's progression again (next round / champion; idempotent). */
  badmintonAdvance(tournamentId: string, category: string): Promise<{ success: boolean; progress: BadmintonProgressResult }> {
    return CLOUD
      ? post<{ success: boolean; progress: BadmintonProgressResult }>(`/api/tournaments/${enc(tournamentId)}/badminton/advance`, { category })
      : demo(() => demoMatchday.badmintonAdvance(tournamentId, category));
  },

  /**
   * The match's lineups when the captains set them (lineup module, src/lib/matchday/lineupApi.ts:
   * the Worker on Cloudflare, the local store in the demo). Null when there are none or the
   * module is unavailable (Supabase, an old Worker).
   */
  async lineups(matchId: string, home: string | null, away: string | null): Promise<MatchLineups | null> {
    if (!lineupsAvailable) return null;
    try {
      return normaliseLineups(await getMatchLineups(matchId), home, away);
    } catch {
      return null;
    }
  },

  // ---- referee links (owner and co-admins)
  listReferees(tournamentId: string): Promise<RefereeSummary[]> {
    return CLOUD ? get<RefereeSummary[]>(`/api/tournaments/${enc(tournamentId)}/referees`) : demo(() => demoMatchday.listReferees(tournamentId));
  },
  createReferee(tournamentId: string, label?: string): Promise<RefereeLink> {
    return CLOUD
      ? post<RefereeLink>(`/api/tournaments/${enc(tournamentId)}/referees`, { label: label ?? '' })
      : demo(() => demoMatchday.createReferee(tournamentId, label));
  },
  refereeLink(tournamentId: string, userId: string): Promise<RefereeLink> {
    return CLOUD
      ? post<RefereeLink>(`/api/tournaments/${enc(tournamentId)}/referees/${enc(userId)}/link`)
      : demo(() => demoMatchday.refereeLink(tournamentId, userId));
  },
  revokeReferee(tournamentId: string, userId: string): Promise<{ success: boolean }> {
    return CLOUD
      ? del<{ success: boolean }>(`/api/tournaments/${enc(tournamentId)}/referees/${enc(userId)}`)
      : demo(() => demoMatchday.revokeReferee(tournamentId, userId));
  },
};

/**
 * Calls `onUpdate` after any match write of the tournament (and after a reconnect). Returns the
 * unsubscribe function.
 */
export function subscribeLive(tournamentId: string, onUpdate: () => void): () => void {
  if (!CLOUD) return subscribeLocalStore(onUpdate);
  const a = subscribeTopic(tournamentId, 'matches', onUpdate);
  const b = subscribeTopic(tournamentId, 'auction', onUpdate);
  return () => {
    a();
    b();
  };
}

/** The live matches of the pushed snapshot (Cloudflare), or null when this tab has none. */
export function snapshotLiveMatches(tournamentId: string): LiveMatch[] | null {
  if (!CLOUD) return null;
  return getLiveSnapshot(tournamentId)?.liveMatches ?? null;
}
