/**
 * Where a tournament's media lives (docs/design/AUTH_PLATFORM_PLAN.md 3.3, storage hook), for the
 * platform console's tournaments list.
 *
 * Platform R2 counters come from tournaments.media_bytes / media_count (kept by
 * worker/routes/media.ts). A tournament that connected its own bucket (bring-your-own storage,
 * worker/storage) reports the provider, status, last test, and the files and bytes in that bucket.
 *
 * Usage from the tournaments list query (one row per tournament `t`):
 *
 *   SELECT t.*, ${STORAGE_INFO_COLUMNS} FROM tournaments t ...
 *   rows.map(r => ({ ..., storage: storageInfo(r) }))
 *
 * Without those columns the row reads as platform R2 (the phase-2 behaviour).
 */
import type { StorageBackendInfo } from '../../src/types/storage';
import { providerName } from '../storage/backends';
import { PLATFORM_BACKEND_ID } from '../storage/policy';

/**
 * SQL select-list fragment for a tournaments query aliased `t`: the current bucket (JSON) and the
 * files / bytes stored in it (JSON). Two indexed subqueries per row.
 */
export const STORAGE_INFO_COLUMNS = `
  (SELECT json_object('provider', b.provider, 'status', b.status, 'mode', b.mode,
                      'last_verified_at', b.last_verified_at, 'last_error_code', b.last_error_code, 'id', b.id)
     FROM storage_backends b WHERE b.tournament_id = t.id AND b.status != 'disabled') AS storage_backend,
  (SELECT json_object('objects', COUNT(*), 'bytes', COALESCE(SUM(m.size), 0))
     FROM media_objects m WHERE m.tournament_id = t.id AND m.status = 'active' AND m.backend_id != '${PLATFORM_BACKEND_ID}'
       AND m.backend_id = (SELECT b2.id FROM storage_backends b2 WHERE b2.tournament_id = t.id AND b2.status != 'disabled')) AS storage_usage`;

export interface StorageInfoRow {
  media_bytes?: number | null;
  media_count?: number | null;
  /** JSON from STORAGE_INFO_COLUMNS (or an already parsed object). */
  storage_backend?: string | Record<string, unknown> | null;
  storage_usage?: string | Record<string, unknown> | null;
}

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function obj(v: string | Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!v) return null;
  if (typeof v === 'object') return v;
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function storageInfo(row: StorageInfoRow): StorageBackendInfo {
  const platform = { bytes: n(row.media_bytes), objects: n(row.media_count) };
  const b = obj(row.storage_backend);
  const status = b?.status;
  // A saved bucket that was never switched on does not take uploads yet: still platform R2.
  if (!b || (status !== 'active' && status !== 'degraded' && status !== 'failed')) {
    return { backend: 'platform-r2', health: 'ok', ...platform };
  }
  const usage = obj(row.storage_usage);
  const provider = String(b.provider ?? 'generic');
  return {
    backend: 'byo',
    provider: provider as Extract<StorageBackendInfo, { backend: 'byo' }>['provider'],
    provider_name: providerName(provider),
    status,
    health: status === 'active' ? 'ok' : status === 'degraded' ? 'degraded' : 'unreachable',
    mode: b.mode === 'public' ? 'public' : 'private',
    checked_at: typeof b.last_verified_at === 'string' ? b.last_verified_at : null,
    last_error_code: typeof b.last_error_code === 'string' ? b.last_error_code : null,
    bytes: n(usage?.bytes),
    objects: n(usage?.objects),
    platform_bytes: platform.bytes,
    platform_objects: platform.objects,
  };
}
