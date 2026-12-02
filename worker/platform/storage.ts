/**
 * Where a tournament's media lives (docs/design/AUTH_PLATFORM_PLAN.md 3.3, storage hook).
 *
 * Today every tournament uses the platform R2 bucket; the counters come from tournaments.media_bytes
 * and media_count (kept by worker/routes/media.ts). The BYO-storage plan adds variants here
 * (`s3`, `r2-external` with a health check) without changing the console or the types' shape.
 */
import type { StorageBackendInfo } from '../../src/types/platform';

export function storageInfo(row: { media_bytes?: number | null; media_count?: number | null }): StorageBackendInfo {
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return { backend: 'platform-r2', health: 'ok', bytes: n(row.media_bytes), objects: n(row.media_count) };
}
