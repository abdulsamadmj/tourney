/**
 * Storage resolver: tournament -> backend row -> driver (worker/storage, WP-S).
 *
 * The platform's own R2 bucket (binding MEDIA) is backend `platform-r2`. A bucket a tournament
 * connected is a storage_backends row: its non-secret config is JSON, its keys are sealed with
 * @tourney/storage/secrets (AES-256-GCM, AAD = tournament | backend id | field | key version) and
 * opened only here, per request, to build a driver. Nothing in this file returns or logs a secret.
 */
import type { Ctx } from '../context';
import { nowIso } from '../http';
import { MAX_MEDIA_BYTES_PER_TOURNAMENT, MAX_MEDIA_OBJECTS_PER_TOURNAMENT } from '../limits';
import type {
  StorageBackendView,
  StorageErrorCode,
  StorageProviderId,
  StorageVerifyStep,
  StorageView,
  TenantStorageStatus,
} from '../../src/types/storage';
import { storageAvailable, storageKeyring } from './keyring';
import { loopbackEnabled, rewriteLoopback } from './loopback';
import {
  createDriver,
  openCredential,
  parseSealed,
  providerFacts,
  providerPreset,
  resealIfStale,
  serializeSealed,
  type AzureConfig,
  type FetchLike,
  type ProviderId,
  type S3Config,
  type StorageConfig,
  type StorageDriver,
  type StorageEvent,
} from './pkg';
import {
  FALLBACK_MAX_CAP_BYTES,
  PLATFORM_BACKEND_ID,
  TENANT_MAX_OBJECTS,
  UPLOAD_MAX_BYTES,
  UPLOAD_STATUSES,
  migrationTarget,
  nextStatus,
  planUpload,
} from './policy';

/** A storage_backends row as D1 returns it. */
export interface BackendRow {
  id: string;
  tournament_id: string;
  provider: string;
  kind: 's3' | 'azure';
  config: string;
  form: string;
  endpoint_host: string;
  bucket: string;
  key_id_hint: string;
  access_key_id_sealed: string | null;
  secret_sealed: string;
  key_version: number;
  status: TenantStorageStatus;
  mode: 'public' | 'private';
  capabilities: string;
  last_verified_at: string | null;
  last_verify_ok: number;
  last_verify: string | null;
  last_error_code: string | null;
  consecutive_failures: number;
  cache_gen: number;
  fallback_enabled: number;
  fallback_cap_bytes: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  activated_at: string | null;
  disabled_at: string | null;
}

/** Non-secret part of a StorageConfig as stored in storage_backends.config. */
export type StoredConfig = Omit<S3Config, 'accessKeyId' | 'secretAccessKey'> | Omit<AzureConfig, 'auth'>;

type ReqCtx = Pick<Ctx, 'env' | 'url'> & { exec?: ExecutionContext };

