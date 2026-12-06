/**
 * The bid clock and the AuctionRoom's automation timing, shared by the Worker (auto sell / auto
 * draw alarms) and the screens (countdowns), so both agree to the millisecond.
 *
 * A lot opens with `timer_seconds` on the clock; every new bid resets it to `bid_reset_seconds`.
 */
import { BID_RESET_SECONDS_DEFAULT } from '../tournament/limits';

export interface ClockFields {
  timer_seconds: number;
  bid_reset_seconds?: number | null;
  bid_count: number;
  timer_started_at: string | null;
  current_player_id: string | null;
}

/** Seconds on the clock for the current window: the opening time, or the reset after a bid. */
export function clockSeconds(a: Pick<ClockFields, 'timer_seconds' | 'bid_reset_seconds' | 'bid_count'>): number {
  if (a.bid_count > 0) return a.bid_reset_seconds && a.bid_reset_seconds > 0 ? a.bid_reset_seconds : BID_RESET_SECONDS_DEFAULT;
  return a.timer_seconds;
}

/** Epoch ms when the clock hits zero, or null when no player is in the ring / no clock runs. */
export function clockEndsAt(a: ClockFields): number | null {
  if (!a.current_player_id || !a.timer_started_at) return null;
  const started = Date.parse(a.timer_started_at);
  const secs = clockSeconds(a);
  return Number.isFinite(started) && secs > 0 ? started + secs * 1000 : null;
}

/** Auto sell waits this long past zero, so a bid placed at 0.0 s on a slow phone still lands first. */
export const AUTO_SELL_GRACE_MS = 600;

/** Auto draw waits this long after a sale / unsold, so the big screen can play the result. */
export const AUTO_DRAW_GAP_MS = 8000;

export interface AutomationFields extends ClockFields {
  status: 'pending' | 'active' | 'paused' | 'completed';
  current_bidder_team_id: string | null;
  auto_sell?: boolean | number | null;
  auto_draw?: boolean | number | null;
  /** When the ring last changed (sale, unsold, resume, toggling automation). */
  updated_at: string;
  /** auctions.phase (0010); absent / null = 'auction'. Automation only acts in the live auction. */
  phase?: string | null;
}

export type AutoAction = { kind: 'sell' | 'unsold' | 'draw'; at: number };

/**
 * What the room should do next on its own, and when (epoch ms), or null for nothing.
 * Only while the auction is active and in the live-auction phase: paused / pending / completed, the
 * randomiser round, the squad reveal and done never act.
 */
export function nextAutoAction(a: AutomationFields | null, poolLeft: number, tournamentStage?: string | null): AutoAction | null {
  if (!a || a.status !== 'active') return null;
  if (a.phase && a.phase !== 'auction') return null;
  if (a.current_player_id) {
    if (!a.auto_sell) return null;
    const ends = clockEndsAt(a);
    if (ends == null) return null;
    return { kind: a.current_bidder_team_id ? 'sell' : 'unsold', at: ends + AUTO_SELL_GRACE_MS };
  }
  // Auto draw stops once the tournament has moved on to the draws and matches (tournament_flow).
  if (!a.auto_draw || poolLeft <= 0 || (tournamentStage && tournamentStage !== 'setup')) return null;
  const since = Date.parse(a.updated_at);
  return { kind: 'draw', at: (Number.isFinite(since) ? since : 0) + AUTO_DRAW_GAP_MS };
}
