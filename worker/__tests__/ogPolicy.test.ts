/**
 * The link preview renderer's rules (worker/og/policy.ts): the daily Browser Run budget per purpose,
 * the new-browser interval, de-duplication of identical renders (the lock), the pre-warm queue
 * merge, the cron batch bound, failure classification and the request deadline. The Durable Object
 * that applies them (worker/og/renderer.ts) is exercised over HTTP in worker/__tests__/http/og.api.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  BUDGET_SHARE,
  CRON_MAX_IMAGES,
  DAILY_BROWSER_MS,
  InFlight,
  NEW_BROWSER_INTERVAL_MS,
  QUOTA_RETRY_MS,
  budgetAllows,
  budgetDay,
  canWaitForLaunch,
  classifyRenderError,
  cronBatch,
  launchWaitMs,
  mergePendingKinds,
  quotaRetryAt,
  renderKey,
  withDeadline,
} from '../og/policy';

describe('daily budget', () => {
  it('Workers Free: 10 minutes; crawlers may use the most, the cron the least, never all of it', () => {
    expect(DAILY_BROWSER_MS).toBe(600_000);
    expect(BUDGET_SHARE.request).toBeGreaterThan(BUDGET_SHARE.refresh);
    expect(BUDGET_SHARE.refresh).toBeGreaterThan(BUDGET_SHARE.prewarm);
    expect(BUDGET_SHARE.prewarm).toBeGreaterThan(BUDGET_SHARE.cron);
    for (const share of Object.values(BUDGET_SHARE)) expect(share).toBeLessThan(1);
  });

  it('a purpose stops at its share', () => {
    expect(budgetAllows('cron', 0)).toBe(true);
    expect(budgetAllows('cron', 299_999)).toBe(true);
    expect(budgetAllows('cron', 300_000)).toBe(false);
    expect(budgetAllows('prewarm', 300_000)).toBe(true);
    expect(budgetAllows('prewarm', 420_000)).toBe(false);
    expect(budgetAllows('request', 420_000)).toBe(true);
    expect(budgetAllows('request', 540_000)).toBe(false);
    expect(budgetAllows('request', 0, true)).toBe(false);
  });

  it('counts per UTC day', () => {
    expect(budgetDay(Date.UTC(2026, 11, 6, 23, 59, 59))).toBe('2026-12-06');
    expect(budgetDay(Date.UTC(2026, 11, 7, 0, 0, 0))).toBe('2026-12-07');
  });

  it('after a 429 "time limit": retried in an hour or at 00:00 UTC, whichever is first (3 s with the test renderer)', () => {
    const noon = Date.UTC(2026, 11, 6, 12, 0, 0);
    expect(quotaRetryAt(noon)).toBe(noon + QUOTA_RETRY_MS);
    const late = Date.UTC(2026, 11, 6, 23, 30, 0);
    expect(quotaRetryAt(late)).toBe(Date.UTC(2026, 11, 7));
    expect(quotaRetryAt(noon, true)).toBe(noon + 3_000);
  });
});

describe('new browsers', () => {
  it('one every 20 s (our own clock, or the account limits when known)', () => {
    expect(NEW_BROWSER_INTERVAL_MS).toBe(20_000);
    expect(launchWaitMs(100_000, null)).toBe(0);
    expect(launchWaitMs(100_000, 95_000)).toBe(15_000);
    expect(launchWaitMs(100_000, 70_000)).toBe(0);
    expect(launchWaitMs(100_000, 99_000, 0)).toBe(0); // the API says a launch is allowed now
    expect(launchWaitMs(100_000, null, 4_200.2)).toBe(4_201);
  });

  it('waits only when the render still fits before the deadline', () => {
    expect(canWaitForLaunch(2_000, 0, 8_000)).toBe(true);
    expect(canWaitForLaunch(6_000, 0, 8_000)).toBe(false);
    expect(canWaitForLaunch(15_000, 0, 30_000)).toBe(true);
  });
});

describe('the lock: identical renders share one', () => {
  it('runs once per key while in flight, then again', async () => {
    const f = new InFlight<number>();
    let runs = 0;
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    const job = async () => {
      runs++;
      await gate;
      return runs;
    };
    const key = renderKey('t1', 'tournament', 'abcd1234abcd1234');
    const all = Promise.all([f.run(key, job), f.run(key, job), f.run(key, job)]);
    expect(f.has(key)).toBe(true);
    // another kind or hash is another render
    const other = f.run(renderKey('t1', 'auction', 'abcd1234abcd1234'), async () => -1);
    release();
    expect(await all).toEqual([1, 1, 1]);
    expect(await other).toBe(-1);
    expect(runs).toBe(1);
    expect(f.size).toBe(0);
    expect(await f.run(key, job)).toBe(2);
  });

  it('a failure is shared too and releases the key', async () => {
    const f = new InFlight<number>();
    const boom = () => Promise.reject(new Error('boom'));
    await expect(Promise.all([f.run('k', boom), f.run('k', boom)])).rejects.toThrow('boom');
    expect(f.has('k')).toBe(false);
  });
});

describe('pre-warm queue', () => {
  it('merges the kinds of several writes; "every kind" wins', () => {
    expect(mergePendingKinds(undefined, ['auction'])).toEqual(['auction']);
    expect(mergePendingKinds(undefined, null)).toBeNull();
    expect(mergePendingKinds(['replay'], ['auction'])).toEqual(['auction', 'replay']);
    expect(mergePendingKinds(['auction'], null)).toBeNull();
    expect(mergePendingKinds(null, ['auction'])).toBeNull();
  });
});

describe('cron batch', () => {
  const c = (id: string, ...stale: ('tournament' | 'auction' | 'wrapped' | 'replay')[]) => ({ tournamentId: id, stale });

  it('at most CRON_MAX_IMAGES images per run, in order, whole kinds', () => {
    expect(CRON_MAX_IMAGES).toBe(8);
    const batch = cronBatch([c('a', 'tournament', 'auction'), c('b', 'replay', 'wrapped', 'auction', 'tournament'), c('c', 'tournament', 'auction', 'wrapped')]);
    expect(batch).toEqual([
      { tournamentId: 'a', kinds: ['tournament', 'auction'] },
      { tournamentId: 'b', kinds: ['tournament', 'auction', 'wrapped', 'replay'] },
      { tournamentId: 'c', kinds: ['tournament', 'auction'] },
    ]);
    expect(batch.reduce((n, b) => n + b.kinds.length, 0)).toBe(8);
  });

  it('skips tournaments with nothing stale; respects a smaller bound; zero draws nothing', () => {
    expect(cronBatch([c('a'), c('b', 'wrapped')], 3)).toEqual([{ tournamentId: 'b', kinds: ['wrapped'] }]);
    expect(cronBatch([c('a', 'tournament', 'auction')], 1)).toEqual([{ tournamentId: 'a', kinds: ['tournament'] }]);
    expect(cronBatch([c('a', 'tournament')], 0)).toEqual([]);
    expect(cronBatch([], 8)).toEqual([]);
  });

  it('a day of cron runs stays inside its share even if every run were full', () => {
    // 48 runs x 8 images x ~2.5 s would be 16 min: the budget share (not the batch) is the real cap,
    // which is why budgetAllows('cron') is checked before each image.
    expect(budgetAllows('cron', DAILY_BROWSER_MS * BUDGET_SHARE.cron)).toBe(false);
  });
});

describe('failures', () => {
  it('classifies Browser Run / puppeteer errors', () => {
    expect(classifyRenderError(new Error('429 Browser time limit exceeded for today'))).toBe('quota');
    expect(classifyRenderError(new Error('Unable to create new browser: code: 429: message: Too many requests'))).toBe('rate');
    expect(classifyRenderError(new Error('429 rate limit: next browser in 12000 ms'))).toBe('rate');
    expect(classifyRenderError(new Error('Waiting failed: 1000ms exceeded'))).toBe('timeout');
    expect(classifyRenderError(new Error('Navigation timeout of 8000 ms exceeded'))).toBe('timeout');
    expect(classifyRenderError(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBe('timeout');
    expect(classifyRenderError('renderer crashed')).toBe('failed');
  });

  it('the request stops waiting at the deadline; the work goes on', async () => {
    let finished = false;
    const slow = new Promise<string>(r => setTimeout(() => ((finished = true), r('done')), 60));
    expect(await withDeadline(slow, 10, () => 'gave up')).toBe('gave up');
    expect(await withDeadline(Promise.resolve('fast'), 1000, () => 'gave up')).toBe('fast');
    await slow;
    expect(finished).toBe(true);
  });
});
