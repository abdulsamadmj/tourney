/**
 * Platform caps and D1 rate limiting (docs/design/MULTI_TENANT.md section 6.2).
 *
 * Rate limits are sliding windows counted in the `rate_events` table (migration 0005): one batched
 * COUNT per guarded request and one INSERT per rule when the request is allowed. Exact and global,
 * unlike the Workers Rate Limiting binding (per location, 10 s / 60 s windows only).
 */
import type { Ctx } from './context';
import { HttpError } from './http';
import { getSettings } from './platform/settings';
import { APP_LIMITS, TIMER_SECONDS_DEFAULT, TIMER_SECONDS_MAX, TIMER_SECONDS_MIN } from '../src/lib/tournament/limits';

export { APP_LIMITS, TIMER_SECONDS_DEFAULT, TIMER_SECONDS_MAX, TIMER_SECONDS_MIN };

const HOUR = 3600;
const DAY = 86_400;
const MB = 1024 * 1024;

// ---------------------------------------------------------------- sign-up (a first Google sign-in)
export const SIGNUPS_PER_IP_HOUR = 3;
export const SIGNUPS_PER_IP_DAY = 10;
/** Circuit breaker for the whole platform. */
export const SIGNUPS_GLOBAL_DAY = 200;

// ---------------------------------------------------------------- tournaments and members
export const TOURNAMENT_CREATES_PER_USER_DAY = 5;
/** Owned tournaments per account. */
export const MAX_TOURNAMENTS_PER_ACCOUNT = APP_LIMITS.tournaments_per_account;
/** Owner + admin memberships per account (accept invite). */
export const MAX_MEMBERSHIPS_PER_ACCOUNT = 20;
/** Admin members per tournament, not counting the owner. */
export const MAX_CO_ADMINS_PER_TOURNAMENT = APP_LIMITS.co_admins_per_tournament;
export const MAX_OPEN_MEMBER_INVITES = 5;
export const MEMBER_INVITES_PER_USER_DAY = 20;
/** Co-admin invite links: single use, this many days. */
export const MEMBER_INVITE_TTL_DAYS = 7;

// ---------------------------------------------------------------- content
export const MAX_TEAMS_PER_TOURNAMENT = APP_LIMITS.teams_per_tournament;
/** Badminton entries (teams of one or two players): this cap instead of MAX_TEAMS_PER_TOURNAMENT. */
export { BADMINTON_ENTRIES_MAX } from '../src/lib/tournament/limits';
export const MAX_PLAYERS_PER_TOURNAMENT = APP_LIMITS.players_per_tournament;
export const MAX_MEDIA_BYTES_PER_TOURNAMENT = 100 * MB;
export const MAX_MEDIA_OBJECTS_PER_TOURNAMENT = 600;
/** R2 free is 10 GB; leave headroom. Checked with SELECT SUM(media_bytes) FROM tournaments. */
export const GLOBAL_MEDIA_CAP_BYTES = 8 * 1024 * MB;

// ---------------------------------------------------------------- live auctions
/** Auctions `active` and updated within LIVE_AUCTION_WINDOW_HOURS, platform-wide. */
export const MAX_LIVE_AUCTIONS = 4;
export const LIVE_AUCTION_WINDOW_HOURS = 6;

// ---------------------------------------------------------------- rate buckets
/** `rate_events.bucket` names. Keys: an IP, a user id, or '*' for global counters. */
export const RATE_BUCKETS = {
  signupIp: 'signup_ip',
  signupGlobal: 'signup_global',
  tournamentCreate: 'tournament_create',
  memberInvite: 'member_invite',
  oauthStart: 'oauth_start',
  narrationClip: 'narration_clip',
  soundStore: 'sound_store',
  soundSearch: 'sound_search',
  wrappedTrack: 'wrapped_track',
  ogImage: 'og_image',
  ogRefresh: 'og_refresh',
} as const;

/** POST /api/auth/google/start with intent `continue`: per IP per hour. */
export const OAUTH_STARTS_PER_IP_HOUR = 20;

