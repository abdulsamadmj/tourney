/**
 * Per-account and per-tournament caps that the SPA shows (AppConfig.limits). The Worker
 * enforces them in worker/limits.ts, which takes these values from here so the two can never
 * disagree. No imports beyond types: the Worker loads this file too.
 */
import type { AppLimits } from '../../types/tenancy';

export const APP_LIMITS: Readonly<AppLimits> = Object.freeze({
  tournaments_per_account: 3,
  teams_per_tournament: 32,
  players_per_tournament: 400,
  co_admins_per_tournament: 5,
});

/**
 * Badminton (docs/design/BADMINTON.md): an entry is a team of one or two players, so a tournament
 * of several categories has many more of them than a football tournament has squads. This cap
 * replaces teams_per_tournament (and settings.max_teams) for badminton.
 */
export const BADMINTON_ENTRIES_MAX = 256;

/** Bid clock bounds (auctions.timer_seconds) for the wizard and settings. */
export const TIMER_SECONDS_MIN = 10;
export const TIMER_SECONDS_MAX = 120;
export const TIMER_SECONDS_DEFAULT = 20;

/** Clock after each new bid (auctions.bid_reset_seconds). */
export const BID_RESET_SECONDS_MIN = 5;
export const BID_RESET_SECONDS_MAX = 120;
export const BID_RESET_SECONDS_DEFAULT = 15;
