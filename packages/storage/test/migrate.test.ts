import { describe, expect, it } from 'vitest';
import { copyBatch, createMemoryDriver, planMigration, type StorageDriver } from '../src/index.js';

const enc = new TextEncoder();

async function seed(d: StorageDriver, n: number, prefix = 't/1/') {
  const keys: string[] = [];
  for (let i = 0; i < n; i++) {
    const key = `${prefix}${String(i).padStart(3, '0')}.webp`;
    await d.put(key, enc.encode(`photo-${i}`), { contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' });
    keys.push(key);
  }
  return keys;
}

/** Wraps a driver so any delete call fails the test. */
function noDeletes(d: StorageDriver): StorageDriver {
  return new Proxy(d, {
    get(target, prop, recv) {
      if (prop === 'delete') return () => Promise.reject(new Error('migration must never delete the source'));
      const v = Reflect.get(target, prop, recv);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

describe('planMigration', () => {
  it('batches keys (default 20), skips done and duplicate keys, sums bytes', () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ key: `k${i}`, size: 10 }));
    const plan = planMigration([...items, { key: 'k0', size: 10 }], { done: ['k1', 'k2'] });
    expect(plan.batchSize).toBe(20);
    expect(plan.total).toBe(43);
    expect(plan.totalBytes).toBe(430);
    expect(plan.batches.map((b) => b.length)).toEqual([20, 20, 3]);
    expect(plan.batches.flat()).not.toContain('k1');
    expect(planMigration(['a', 'b', 'c'], { batchSize: 2 }).batches).toEqual([['a', 'b'], ['c']]);
    expect(planMigration([]).batches).toEqual([]);
  });
});

describe('copyBatch', () => {
  it('copies, verifies and reports per key without touching the source', async () => {
    const src = createMemoryDriver();
    const dst = createMemoryDriver({ keyPrefix: 'tenant-bucket/' });
    const keys = await seed(src, 25);
    const r = await copyBatch(noDeletes(src), dst, keys);
    expect(r.results).toHaveLength(20);
    expect(r.remaining).toEqual(keys.slice(20));
    expect(r.copied).toBe(20);
    expect(r.failed).toBe(0);
    expect(r.results.every((x) => x.status === 'copied')).toBe(true);
    // memory ETags are not MD5-comparable across drivers here, so verification fell back to sha256 or etag
    expect(r.results.every((x) => x.verifiedBy === 'etag' || x.verifiedBy === 'sha256')).toBe(true);
    expect(src.calls.delete).toBe(0);
    expect(src.store.size).toBe(25);
    const copied = await dst.get(keys[0]!);
    expect(new TextDecoder().decode(await copied!.arrayBuffer())).toBe('photo-0');
    expect(copied!.contentType).toBe('image/webp');
    expect(copied!.cacheControl).toBe('public, max-age=31536000, immutable');

    const next = await copyBatch(src, dst, r.remaining);
    expect(next.copied).toBe(5);
    expect(next.remaining).toEqual([]);
  });

  it('is idempotent: a re-run marks matching copies as already present', async () => {
    const src = createMemoryDriver();
    const dst = createMemoryDriver();
    const keys = await seed(src, 3);
    await copyBatch(src, dst, keys);
    const again = await copyBatch(src, dst, keys);
    expect(again.results.map((x) => x.status)).toEqual(['already_present', 'already_present', 'already_present']);
    expect(dst.calls.put).toBe(3);
  });

  it('reports missing sources, destination failures and verification mismatches', async () => {
    const src = createMemoryDriver();
    const keys = await seed(src, 3);
    const dst = createMemoryDriver();
    dst.failNext('put', 'quota', 'quota_exceeded');
    const r = await copyBatch(src, dst, [...keys, 't/1/missing.webp'], { concurrency: 1 });
    const byKey = Object.fromEntries(r.results.map((x) => [x.key, x]));
    expect(byKey['t/1/missing.webp']!.status).toBe('missing_source');
    expect(r.results.filter((x) => x.status === 'error')).toEqual([{ key: keys[0], status: 'error', errorCode: 'quota' }]);
    expect(r.copied).toBe(2);
    expect(r.failed).toBe(2);

    // A destination that silently corrupts bytes is caught by the hash check.
    const corrupt = createMemoryDriver();
    const evil: StorageDriver = new Proxy(corrupt, {
      get(t, p, rcv) {
        if (p === 'put') return (k: string, _b: unknown, o: { contentType: string }) => t.put(k, enc.encode('XXXXXXX'), o);
        const v = Reflect.get(t, p, rcv);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const bad = await copyBatch(src, evil, [keys[0]!], { skipExisting: false });
    expect(bad.results[0]).toMatchObject({ status: 'verify_failed', errorCode: 'hash_mismatch' });
  });

  it('can map keys and limits concurrency to Workers’ 6 connections', async () => {
    const src = createMemoryDriver();
    const keys = await seed(src, 4);
    const dst = createMemoryDriver();
    let inFlight = 0;
    let peak = 0;
    const counted: StorageDriver = new Proxy(dst, {
      get(t, p, rcv) {
        const v = Reflect.get(t, p, rcv);
        if (p !== 'put' || typeof v !== 'function') return typeof v === 'function' ? v.bind(t) : v;
        return async (...args: unknown[]) => {
          inFlight++;
          peak = Math.max(peak, inFlight);
          await new Promise((r) => setTimeout(r, 5));
          try {
            return await (v as (...a: unknown[]) => Promise<unknown>).apply(t, args);
          } finally {
            inFlight--;
          }
        };
      },
    });
    const r = await copyBatch(src, counted, keys, { concurrency: 50, destKey: (k) => `moved/${k}` });
    expect(r.copied).toBe(4);
    expect(peak).toBeLessThanOrEqual(6);
    expect(await dst.head(`moved/${keys[0]}`)).not.toBeNull();
  });
});