/**
 * The rules a Google sign-up (the callback creating an account) applies, in order.
 * `globalMax`: the platform setting signups_global_day (effectiveLimits), default SIGNUPS_GLOBAL_DAY.
 * A global maximum of 0 pauses sign-ups.
 */
export function signupRateRules(ip: string, globalMax: number = SIGNUPS_GLOBAL_DAY): RateRule[] {
  return [
    { bucket: RATE_BUCKETS.signupGlobal, key: '*', max: globalMax, windowSec: DAY, message: 'Sign-ups are paused, try tomorrow.' },
    { bucket: RATE_BUCKETS.signupIp, key: ip, max: SIGNUPS_PER_IP_HOUR, windowSec: HOUR },
    { bucket: `${RATE_BUCKETS.signupIp}_day`, key: ip, max: SIGNUPS_PER_IP_DAY, windowSec: DAY },
  ];
}

export const oauthStartRateRule = (ip: string): RateRule => ({
  bucket: RATE_BUCKETS.oauthStart,
  key: ip,
  max: OAUTH_STARTS_PER_IP_HOUR,
  windowSec: HOUR,
});

export interface EffectiveLimits {
  tournaments_per_account: number;
  max_live_auctions: number;
  signups_global_day: number;
}

/**
 * Limits that have a platform setting (platform_settings, console) read it; the constants above
 * are the defaults. One settings query per request (cached).
 */
export async function effectiveLimits(c: Pick<Ctx, 'env'>): Promise<EffectiveLimits> {
  const s = await getSettings(c);
  return { tournaments_per_account: s.tournaments_per_account, max_live_auctions: s.max_live_auctions, signups_global_day: s.signups_global_day };
}

export const tournamentCreateRateRule = (userId: string): RateRule => ({
  bucket: RATE_BUCKETS.tournamentCreate,
  key: userId,
  max: TOURNAMENT_CREATES_PER_USER_DAY,
  windowSec: DAY,
});

export const memberInviteRateRule = (userId: string): RateRule => ({
  bucket: RATE_BUCKETS.memberInvite,
  key: userId,
  max: MEMBER_INVITES_PER_USER_DAY,
  windowSec: DAY,
});

/** New commentary clips stored per tournament per day (worker/routes/narration.ts; a full render is about 730). */
export const NARRATION_CLIPS_PER_TOURNAMENT_DAY = 3000;

export const narrationClipRateRule = (tournamentId: string): RateRule => ({
  bucket: RATE_BUCKETS.narrationClip,
  key: tournamentId,
  max: NARRATION_CLIPS_PER_TOURNAMENT_DAY,
  windowSec: DAY,
  message: 'Too many new commentary clips today for this tournament. Try again tomorrow.',
});

/** Soundboard (worker/routes/soundboard.ts): new sounds stored per tournament per day (imports + uploads). */
export const SOUNDS_STORED_PER_TOURNAMENT_DAY = 100;
/** Most stored sound files per tournament (a board has at most 24 pads; the rest is spare). */
export const MAX_SOUNDS_PER_TOURNAMENT = 200;
/** myinstants searches per organiser per hour (cached answers count too). */
export const SOUND_SEARCHES_PER_USER_HOUR = 300;
/**
 * Sound files a duplicate copies to the new tournament (worker/routes/duplicate.ts): an R2 get and
 * put each, so 12 files are 24 subrequests next to the handful of D1 calls (Workers Free: 50).
 */
export const MAX_DUPLICATE_SOUND_COPIES = 12;

/** New Auction Wrapped music tracks (up to 8 MB each) stored per tournament per day, and kept per tournament. */
export const WRAPPED_TRACKS_PER_TOURNAMENT_DAY = 10;
export const MAX_WRAPPED_TRACKS_PER_TOURNAMENT = 5;

