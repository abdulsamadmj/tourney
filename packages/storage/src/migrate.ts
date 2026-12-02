/**
 * Migration helpers: copy objects between two drivers in small batches and verify every copy.
 * They NEVER delete from the source: the app flips each D1 row's `backend_id` after a verified
 * copy, and deletes platform copies after a grace period (tenant buckets only with consent).
 *
 * Batch size: each cross-provider copy costs about two external subrequests (GET + PUT, plus a HEAD
 * to verify), so ~20 objects fit the Workers Free limit of 50 external subrequests per invocation.
 */
import { isStorageError } from './errors.js';
import type { StorageDriver } from './types.js';
import { sha256Hex } from './util.js';

export const DEFAULT_MIGRATION_BATCH = 20;

export interface MigrationItem {
  key: string;
  size?: number;
}

export interface MigrationPlan {
  total: number;
  totalBytes: number;
  batchSize: number;
  /** Keys grouped into batches, in order. Each batch is one cron tick / queue message. */
  batches: string[][];
}

/** Pure: groups keys into batches, skipping keys already done. */
export function planMigration(
  items: readonly (MigrationItem | string)[],
  o: { batchSize?: number; done?: Iterable<string> } = {},
): MigrationPlan {
  const batchSize = Math.max(1, Math.floor(o.batchSize ?? DEFAULT_MIGRATION_BATCH));
  const done = new Set(o.done ?? []);
  const seen = new Set<string>();
  const todo: MigrationItem[] = [];
  for (const it of items) {
    const item = typeof it === 'string' ? { key: it } : it;
    if (done.has(item.key) || seen.has(item.key)) continue;
    seen.add(item.key);
    todo.push(item);
  }
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += batchSize) batches.push(todo.slice(i, i + batchSize).map((t) => t.key));
  return { total: todo.length, totalBytes: todo.reduce((s, t) => s + (t.size ?? 0), 0), batchSize, batches };
}

export type CopyStatus = 'copied' | 'already_present' | 'missing_source' | 'verify_failed' | 'error';

export interface CopyResult {
  key: string;
  status: CopyStatus;
  size?: number;
  /** How the copy was verified. */
  verifiedBy?: 'etag' | 'sha256';
  /** Stable error code for `error` / `verify_failed`. */
  errorCode?: string;
}

export interface CopyBatchOptions {
  /** Maximum keys processed in this call; the rest come back in `remaining`. Default 20. */
  batchSize?: number;
  /** Parallel copies inside the batch (Workers allow 6 open connections). Default 4. */
  concurrency?: number;
  /** Skip keys whose destination already matches (size + hash). Default true. */
  skipExisting?: boolean;
  /** Map a source key to the destination key. Default identity. */
  destKey?: (key: string) => string;
  /** Preserve this Cache-Control on the copy. Default: the source's, else immutable. */
  cacheControl?: string;
}

export interface CopyBatchResult {
  results: CopyResult[];
  copied: number;
  failed: number;
  /** Keys not attempted because they exceeded `batchSize`. */
  remaining: string[];
}

const MD5_HEX = /^[0-9a-f]{32}$/i;

/**
 * Copies up to `batchSize` keys from `src` to `dst`, then verifies each copy by size plus ETag
 * (when both sides report the same plain MD5-style ETag) or else by re-reading the destination and
 * comparing SHA-256. Returns a status per key. Never calls `src.delete`.
 */
export async function copyBatch(
  src: StorageDriver,
  dst: StorageDriver,
  keys: readonly string[],
  o: CopyBatchOptions = {},
): Promise<CopyBatchResult> {
  const batchSize = Math.max(1, Math.floor(o.batchSize ?? DEFAULT_MIGRATION_BATCH));
  const concurrency = Math.max(1, Math.min(6, o.concurrency ?? 4));
  const work = keys.slice(0, batchSize);
  const remaining = keys.slice(batchSize);
  const destKey = o.destKey ?? ((k: string) => k);
  const results: CopyResult[] = new Array(work.length);

  const copyOne = async (key: string): Promise<CopyResult> => {
    try {
      const obj = await src.get(key);
      if (!obj) return { key, status: 'missing_source' };
      const bytes = new Uint8Array(await obj.arrayBuffer());
      const srcHash = await sha256Hex(bytes);
      const target = destKey(key);

      if (o.skipExisting !== false) {
        const existing = await dst.head(target);
        if (existing && existing.size === bytes.byteLength) {
          const back = await dst.get(target);
          if (back && (await sha256Hex(new Uint8Array(await back.arrayBuffer()))) === srcHash) {
            return { key, status: 'already_present', size: bytes.byteLength, verifiedBy: 'sha256' };
          }
        }
      }

      const put = await dst.put(target, bytes, {
        contentType: obj.contentType ?? 'application/octet-stream',
        cacheControl: o.cacheControl ?? obj.cacheControl ?? 'public, max-age=31536000, immutable',
      });

      const head = await dst.head(target);
      if (!head || head.size !== bytes.byteLength) {
        return { key, status: 'verify_failed', size: bytes.byteLength, errorCode: 'size_mismatch' };
      }
      const srcEtag = obj.etag;
      const dstEtag = head.etag ?? put.etag;
      if (srcEtag && dstEtag && MD5_HEX.test(srcEtag) && srcEtag.toLowerCase() === dstEtag.toLowerCase()) {
        return { key, status: 'copied', size: bytes.byteLength, verifiedBy: 'etag' };
      }
      const back = await dst.get(target);
      if (!back) return { key, status: 'verify_failed', size: bytes.byteLength, errorCode: 'missing_after_put' };
      const dstHash = await sha256Hex(new Uint8Array(await back.arrayBuffer()));
      if (dstHash !== srcHash) return { key, status: 'verify_failed', size: bytes.byteLength, errorCode: 'hash_mismatch' };
      return { key, status: 'copied', size: bytes.byteLength, verifiedBy: 'sha256' };
    } catch (e) {
      return { key, status: 'error', errorCode: isStorageError(e) ? e.code : 'unknown' };
    }
  };

  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, work.length) }, async () => {
    while (next < work.length) {
      const i = next++;
      results[i] = await copyOne(work[i]!);
    }
  });
  await Promise.all(workers);

  const copied = results.filter((r) => r.status === 'copied' || r.status === 'already_present').length;
  return { results, copied, failed: results.length - copied, remaining };
}