const parse = <T>(text: string | null | undefined, fallback: T): T => {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

/** The tournament's current bucket (any status but 'disabled'), or null. */
export function currentBackend(db: D1Database, tournamentId: string): Promise<BackendRow | null> {
  return db.prepare(`SELECT * FROM storage_backends WHERE tournament_id = ? AND status != 'disabled'`).bind(tournamentId).first<BackendRow>();
}

export function backendById(db: D1Database, id: string): Promise<BackendRow | null> {
  return db.prepare('SELECT * FROM storage_backends WHERE id = ?').bind(id).first<BackendRow>();
}

export function storedConfig(row: Pick<BackendRow, 'config'>): StoredConfig {
  return parse<StoredConfig>(row.config, {} as StoredConfig);
}

/** Workers must not store the global fetch unbound. */
const boundFetch: FetchLike = (input, init) => fetch(input as RequestInfo, init);

/** The platform R2 bucket as a driver (copying, tests). Serving and uploads use the binding directly. */
export function platformDriver(env: Env): StorageDriver {
  return createDriver({ kind: 'r2-binding', bucket: env.MEDIA });
}

/**
 * Opens a backend row's keys and builds its driver. Under the API-test loopback (localhost only),
 * `*.loop<port>.storage-fake.dev` endpoints are rewritten to a local fake.
 */
export async function openDriver(c: ReqCtx, row: BackendRow): Promise<StorageDriver> {
  const keyring = await storageKeyring(c);
  const ctx = (field: string) => ({ tenantId: row.tournament_id, credentialId: row.id, field });
  const stored = storedConfig(row);
  let config: StorageConfig;
  if (row.kind === 'azure') {
    const sasToken = await openCredential(keyring, parseSealed(row.secret_sealed), ctx('sasToken'));
    config = { ...(stored as Omit<AzureConfig, 'auth'>), kind: 'azure', auth: { type: 'sas', sasToken } };
  } else {
    if (!row.access_key_id_sealed) throw new Error('storage backend without an access key');
    const accessKeyId = await openCredential(keyring, parseSealed(row.access_key_id_sealed), ctx('accessKeyId'));
    const secretAccessKey = await openCredential(keyring, parseSealed(row.secret_sealed), ctx('secretAccessKey'));
    config = { ...(stored as Omit<S3Config, 'accessKeyId' | 'secretAccessKey'>), kind: 's3', accessKeyId, secretAccessKey };
  }
  const loop = loopbackEnabled(c);
  if (loop) {
    if ('endpoint' in config && config.endpoint) config = { ...config, endpoint: rewriteLoopback(config.endpoint) } as StorageConfig;
    if (config.publicBaseUrl) config = { ...config, publicBaseUrl: rewriteLoopback(config.publicBaseUrl) };
  }
  const onEvent = (e: StorageEvent) => {
    // The bucket refused x-amz-acl: remember that so later uploads skip it.
    if (e.type === 'acl_disabled' && c.exec) {
      const next = { ...stored, aclPublicRead: false };
      c.exec.waitUntil(
        c.env.DB.prepare('UPDATE storage_backends SET config = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(next), nowIso(), row.id).run().then(() => undefined),
      );
    }
  };
  return createDriver(config, { fetch: boundFetch, allowInsecureHttp: loop, onEvent });
}

/**
 * KEK rotation (README "Secrets"): a row sealed under an older CRED_KEK_V<n> is re-sealed under the
 * current one. Called after a successful connection test or upload, so rotating the KEK needs no
 * owner to re-save anything. Returns the UPDATE (guarded by the old key_version, so two concurrent
 * requests cannot interleave), or null when the row is already current.
 */
export async function resealStatement(c: ReqCtx, row: BackendRow): Promise<D1PreparedStatement | null> {
  const keyring = await storageKeyring(c);
  if (row.key_version === keyring.current) return null;
  const ctx = (field: string) => ({ tenantId: row.tournament_id, credentialId: row.id, field });
  const secretField = row.kind === 'azure' ? 'sasToken' : 'secretAccessKey';
  const secret = await resealIfStale(keyring, parseSealed(row.secret_sealed), ctx(secretField));
  const access = row.access_key_id_sealed ? await resealIfStale(keyring, parseSealed(row.access_key_id_sealed), ctx('accessKeyId')) : null;
  if (!secret) return null;
  return c.env.DB.prepare(
    `UPDATE storage_backends SET secret_sealed = ?, access_key_id_sealed = ?, key_version = ?, updated_at = ? WHERE id = ? AND key_version = ?`,
  ).bind(serializeSealed(secret), access ? serializeSealed(access) : row.access_key_id_sealed, keyring.current, nowIso(), row.id, row.key_version);
}

/** Driver for an object's backend id: platform R2 or a storage_backends row (null when the row is gone). */
export async function driverForBackend(c: ReqCtx, backendId: string, cache = new Map<string, StorageDriver | null>()): Promise<StorageDriver | null> {
  if (cache.has(backendId)) return cache.get(backendId) ?? null;
  let driver: StorageDriver | null;
  if (backendId === PLATFORM_BACKEND_ID) driver = platformDriver(c.env);
  else {
    const row = await backendById(c.env.DB, backendId);
    driver = row ? await openDriver(c, row) : null;
  }
  cache.set(backendId, driver);
  return driver;
}

/**
 * Records the outcome of an operation on a tenant bucket (status machine in policy.ts). Only writes
 * when the status or the failure counter changes.
 */
export function outcomeStatement(db: D1Database, row: Pick<BackendRow, 'id' | 'status' | 'consecutive_failures'>, outcome: 'ok' | StorageErrorCode): D1PreparedStatement | null {
  const next = nextStatus({ status: row.status, consecutive_failures: row.consecutive_failures }, outcome);
  if (next.status === row.status && next.consecutive_failures === row.consecutive_failures) return null;
  return db
    .prepare(
      `UPDATE storage_backends SET status = ?, consecutive_failures = ?, last_error_code = ?, updated_at = ?
        WHERE id = ? AND status = ?`,
    )
    .bind(next.status, next.consecutive_failures, outcome === 'ok' ? null : outcome, nowIso(), row.id, row.status);
}

// ------------------------------------------------------------------------------------- views

export function providerName(provider: string): string {
  try {
    return providerPreset(provider as ProviderId).name;
  } catch {
    return provider;
  }
}

export function backendView(row: BackendRow): StorageBackendView {
  const cfg = storedConfig(row) as Partial<S3Config> & Partial<AzureConfig>;
  let experimental = false;
  try {
    experimental = providerFacts(row.provider as ProviderId).experimental;
  } catch {
    experimental = false;
  }
  return {
    id: row.id,
    provider: row.provider as StorageProviderId,
    provider_name: providerName(row.provider),
    status: row.status,
    mode: row.mode,
    endpoint_host: row.endpoint_host,
    bucket: row.bucket,
    key_prefix: cfg.keyPrefix ?? '',
    region: cfg.region ?? null,
    public_base_url: cfg.publicBaseUrl ?? null,
    key_id_hint: row.key_id_hint,
    form: parse<Record<string, string | boolean>>(row.form, {}),
    last_verified_at: row.last_verified_at,
    last_verify_ok: row.last_verify_ok === 1,
    last_verify: parse<StorageVerifyStep[] | null>(row.last_verify, null),
    last_error_code: (row.last_error_code as StorageErrorCode | null) ?? null,
    fallback_enabled: row.fallback_enabled === 1,
    fallback_cap_bytes: row.fallback_cap_bytes,
    experimental,
    created_at: row.created_at,
    activated_at: row.activated_at,
  };
}

interface UsageRow {
  backend_id: string;
  n: number;
  bytes: number;
  fallback_bytes: number;
}

/** GET .../storage payload. */
export async function storageView(c: ReqCtx, tournamentId: string, canManage: boolean): Promise<StorageView> {
  const db = c.env.DB;
  const [cur, usage, counters] = await db.batch([
    db.prepare(`SELECT * FROM storage_backends WHERE tournament_id = ? AND status != 'disabled'`).bind(tournamentId),
    db
      .prepare(
        `SELECT backend_id, COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes,
                COALESCE(SUM(CASE WHEN fallback = 1 THEN size ELSE 0 END), 0) AS fallback_bytes
           FROM media_objects WHERE tournament_id = ? AND status = 'active' GROUP BY backend_id`,
      )
      .bind(tournamentId),
    db.prepare('SELECT media_bytes, media_count FROM tournaments WHERE id = ?').bind(tournamentId),
  ]);
  const row = (cur.results[0] as BackendRow | undefined) ?? null;
  const rows = usage.results as unknown as UsageRow[];
  const t = (counters.results[0] as { media_bytes: number; media_count: number } | undefined) ?? { media_bytes: 0, media_count: 0 };
  const sum = (pred: (r: UsageRow) => boolean) =>
    rows.filter(pred).reduce((a, r) => ({ objects: a.objects + r.n, bytes: a.bytes + r.bytes }), { objects: 0, bytes: 0 });
  const platformRows = sum(r => r.backend_id === PLATFORM_BACKEND_ID);
  const tenant = row ? sum(r => r.backend_id === row.id) : { objects: 0, bytes: 0 };
  const retired = sum(r => r.backend_id !== PLATFORM_BACKEND_ID && r.backend_id !== row?.id);
  const target = migrationTarget(row);
  const toCopy = target ? rows.filter(r => r.backend_id !== target.backendId).reduce((a, r) => a + r.n, 0) : 0;
  const fallbackBytes = rows.filter(r => r.backend_id === PLATFORM_BACKEND_ID).reduce((a, r) => a + r.fallback_bytes, 0);
  const plan = planUpload(row ? { status: row.status, fallback_enabled: row.fallback_enabled === 1, fallback_cap_bytes: row.fallback_cap_bytes } : null, fallbackBytes, 1);
  return {
    tournament_id: tournamentId,
    can_manage: canManage,
    available: storageAvailable(c),
    uploads_to: plan.target === 'tenant' ? 'tenant' : plan.target === 'none' ? 'blocked' : 'platform',
    backend: row ? backendView(row) : null,
    usage: {
      // Bytes from the quota counter (exact); files from rows when there are more (old uploads have size 0).
      platform: { objects: Math.max(t.media_count, platformRows.objects), bytes: Math.max(t.media_bytes, platformRows.bytes) },
      tenant,
      retired,
      to_copy: toCopy,
      fallback_bytes: fallbackBytes,
    },
    limits: {
      platform_max_bytes: MAX_MEDIA_BYTES_PER_TOURNAMENT,
      platform_max_objects: MAX_MEDIA_OBJECTS_PER_TOURNAMENT,
      tenant_max_objects: TENANT_MAX_OBJECTS,
      upload_max_bytes: UPLOAD_MAX_BYTES,
      fallback_max_cap_bytes: FALLBACK_MAX_CAP_BYTES,
    },
  };
}

/** Whether a row's bucket takes uploads now. */
export const takesUploads = (row: Pick<BackendRow, 'status'> | null): boolean => !!row && UPLOAD_STATUSES.includes(row.status);
