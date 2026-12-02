/**
 * Bring-your-own storage (WP-S): the API contract between worker/routes/storage.ts and the
 * Storage page (src/features/admin/StoragePage.tsx). Plain types only: the SPA imports the
 * provider presets themselves from packages/storage through src/lib/cloudflare/storage.ts.
 *
 *   GET    /api/tournaments/:id/storage           owner + co-admin (read-only)  -> StorageView
 *   PUT    /api/tournaments/:id/storage           owner   StorageSaveInput     -> StorageView (status 'unverified')
 *   PATCH  /api/tournaments/:id/storage           owner   StorageFallbackInput -> StorageView
 *   POST   /api/tournaments/:id/storage/verify    owner                        -> StorageVerifyResult
 *   POST   /api/tournaments/:id/storage/activate  owner   { accept_private? }  -> StorageView
 *   POST   /api/tournaments/:id/storage/migrate   owner                        -> StorageMigrateResult
 *   DELETE /api/tournaments/:id/storage           owner                        -> StorageView
 */

/** Same values as @tourney/storage ProviderId. */
export type StorageProviderId =
  | 'r2'
  | 'aws'
  | 'b2'
  | 'wasabi'
  | 'spaces'
  | 'gcs'
  | 'minio'
  | 'supabase'
  | 'hetzner'
  | 'oci'
  | 'linode'
  | 'scaleway'
  | 'generic'
  | 'azure';

/**
 * unverified  saved, not yet switched on (uploads still go to Tourney storage)
 * active      new uploads go to the bucket
 * degraded    three network / provider errors in a row; still used
 * failed      credentials or bucket refused; uploads stop (or use the capped fallback)
 * disabled    disconnected; kept only to serve the photos already in it
 */
export type TenantStorageStatus = 'unverified' | 'active' | 'degraded' | 'failed' | 'disabled';

/** Same values as @tourney/storage StorageErrorCode. */
export type StorageErrorCode =
  | 'auth'
  | 'not_found'
  | 'misconfig'
  | 'network'
  | 'quota'
  | 'throttled'
  | 'unavailable'
  | 'cors'
  | 'unsupported'
  | 'invalid'
  | 'unknown';

export type VerifyStepId = 'reach' | 'bucket' | 'upload' | 'readback' | 'public' | 'cors' | 'delete';

/** One row of the seven-step connection test (no upstream bodies, URLs or secrets). */
export interface StorageVerifyStep {
  id: VerifyStepId;
  n: number;
  label: string;
  blocking: boolean;
  status: 'pass' | 'fail' | 'warn' | 'skip';
  note?: string;
  error?: {
    code: StorageErrorCode;
    hint: string;
    hintText: string;
    alsoHints: { hint: string; text: string }[];
  };
}

export interface StorageUsage {
  objects: number;
  bytes: number;
}

/** The connected (or last saved) bucket, as GET shows it. Secrets are never included. */
export interface StorageBackendView {
  id: string;
  provider: StorageProviderId;
  provider_name: string;
  status: TenantStorageStatus;
  /** 'public': photos load straight from the bucket. 'private': short-lived signed links. */
  mode: 'public' | 'private';
  endpoint_host: string;
  bucket: string;
  key_prefix: string;
  region: string | null;
  public_base_url: string | null;
  /** e.g. `••••••••MPLE` */
  key_id_hint: string;
  /** Non-secret form answers, to prefill "Edit" (never the keys). */
  form: Record<string, string | boolean>;
  last_verified_at: string | null;
  /** Steps 1-4 passed on the last test. */
  last_verify_ok: boolean;
  last_verify: StorageVerifyStep[] | null;
  last_error_code: StorageErrorCode | null;
  fallback_enabled: boolean;
  fallback_cap_bytes: number;
  experimental: boolean;
  created_at: string;
  activated_at: string | null;
}

export interface StorageView {
  tournament_id: string;
  /** Owner (or platform admin): may change storage. Co-admins see the page read-only. */
  can_manage: boolean;
  /** False when the server has no CRED_KEK_V1: connecting a bucket is unavailable. */
  available: boolean;
  /** Where new uploads go right now. */
  uploads_to: 'platform' | 'tenant' | 'blocked';
  /** The current bucket (any status but 'disabled'), or null when using Tourney storage. */
  backend: StorageBackendView | null;
  usage: {
    /** Files in Tourney's own storage (tournaments.media_bytes / media_count for bytes; rows for files). */
    platform: StorageUsage;
    /** Files in the current bucket. */
    tenant: StorageUsage;
    /** Files in buckets that were disconnected or replaced (still shown from there). */
    retired: StorageUsage;
    /** Files a "copy" would move to where uploads go now. */
    to_copy: number;
    /** Bytes written to Tourney storage by the fallback, waiting to be copied back. */
    fallback_bytes: number;
  };
  limits: {
    platform_max_bytes: number;
    platform_max_objects: number;
    tenant_max_objects: number;
    upload_max_bytes: number;
    fallback_max_cap_bytes: number;
  };
}

/**
 * PUT body: the provider plus the preset form answers (@tourney/storage PresetInput field names).
 * Omit `accessKeyId` / `secretAccessKey` / `sasToken` to keep the saved ones (same provider only).
 */
export interface StorageSaveInput {
  provider: StorageProviderId;
  fields: Record<string, string | boolean | undefined>;
}

export interface StorageFallbackInput {
  fallback_enabled: boolean;
  /** Megabytes of Tourney storage the fallback may use (1-100). */
  fallback_cap_mb?: number;
}

export interface StorageVerifyResult {
  /** Steps 1-4 passed: "Use this bucket" is allowed. */
  can_save: boolean;
  mode: 'public' | 'private';
  steps: StorageVerifyStep[];
  cleaned_up: boolean;
  /**
   * Hosts whose DNS-over-HTTPS lookup failed, so the private-address check could not run (a soft
   * warning; a host that resolves into private space is refused with 400 instead).
   */
  dns_unchecked?: string[];
  view: StorageView;
}

export interface StorageMigrateResult {
  direction: 'to_tenant' | 'to_platform';
  /** Copied (or already there) in this call. */
  copied: number;
  /** Failed in this call (left where they are; a later call retries them). */
  failed: number;
  /** Missing at the source (marked, never retried). */
  missing: number;
  /** Still to copy after this call. */
  remaining: number;
  done: boolean;
  errors: { key: string; code: string }[];
  view: StorageView;
}

/**
 * Storage column of the platform console (worker/platform/storage.ts storageInfo). Widens the
 * phase-2 placeholder `{ backend: 'platform-r2' ... }` in src/types/platform.ts.
 */
export type StorageBackendInfo =
  | { backend: 'platform-r2'; health: 'ok'; bytes: number; objects: number }
  | {
      backend: 'byo';
      provider: StorageProviderId;
      provider_name: string;
      status: Exclude<TenantStorageStatus, 'unverified' | 'disabled'>;
      health: 'ok' | 'degraded' | 'unreachable';
      mode: 'public' | 'private';
      checked_at: string | null;
      last_error_code: string | null;
      /** Files and bytes in the tenant's bucket. */
      bytes: number;
      objects: number;
      /** Still in platform R2 (old uploads, fallback). */
      platform_bytes: number;
      platform_objects: number;
    };
