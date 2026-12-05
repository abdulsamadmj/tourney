/**
 * The rules of the server-side link preview renderer (worker/og/renderer.ts), kept pure so they are
 * unit-tested (worker/__tests__/ogPolicy.test.ts): the daily Browser Run budget and who may spend
 * it, the new-browser interval, de-duplication of identical renders, the cron batch bound, and how
 * a failure is classified.
 *
 * Workers Free (https://developers.cloudflare.com/browser-rendering/platform/limits/): 10 minutes
 * of browser time a day, 3 concurrent browsers, 1 new browser every 20 s, 60 s idle timeout; over
 * the daily limit every launch answers 429 until the next UTC day.
 */
import { OG_KINDS, type OgKind } from '../../src/lib/og/contract';

/** Workers Free: 10 minutes of browser time per UTC day. */
export const DAILY_BROWSER_MS = 10 * 60_000;
/** Workers Free: one new browser every 20 s. */
export const NEW_BROWSER_INTERVAL_MS = 20_000;
/** A crawler's image request waits this long for a render, then gets the fallback. */
export const REQUEST_DEADLINE_MS = 8_000;
/**
 * The render a crawler started may go on this long (within the Worker's waitUntil): when it ends
 * after the crawler stopped waiting it is still stored, for the next fetch, instead of the browser
 * time being wasted.
 */
export const REQUEST_RENDER_MS = 25_000;
/** Background renders (pre-warm, cron, the manual refresh) may wait longer, e.g. for the launch interval. */
export const BACKGROUND_DEADLINE_MS = 30_000;
/** Keep a browser open this long after its last render, for the kinds a crawler asks for next. */
export const LINGER_MS = 1_500;
/** Pre-warm waits this long after a write, so a burst of edits is drawn once. */
export const PREWARM_DEBOUNCE_MS = 5_000;
/** Cron: at most this many images per run (every 30 minutes). */
export const CRON_MAX_IMAGES = 8;
/** Cron: tournaments looked at per run (most recently changed first). */
export const CRON_SCAN_LIMIT = 40;

export type RenderPurpose = 'request' | 'refresh' | 'prewarm' | 'cron';

/**
 * Share of the daily budget each purpose may use up to: crawlers (a link being shared now) get the
 * most, the cron the least, so background work can never starve a share and the 10 minutes are
 * never exhausted (the last 10 % stays unused as a margin for clock and accounting error).
 */
export const BUDGET_SHARE: Record<RenderPurpose, number> = { request: 0.9, refresh: 0.8, prewarm: 0.7, cron: 0.5 };

/** Whether a render for `purpose` may start when `usedMs` of today's browser time is spent. */
export function budgetAllows(purpose: RenderPurpose, usedMs: number, exhausted = false): boolean {
  if (exhausted) return false;
  return usedMs < DAILY_BROWSER_MS * BUDGET_SHARE[purpose];
}

/**
 * After a 429 "time limit exceeded for today", no launch is tried until the next UTC day or for an
 * hour, whichever comes first (an hour, in case the limit was raised: a refused launch costs no
 * browser time). The test renderer: 3 s, so one test of the quota does not stop the others.
 */
export const QUOTA_RETRY_MS = 60 * 60_000;
export function quotaRetryAt(now: number, test = false): number {
  if (test) return now + 3_000;
  const midnight = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
  return Math.min(midnight, now + QUOTA_RETRY_MS);
}

/** The UTC day a budget counter belongs to (the daily limit resets at 00:00 UTC). */
export const budgetDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * How long to wait before a new browser may be launched: the account's own answer
 * (`limits().timeUntilNextAllowedBrowserAcquisition`) when known, else our last launch + 20 s.
 */
export function launchWaitMs(now: number, lastLaunchAt: number | null, apiWaitMs?: number | null): number {
  if (typeof apiWaitMs === 'number' && Number.isFinite(apiWaitMs)) return Math.max(0, Math.ceil(apiWaitMs));
  if (!lastLaunchAt) return 0;
  return Math.max(0, lastLaunchAt + NEW_BROWSER_INTERVAL_MS - now);
}

/** A launch may wait if it still leaves this much time for the render itself. */
export const MIN_RENDER_MS = 3_000;
export const canWaitForLaunch = (waitMs: number, now: number, deadline: number) => now + waitMs + MIN_RENDER_MS <= deadline;

/** Identical renders (same tournament, kind and input hash) share one promise while it runs. */
export class InFlight<T> {
  private readonly running = new Map<string, Promise<T>>();

  get size(): number {
    return this.running.size;
  }

  has(key: string): boolean {
    return this.running.has(key);
  }

  run(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.running.get(key);
    if (existing) return existing;
    const p = (async () => {
      try {
        return await fn();
      } finally {
        this.running.delete(key);
      }
    })();
    this.running.set(key, p);
    return p;
  }
}

/**
 * Kinds queued for a tournament's pre-warm after another write: `undefined` = nothing queued yet,
 * `null` = every kind (wins over any list), else the union.
 */
export function mergePendingKinds(prev: OgKind[] | null | undefined, next: OgKind[] | null): OgKind[] | null {
  if (prev === undefined) return next;
  if (prev === null || next === null) return null;
  return OG_KINDS.filter(k => prev.includes(k) || next.includes(k));
}

export const renderKey = (tournamentId: string, kind: OgKind, hash: string) => `${tournamentId}:${kind}:${hash}`;

export interface CronCandidate {
  tournamentId: string;
  /** Effective kinds whose stored image is missing or stale, in OG_KINDS order. */
  stale: OgKind[];
}

/**
 * The cron's work for one run: candidates in order (most recently changed first), whole kinds, at
 * most `max` images in total; a tournament that does not fit whole is cut (the next run continues).
 */
export function cronBatch(candidates: CronCandidate[], max = CRON_MAX_IMAGES): { tournamentId: string; kinds: OgKind[] }[] {
  const out: { tournamentId: string; kinds: OgKind[] }[] = [];
  let left = Math.max(0, Math.floor(max));
  for (const c of candidates) {
    if (left <= 0) break;
    const kinds = OG_KINDS.filter(k => c.stale.includes(k)).slice(0, left);
    if (!kinds.length) continue;
    out.push({ tournamentId: c.tournamentId, kinds });
    left -= kinds.length;
  }
  return out;
}

/** Why a render did not produce an image. `quota`: today's browser time is used up (429 until 00:00 UTC). */
export type RenderFailure = 'quota' | 'rate' | 'timeout' | 'budget' | 'failed';

/** Classifies an error from Browser Run / puppeteer (or the test renderer). */
export function classifyRenderError(e: unknown): RenderFailure {
  const msg = (e instanceof Error ? `${e.name} ${e.message}` : String(e)).toLowerCase();
  if (/time limit|limit exceeded for today|daily/.test(msg)) return 'quota';
  if (/\b429\b|too many|rate limit/.test(msg)) return 'rate';
  if (/timeout|timed out|deadline|ms exceeded/.test(msg)) return 'timeout';
  return 'failed';
}

/** Sends `p` but gives up waiting after `ms` (the work itself goes on). */
export function withDeadline<T>(p: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(onTimeout()), Math.max(0, ms));
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}