export const wrappedTrackRateRule = (tournamentId: string): RateRule => ({
  bucket: RATE_BUCKETS.wrappedTrack,
  key: tournamentId,
  max: WRAPPED_TRACKS_PER_TOURNAMENT_DAY,
  windowSec: DAY,
  message: 'Too many music uploads today for this tournament. Try again tomorrow.',
});

/** Link preview images (worker/routes/og.ts): new images stored per tournament per hour (4 kinds, redrawn on changes). */
export const OG_IMAGES_PER_TOURNAMENT_HOUR = 30;

export const ogImageRateRule = (tournamentId: string): RateRule => ({
  bucket: RATE_BUCKETS.ogImage,
  key: tournamentId,
  max: OG_IMAGES_PER_TOURNAMENT_HOUR,
  windowSec: HOUR,
  message: 'Too many link preview updates for this tournament. Try again in a while.',
});

/** Settings > Link previews > "Refresh link previews" (a server re-render, worker/routes/og.ts): per tournament per hour. */
export const OG_REFRESHES_PER_TOURNAMENT_HOUR = 6;

export const ogRefreshRateRule = (tournamentId: string): RateRule => ({
  bucket: RATE_BUCKETS.ogRefresh,
  key: tournamentId,
  max: OG_REFRESHES_PER_TOURNAMENT_HOUR,
  windowSec: HOUR,
  message: 'The link previews were refreshed several times in the last hour. Try again later.',
});

export const soundStoreRateRule = (tournamentId: string): RateRule => ({
  bucket: RATE_BUCKETS.soundStore,
  key: tournamentId,
  max: SOUNDS_STORED_PER_TOURNAMENT_DAY,
  windowSec: DAY,
  message: 'Too many new sounds today for this tournament. Try again tomorrow.',
});

export const soundSearchRateRule = (userId: string): RateRule => ({
  bucket: RATE_BUCKETS.soundSearch,
  key: userId,
  max: SOUND_SEARCHES_PER_USER_HOUR,
  windowSec: HOUR,
  message: 'Too many sound searches. Try again in a while.',
});

export interface RateRule {
  bucket: string;
  key: string;
  max: number;
  windowSec: number;
  /** Message of the 429 when this rule trips (default: "Too many requests, try again later."). */
  message?: string;
}

/** Whether the request targets localhost / 127.0.0.1 (wrangler dev, tests). */
export function isLocalRequest(c: Pick<Ctx, 'url'>): boolean {
  const host = c.url.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/** True when RATE_LIMITS === 'off' and the request host is localhost / 127.0.0.1. */
export function rateLimitsOff(c: Pick<Ctx, 'url' | 'env'>): boolean {
  return (c.env.RATE_LIMITS ?? '').trim().toLowerCase() === 'off' && isLocalRequest(c);
}

/**
 * Counts each rule in one batch; throws 429 `rate_limited` on the first exceeded rule; otherwise
 * records one event per rule (second batch). A no-op when rateLimitsOff(c), unless `always` (the
 * recovery link: no off switch).
 */
export async function enforceRate(c: Ctx, rules: RateRule[], opts: { always?: boolean } = {}): Promise<void> {
  if (!rules.length || (!opts.always && rateLimitsOff(c))) return;
  const db = c.env.DB;
  const now = Date.now();
  const counts = await db.batch<{ n: number }>(
    rules.map(r =>
      db
        .prepare('SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ? AND at > ?')
        .bind(r.bucket, r.key, new Date(now - r.windowSec * 1000).toISOString()),
    ),
  );
  rules.forEach((r, i) => {
    if ((counts[i]?.results[0]?.n ?? 0) >= r.max) {
      throw new HttpError(429, r.message ?? 'Too many requests, try again later.', 'rate_limited', { bucket: r.bucket, retry_after_sec: r.windowSec });
    }
  });
  const at = new Date(now).toISOString();
  await db.batch(rules.map(r => db.prepare('INSERT INTO rate_events (bucket, key, at) VALUES (?, ?, ?)').bind(r.bucket, r.key, at)));
}
