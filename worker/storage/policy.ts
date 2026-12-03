/**
 * Pure rules of bring-your-own storage (unit-tested in worker/__tests__/storage.test.ts): where an
 * upload goes, how a backend's status moves, how a stored object is served, which way a copy runs.
 * No D1, no env, no I/O.
 */
import type { StorageErrorCode, TenantStorageStatus } from '../../src/types/storage';
import { DEFAULT_MAX_UPLOAD_BYTES } from './pkg';

/** backend_id of every object in the platform's own R2 bucket (binding MEDIA). */
export const PLATFORM_BACKEND_ID = 'platform-r2';

const MB = 1024 * 1024;
/**
 * Largest single upload: @tourney/storage's DEFAULT_MAX_UPLOAD_BYTES (1 MB), the one constant the
 * upload route, the package's validateUpload and the browser's resize step (src/lib/media/compress.ts)
 * share. Streamed, a 1 MB upload fits the Workers Free 10 ms CPU limit; a 1600 px photo is <= 450 KB.
 */
export const UPLOAD_MAX_BYTES = DEFAULT_MAX_UPLOAD_BYTES;
/** D1 rows per tournament for files in its own bucket (the bytes are the tenant's). */
export const TENANT_MAX_OBJECTS = 5000;
/** Most of Tourney storage the "keep accepting uploads while my bucket is down" fallback may use. */
export const FALLBACK_MAX_CAP_BYTES = 100 * MB;
export const FALLBACK_DEFAULT_CAP_BYTES = 25 * MB;
/** Objects copied per POST .../storage/migrate (about 2 external subrequests each, Free plan: 50). */
export const MIGRATE_BATCH = 20;
/** Three network / provider errors in a row: degraded. */
export const DEGRADED_AFTER = 3;
/** Presigned GETs: signed at the start of the hour, valid 3 hours, so a URL is cacheable for an hour. */
export const PRESIGN_WINDOW_SECONDS = 3600;
export const PRESIGN_EXPIRES_SECONDS = 3 * 3600;

/** Statuses whose bucket receives new uploads. */
export const UPLOAD_STATUSES: readonly TenantStorageStatus[] = ['active', 'degraded'];

export interface BackendState {
  status: TenantStorageStatus;
  consecutive_failures: number;
}

/**
 * Status after an operation against the tenant bucket (README "Status machine"):
 *   ok                            degraded -> active; the failure counter resets (failed stays failed:
 *                                 only a passing connection test clears it)
 *   auth / misconfig / quota      failed (keys revoked, bucket gone, account full)
 *   network / unavailable / throttled / unknown
 *                                 counter + 1; the third in a row makes an active bucket degraded
 *   anything else (invalid, not_found, cors, unsupported)
 *                                 no change: the request, not the bucket, was at fault
 * unverified and disabled backends never change here.
 */
export function nextStatus(state: BackendState, outcome: 'ok' | StorageErrorCode): BackendState {
  const { status } = state;
  if (status === 'unverified' || status === 'disabled') return state;
  if (outcome === 'ok') return { status: status === 'degraded' ? 'active' : status, consecutive_failures: 0 };
  if (outcome === 'auth' || outcome === 'misconfig' || outcome === 'quota') {
    return { status: 'failed', consecutive_failures: state.consecutive_failures + 1 };
  }
  if (outcome === 'network' || outcome === 'unavailable' || outcome === 'throttled' || outcome === 'unknown') {
    const n = state.consecutive_failures + 1;
    return { status: status === 'active' && n >= DEGRADED_AFTER ? 'degraded' : status, consecutive_failures: n };
  }
  return state;
}

export interface UploadBackend {
  status: TenantStorageStatus;
  fallback_enabled: boolean;
  fallback_cap_bytes: number;
}

export type UploadPlan =
  /** Tourney storage, as before BYO (no bucket, or one not switched on yet). */
  | { target: 'platform'; fallback: false }
  /** The tenant's bucket. `fallbackOk`: if the put fails, the file may go to platform R2 instead. */
  | { target: 'tenant'; fallbackOk: boolean }
  /** The tenant's bucket is failing and the owner opted in: platform R2, marked for copy-back. */
  | { target: 'platform'; fallback: true }
  /** Fail closed: the bucket is failing and the fallback is off or full. */
  | { target: 'none'; reason: 'storage_unavailable' | 'fallback_full' };

/** Where one upload of `size` bytes goes (fail closed unless the capped fallback allows it). */
export function planUpload(backend: UploadBackend | null, fallbackUsedBytes: number, size: number): UploadPlan {
  if (!backend || backend.status === 'unverified' || backend.status === 'disabled') return { target: 'platform', fallback: false };
  const cap = Math.min(Math.max(0, backend.fallback_cap_bytes), FALLBACK_MAX_CAP_BYTES);
  const fallbackOk = backend.fallback_enabled && fallbackUsedBytes + size <= cap;
  if (backend.status === 'active' || backend.status === 'degraded') return { target: 'tenant', fallbackOk };
  // failed
  if (fallbackOk) return { target: 'platform', fallback: true };
  return { target: 'none', reason: backend.fallback_enabled ? 'fallback_full' : 'storage_unavailable' };
}

export type ServeMode = 'public' | 'presign' | 'proxy';

/**
 * How a tenant object is served (README "Serving modes"):
 *   public   the connection test's anonymous probe passed and the driver has a public URL: redirect there
 *   presign  private bucket: redirect to a presigned GET signed at the start of the hour (cacheable)
 *   proxy    neither: the Worker streams it (one Worker request per view)
 */
export function serveMode(mode: 'public' | 'private', caps: { publicUrl: boolean; presignGet: boolean }): ServeMode {
  if (mode === 'public' && caps.publicUrl) return 'public';
  if (caps.presignGet) return 'presign';
  return 'proxy';
}

/** Seconds until the current presign window ends (what a redirect to a presigned URL may be cached for). */
export function presignCacheSeconds(now: Date, windowSeconds = PRESIGN_WINDOW_SECONDS): number {
  const s = Math.floor(now.getTime() / 1000);
  return Math.max(60, windowSeconds - (s % windowSeconds));
}

/**
 * Which way POST .../storage/migrate copies, or null when it may not run: towards the current bucket
 * while it takes uploads, back to Tourney storage when there is no current bucket.
 * An unverified or failed bucket blocks copying either way.
 */
export function migrationTarget(current: { id: string; status: TenantStorageStatus } | null): { backendId: string; direction: 'to_tenant' | 'to_platform' } | null {
  if (!current || current.status === 'disabled') return { backendId: PLATFORM_BACKEND_ID, direction: 'to_platform' };
  if (UPLOAD_STATUSES.includes(current.status)) return { backendId: current.id, direction: 'to_tenant' };
  return null;
}

/** Fallback cap from the PATCH body (megabytes), clamped to 1..100 MB. */
export function fallbackCapBytes(mb: number | undefined): number {
  if (mb === undefined || !Number.isFinite(mb)) return FALLBACK_DEFAULT_CAP_BYTES;
  return Math.min(FALLBACK_MAX_CAP_BYTES, Math.max(MB, Math.round(mb) * MB));
}
