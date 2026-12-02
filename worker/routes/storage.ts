/**
 * Bring-your-own storage settings: /api/tournaments/:id/storage (WP-S; packages/storage README,
 * "How the app integrates"). Types: src/types/storage.ts.
 *
 *   GET     owner or co-admin (co-admins read-only)     masked view, never a secret
 *   PUT     owner   save provider + form answers        SSRF-validated endpoint (the app's own hosts
 *                                                        blocked), keys sealed, status 'unverified'
 *   PATCH   owner   fallback opt-in and cap
 *   POST    owner   /verify    seven-step connection test, per-step result stored (rate-limited)
 *   POST    owner   /activate  switch uploads to the bucket (needs a passing test; a private bucket
 *                              needs accept_private: the "save anyway" in the UI)
 *   POST    owner   /migrate   copy up to 20 files towards where uploads go now (resumable; never
 *                              deletes the source)
 *   DELETE  owner   disconnect: back to Tourney storage; files already in the bucket keep showing
 *
 * Every change writes a storage_audit row in the same D1 batch. Rate limits here are always on
 * (they guard calls to other people's storage providers), unlike worker/limits.ts RATE_LIMITS.
 */
import { requireTournamentRole, roleAtLeast, tournamentRole, type Ctx } from '../context';
import { HttpError, json, nowIso, readJson } from '../http';
import { MAX_MEDIA_BYTES_PER_TOURNAMENT } from '../limits';
import type {
  StorageMigrateResult,
  StorageVerifyResult,
  StorageVerifyStep,
} from '../../src/types/storage';
import { storageAuditStatement } from '../storage/audit';
import {
  currentBackend,
  driverForBackend,
  resealStatement,
  openDriver,
  platformDriver,
  storageView,
  storedConfig,
  type BackendRow,
  type StoredConfig,
} from '../storage/backends';
import { checkEndpointDns } from '../storage/dns';
import { storageKeyring } from '../storage/keyring';
import {
  buildStorageConfig,
  copyBatch,
  createDriver,
  maskSecret,
  openCredential,
  parseSealed,
  providerPreset,
  sealCredential,
  serializeSealed,
  validateEndpoint,
  verifyConnection,
  type PresetInput,
  type ProviderId,
  type ProviderPreset,
  type StorageDriver,
  type StorageError,
} from '../storage/pkg';
import { MIGRATE_BATCH, PLATFORM_BACKEND_ID, fallbackCapBytes, migrationTarget } from '../storage/policy';

type Params = Record<string, string>;

const HOUR = 3600;

/** Per tournament per hour. "Other S3-compatible" gets the stricter test limit. */
export const STORAGE_RATE = {
  save: 20,
  verify: 10,
  verifyGeneric: 5,
  migrate: 200,
} as const;

/** Sliding-window counter in rate_events, always on. 429 `rate_limited` when exceeded. */
async function storageRate(c: Ctx, bucket: string, key: string, max: number, windowSec = HOUR): Promise<void> {
  const db = c.env.DB;
  const since = new Date(Date.now() - windowSec * 1000).toISOString();
  const row = await db.prepare('SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ? AND at > ?').bind(bucket, key, since).first<{ n: number }>();
  if ((row?.n ?? 0) >= max) {
    throw new HttpError(429, 'Too many tries. Wait a while, then try again.', 'rate_limited', { bucket, retry_after_sec: windowSec });
  }
  await db.prepare('INSERT INTO rate_events (bucket, key, at) VALUES (?, ?, ?)').bind(bucket, key, nowIso()).run();
}

const noBucket = () => new HttpError(409, 'No bucket is connected to this tournament.', 'no_bucket');

/** The app's own hosts: never accepted as a storage endpoint or public URL. */
function appHosts(c: Ctx): string[] {
  const hosts = new Set<string>([c.url.hostname]);
  for (const v of [c.env.BETTER_AUTH_URL, c.env.MEDIA_PUBLIC_BASE]) {
    try {
      if (v && /^https?:\/\//i.test(v)) hosts.add(new URL(v).hostname);
    } catch {
      // not a URL
    }
  }
  return [...hosts].filter(Boolean);
}

const PRESET_FIELDS = new Set<keyof PresetInput>([
  'accountId',
  'jurisdiction',
  'endpoint',
  'region',
  'projectRef',
  'namespace',
  'bucket',
  'keyPrefix',
  'accessKeyId',
  'secretAccessKey',
  'publicBaseUrl',
  'addressing',
  'aclPublicRead',
  'accountName',
  'container',
  'sasToken',
]);
const SECRET_FIELDS = new Set<keyof PresetInput>(['accessKeyId', 'secretAccessKey', 'sasToken']);

function presetOrNull(provider: unknown): ProviderPreset | null {
  if (typeof provider !== 'string' || !/^[a-z0-9]{1,20}$/.test(provider)) return null;
  try {
    return providerPreset(provider as ProviderId);
  } catch {
    return null;
  }
}

/** Form answers from the PUT body: known fields only, strings (<= 2048) and the two booleans. */
function readFields(raw: unknown): PresetInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'fields must be an object', 'bad_request');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!PRESET_FIELDS.has(k as keyof PresetInput) || v === undefined || v === null || v === '') continue;
    if (k === 'aclPublicRead') {
      if (typeof v !== 'boolean') throw new HttpError(400, `${k} must be true or false`, 'bad_request', { field: k });
      out[k] = v;
    } else if (k === 'addressing') {
      if (v !== 'path' && v !== 'virtual') throw new HttpError(400, 'addressing must be path or virtual', 'bad_request', { field: k });
      out[k] = v;
    } else {
      if (typeof v !== 'string' || v.length > 2048) throw new HttpError(400, `${k} must be text`, 'bad_request', { field: k });
      out[k] = v;
    }
  }
  return out as PresetInput;
}

/** Which form field an invalid-settings hint points at. */
function fieldFor(preset: ProviderPreset, hint: string): string {
  if (hint === 'wrong_region') return 'region';
  if (hint === 'no_such_bucket') return preset.kind === 'azure' ? 'container' : 'bucket';
  if (hint === 'invalid_access_key') return preset.kind === 'azure' ? 'sasToken' : 'accessKeyId';
  if (hint.startsWith('endpoint_')) {
    if (preset.kind === 'azure') return 'accountName';
    if (preset.endpoint.fromField) return 'endpoint';
    const derived = preset.fields.find(f => f.required && ['accountId', 'projectRef', 'namespace', 'region'].includes(f.name));
    return derived?.name ?? 'endpoint';
  }
  return 'form';
}

const invalidSettings = (preset: ProviderPreset, e: StorageError, field?: string) =>
  new HttpError(400, e.hintText, 'invalid_storage_settings', { field: field ?? fieldFor(preset, e.hint), hint: e.hint });

/** Opens the saved keys of a row (to keep them when the owner edits other fields). */
async function savedSecrets(c: Ctx, row: BackendRow): Promise<Partial<Record<'accessKeyId' | 'secretAccessKey' | 'sasToken', string>>> {
  const keyring = await storageKeyring(c);
  const ctx = (field: string) => ({ tenantId: row.tournament_id, credentialId: row.id, field });
  if (row.kind === 'azure') return { sasToken: await openCredential(keyring, parseSealed(row.secret_sealed), ctx('sasToken')) };
  return {
    accessKeyId: row.access_key_id_sealed ? await openCredential(keyring, parseSealed(row.access_key_id_sealed), ctx('accessKeyId')) : undefined,
    secretAccessKey: await openCredential(keyring, parseSealed(row.secret_sealed), ctx('secretAccessKey')),
  };
}

/** Same bucket and folder: the saved row is updated in place, otherwise a new row replaces it. */
function sameLocation(a: StoredConfig, b: StoredConfig): boolean {
  const x = a as unknown as Record<string, string | undefined>;
  const y = b as unknown as Record<string, string | undefined>;
  return (
    x.kind === y.kind &&
    (x.endpoint ?? '') === (y.endpoint ?? '') &&
    (x.bucket ?? '') === (y.bucket ?? '') &&
    (x.accountName ?? '') === (y.accountName ?? '') &&
    (x.container ?? '') === (y.container ?? '') &&
    (x.keyPrefix ?? '') === (y.keyPrefix ?? '')
  );
}

async function objectCount(db: D1Database, backendId: string): Promise<number> {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM media_objects WHERE backend_id = ?').bind(backendId).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Owner of the tournament (or 403); co-admins and captains may not change storage. */
const requireOwner = (c: Ctx, id: string) => requireTournamentRole(c, id, 'owner');

/** GET /api/tournaments/:id/storage -> StorageView */
export async function get(c: Ctx, p: Params): Promise<Response> {
  requireTournamentRole(c, p.id, 'admin');
  return json(await storageView(c, p.id, roleAtLeast(tournamentRole(c, p.id), 'owner')));
}

/** PUT /api/tournaments/:id/storage {provider, fields} -> StorageView (status 'unverified') */
export async function save(c: Ctx, p: Params): Promise<Response> {
  const actor = requireOwner(c, p.id);
  const body = await readJson(c.request, 16 * 1024);
  const preset = presetOrNull(body.provider);
  if (!preset) throw new HttpError(400, 'Pick a storage provider.', 'bad_request', { field: 'provider' });
  const provider = preset.id;
  const input = readFields(body.fields);
  await storageKeyring(c); // 503 before anything else when no KEK is configured
  await storageRate(c, 'storage_save', p.id, STORAGE_RATE.save);

  const db = c.env.DB;
  const cur = await currentBackend(db, p.id);
  // Secrets are write-only: an edit without them keeps the saved ones (same provider only).
  const missingSecret = preset.kind === 'azure' ? !input.sasToken : !input.accessKeyId || !input.secretAccessKey;
  if (missingSecret && cur && cur.provider === provider) {
    const saved = await savedSecrets(c, cur);
    if (preset.kind === 'azure') input.sasToken ||= saved.sasToken;
    else {
      // A new key ID needs its own secret.
      if (input.accessKeyId && !input.secretAccessKey && input.accessKeyId.replace(/\s+/g, '') !== saved.accessKeyId) {
        throw new HttpError(400, 'Paste the secret that goes with the new key ID.', 'invalid_storage_settings', { field: 'secretAccessKey', hint: 'invalid_access_key' });
      }
      input.accessKeyId ||= saved.accessKeyId;
      input.secretAccessKey ||= saved.secretAccessKey;
    }
  }

  const blockedHosts = appHosts(c);
  // Check the public link address first so its error points at its own field.
  if (input.publicBaseUrl?.trim()) {
    const pv = validateEndpoint(input.publicBaseUrl.trim(), { purpose: 'publicBaseUrl', blockedHosts });
    if (!pv.ok) throw invalidSettings(preset, pv.error, 'publicBaseUrl');
  }
  const built = buildStorageConfig(provider, input, { blockedHosts });
  if (!built.ok) throw invalidSettings(preset, built.error);
  const config = built.value;
  // Second SSRF layer: the names must not resolve into private space (a failed lookup is a soft warning).
  const dns = config.kind === 's3' ? await checkEndpointDns(c, { endpoint: config.endpoint, publicBaseUrl: config.publicBaseUrl }) : { unchecked: [] };

  // Non-secret parts.
  let stored: StoredConfig;
  let accessKeyId: string | null = null;
  let secret: string;
  if (config.kind === 'azure') {
    const { auth, ...rest } = config;
    stored = rest;
    secret = auth.type === 'sas' ? auth.sasToken : auth.accountKey;
  } else {
    const { accessKeyId: k, secretAccessKey, ...rest } = config;
    stored = rest;
    accessKeyId = k;
    secret = secretAccessKey;
  }
  const endpointHost = config.kind === 'azure' ? `${config.accountName}.blob.core.windows.net` : new URL(config.endpoint).host;
  const bucket = config.kind === 'azure' ? config.container : config.bucket;
  const form: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(input)) if (!SECRET_FIELDS.has(k as keyof PresetInput) && v !== undefined) form[k] = v as string | boolean;
  const capabilities = createDriver(config).capabilities; // pure: no I/O

  const inPlace = !!cur && cur.provider === provider && sameLocation(storedConfig(cur), stored);
  const id = inPlace ? cur!.id : crypto.randomUUID();
  const keyring = await storageKeyring(c);
  const ctx = (field: string) => ({ tenantId: p.id, credentialId: id, field });
  const secretSealed = serializeSealed(await sealCredential(keyring, secret, ctx(config.kind === 'azure' ? 'sasToken' : 'secretAccessKey')));
  const accessSealed = accessKeyId ? serializeSealed(await sealCredential(keyring, accessKeyId, ctx('accessKeyId'))) : null;
  const keyIdHint = accessKeyId ? maskSecret(accessKeyId) : 'SAS token';
  const now = nowIso();

  const stmts: D1PreparedStatement[] = [];
  if (inPlace) {
    stmts.push(
      db
        .prepare(
          `UPDATE storage_backends SET config = ?, form = ?, endpoint_host = ?, bucket = ?, key_id_hint = ?, access_key_id_sealed = ?,
                  secret_sealed = ?, key_version = ?, status = 'unverified', capabilities = ?, last_verify_ok = 0, last_verify = NULL,
                  last_error_code = NULL, consecutive_failures = 0, cache_gen = cache_gen + 1, updated_at = ?
            WHERE id = ?`,
        )
        .bind(JSON.stringify(stored), JSON.stringify(form), endpointHost, bucket, keyIdHint, accessSealed, secretSealed, keyring.current, JSON.stringify(capabilities), now, id),
    );
  } else {
    if (cur) {
      // A different bucket: retire the old one (its photos keep showing from it) or forget it when unused.
      if ((await objectCount(db, cur.id)) > 0) {
        stmts.push(db.prepare(`UPDATE storage_backends SET status = 'disabled', disabled_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, cur.id));
      } else {
        stmts.push(db.prepare('DELETE FROM storage_backends WHERE id = ?').bind(cur.id));
      }
    }
    stmts.push(
      db
        .prepare(
          `INSERT INTO storage_backends (id, tournament_id, provider, kind, config, form, endpoint_host, bucket, key_id_hint, access_key_id_sealed,
                                         secret_sealed, key_version, status, capabilities, fallback_enabled, fallback_cap_bytes, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          p.id,
          provider,
          config.kind,
          JSON.stringify(stored),
          JSON.stringify(form),
          endpointHost,
          bucket,
          keyIdHint,
          accessSealed,
          secretSealed,
          keyring.current,
          JSON.stringify(capabilities),
          cur?.fallback_enabled ?? 0,
          cur?.fallback_cap_bytes ?? 0,
          actor.userId,
          now,
          now,
        ),
    );
  }
  stmts.push(
    storageAuditStatement(c, {
      tournamentId: p.id,
      action: 'save',
      result: 'ok',
      backend: { id, provider, endpoint_host: endpointHost, key_id_hint: keyIdHint },
      detail: { bucket, replaced: cur && !inPlace ? cur.id : null, in_place: inPlace, ...(dns.unchecked.length ? { dns: 'unchecked' } : {}) },
    }),
  );
  await db.batch(stmts);
  return json(await storageView(c, p.id, true));
}

/** PATCH /api/tournaments/:id/storage {fallback_enabled, fallback_cap_mb?} -> StorageView */
export async function patch(c: Ctx, p: Params): Promise<Response> {
  requireOwner(c, p.id);
  const body = await readJson(c.request, 1024);
  if (typeof body.fallback_enabled !== 'boolean') throw new HttpError(400, 'fallback_enabled must be true or false', 'bad_request', { field: 'fallback_enabled' });
  const mb = body.fallback_cap_mb;
  if (mb !== undefined && (typeof mb !== 'number' || !Number.isFinite(mb) || mb < 1 || mb > 100)) {
    throw new HttpError(400, 'fallback_cap_mb must be between 1 and 100', 'bad_request', { field: 'fallback_cap_mb' });
  }
  const db = c.env.DB;
  const cur = await currentBackend(db, p.id);
  if (!cur) throw noBucket();
  const cap = body.fallback_enabled ? fallbackCapBytes(mb as number | undefined) : cur.fallback_cap_bytes;
  await db.batch([
    db.prepare('UPDATE storage_backends SET fallback_enabled = ?, fallback_cap_bytes = ?, updated_at = ? WHERE id = ?').bind(body.fallback_enabled ? 1 : 0, cap, nowIso(), cur.id),
    storageAuditStatement(c, { tournamentId: p.id, action: 'fallback_settings', result: 'ok', backend: cur, detail: { enabled: body.fallback_enabled, cap_bytes: cap } }),
  ]);
  return json(await storageView(c, p.id, true));
}

/** POST /api/tournaments/:id/storage/verify -> StorageVerifyResult */
export async function verify(c: Ctx, p: Params): Promise<Response> {
  requireOwner(c, p.id);
  const db = c.env.DB;
  const cur = await currentBackend(db, p.id);
  if (!cur) throw noBucket();
  await storageRate(c, 'storage_verify', p.id, cur.provider === 'generic' ? STORAGE_RATE.verifyGeneric : STORAGE_RATE.verify);
  // Re-resolve before connecting: a name that pointed outside at save time may point inside now.
  const stored = storedConfig(cur) as { kind: string; endpoint?: string; publicBaseUrl?: string };
  const dns = stored.kind === 's3' ? await checkEndpointDns(c, { endpoint: stored.endpoint, publicBaseUrl: stored.publicBaseUrl }) : { unchecked: [] };
  const driver = await openDriver(c, cur);
  const report = await verifyConnection(driver, {
    provider: cur.provider as ProviderId,
    fetch: (input, init) => fetch(input as RequestInfo, init),
    timeoutMs: 8000,
  });
  const steps: StorageVerifyStep[] = report.steps.map(s => ({
    id: s.id,
    n: s.n,
    label: s.label,
    blocking: s.blocking,
    status: s.status,
    ...(s.note ? { note: s.note } : {}),
    ...(s.error ? { error: { code: s.error.code, hint: s.error.hint, hintText: s.error.hintText, alsoHints: s.error.alsoHints } } : {}),
  }));
  const firstError = report.steps.find(s => s.status === 'fail' && s.blocking)?.error?.code ?? null;
  // A bucket in use recovers on a passing test and fails on a failing one; a new one stays 'unverified'.
  const status = cur.status === 'unverified' ? 'unverified' : report.canSave ? 'active' : 'failed';
  const now = nowIso();
  // KEK rotation: keys that just worked are re-sealed under the current KEK (no-op when current).
  const reseal = report.canSave ? await resealStatement(c, cur) : null;
  await db.batch([
    ...(reseal ? [reseal] : []),
    db
      .prepare(
        `UPDATE storage_backends SET last_verified_at = ?, last_verify_ok = ?, last_verify = ?, mode = ?, capabilities = ?, last_error_code = ?,
                status = ?, consecutive_failures = CASE WHEN ? = 1 THEN 0 ELSE consecutive_failures END, updated_at = ?
          WHERE id = ?`,
      )
      .bind(now, report.canSave ? 1 : 0, JSON.stringify(steps), report.mode, JSON.stringify(driver.capabilities), firstError, status, report.canSave ? 1 : 0, now, cur.id),
    storageAuditStatement(c, {
      tournamentId: p.id,
      action: 'test',
      result: report.canSave ? 'ok' : (firstError ?? 'failed'),
      backend: cur,
      detail: { mode: report.mode, steps: steps.map(s => `${s.n}:${s.status}${s.error ? `:${s.error.code}` : ''}`) },
    }),
  ]);
  const result: StorageVerifyResult = {
    can_save: report.canSave,
    mode: report.mode,
    steps,
    cleaned_up: report.cleanedUp,
    ...(dns.unchecked.length ? { dns_unchecked: dns.unchecked } : {}),
    view: await storageView(c, p.id, true),
  };
  return json(result);
}

/** POST /api/tournaments/:id/storage/activate {accept_private?} -> StorageView */
export async function activate(c: Ctx, p: Params): Promise<Response> {
  requireOwner(c, p.id);
  const body = await readJson(c.request, 1024);
  const db = c.env.DB;
  const cur = await currentBackend(db, p.id);
  if (!cur) throw noBucket();
  if (cur.status === 'active') return json(await storageView(c, p.id, true));
  if (cur.last_verify_ok !== 1) {
    throw new HttpError(409, 'Run "Test connection" and fix any failing step first.', 'storage_not_verified');
  }
  if (cur.mode === 'private' && body.accept_private !== true) {
    throw new HttpError(409, 'Photos in this bucket are not public, so they will be shown with private links. Confirm to continue.', 'confirm_private');
  }
  const now = nowIso();
  await db.batch([
    db
      .prepare(`UPDATE storage_backends SET status = 'active', activated_at = ?, consecutive_failures = 0, last_error_code = NULL, updated_at = ? WHERE id = ?`)
      .bind(now, now, cur.id),
    storageAuditStatement(c, { tournamentId: p.id, action: 'activate', result: 'ok', backend: cur, detail: { mode: cur.mode, bucket: cur.bucket } }),
  ]);
  return json(await storageView(c, p.id, true));
}

/** DELETE /api/tournaments/:id/storage -> StorageView (back to Tourney storage) */
export async function disconnect(c: Ctx, p: Params): Promise<Response> {
  requireOwner(c, p.id);
  const db = c.env.DB;
  const cur = await currentBackend(db, p.id);
  if (!cur) return json(await storageView(c, p.id, true));
  const used = await objectCount(db, cur.id);
  const now = nowIso();
  await db.batch([
    used > 0
      ? db.prepare(`UPDATE storage_backends SET status = 'disabled', disabled_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, cur.id)
      : db.prepare('DELETE FROM storage_backends WHERE id = ?').bind(cur.id),
    storageAuditStatement(c, { tournamentId: p.id, action: 'disconnect', result: 'ok', backend: cur, detail: { files_left_in_bucket: used, forgotten: used === 0 } }),
  ]);
  return json(await storageView(c, p.id, true));
}

interface MigrateRow {
  id: string;
  backend_id: string;
  key: string;
  size: number;
}

/** POST /api/tournaments/:id/storage/migrate -> StorageMigrateResult (one batch; call again until done) */
export async function migrate(c: Ctx, p: Params): Promise<Response> {
  requireOwner(c, p.id);
  const db = c.env.DB;
  const cur = await currentBackend(db, p.id);
  const target = migrationTarget(cur);
  if (!target) throw new HttpError(409, 'Test and switch on your bucket before copying files.', 'storage_not_ready');
  await storageRate(c, 'storage_migrate', p.id, STORAGE_RATE.migrate);

  const [items, totals] = await db.batch([
    db
      .prepare(`SELECT id, backend_id, key, size FROM media_objects WHERE tournament_id = ? AND status = 'active' AND backend_id != ? ORDER BY created_at, id LIMIT ?`)
      .bind(p.id, target.backendId, MIGRATE_BATCH),
    db.prepare('SELECT media_bytes FROM tournaments WHERE id = ?').bind(p.id),
  ]);
  const rows = items.results as unknown as MigrateRow[];
  if (target.direction === 'to_platform') {
    const used = (totals.results[0] as { media_bytes: number } | undefined)?.media_bytes ?? 0;
    const need = rows.reduce((a, r) => a + r.size, 0);
    if (used + need > MAX_MEDIA_BYTES_PER_TOURNAMENT) {
      throw new HttpError(403, 'Tourney storage for this tournament is too full to copy these files back.', 'quota_media', { max_bytes: MAX_MEDIA_BYTES_PER_TOURNAMENT });
    }
  }

  const drivers = new Map<string, StorageDriver | null>();
  const dst = target.backendId === PLATFORM_BACKEND_ID ? platformDriver(c.env) : await openDriver(c, cur!);
  const byBackend = new Map<string, MigrateRow[]>();
  for (const r of rows) byBackend.set(r.backend_id, [...(byBackend.get(r.backend_id) ?? []), r]);

  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  let copied = 0;
  let failed = 0;
  let missing = 0;
  const errors: { key: string; code: string }[] = [];
  /** [the source bucket's public URL, /media/<key>] for each copied object (see below). */
  const relink: [string, string][] = [];
  for (const [backendId, group] of byBackend) {
    const src = await driverForBackend(c, backendId, drivers);
    const byKey = new Map(group.map(r => [r.key, r]));
    if (!src) {
      for (const r of group) stmts.push(db.prepare(`UPDATE media_objects SET status = 'missing' WHERE id = ?`).bind(r.id));
      missing += group.length;
      continue;
    }
    const res = await copyBatch(src, dst, group.map(r => r.key), { batchSize: MIGRATE_BATCH, skipExisting: false, concurrency: 4 });
    for (const r of res.results) {
      const row = byKey.get(r.key)!;
      if (r.status === 'copied' || r.status === 'already_present') {
        copied++;
        const size = r.size ?? row.size;
        stmts.push(
          db
            .prepare(`UPDATE media_objects SET backend_id = ?, fallback = 0, migrated_at = ?, size = CASE WHEN size = 0 THEN ? ELSE size END WHERE id = ? AND backend_id = ?`)
            .bind(target.backendId, now, size, row.id, backendId),
        );
        if (target.direction === 'to_platform') {
          stmts.push(db.prepare('UPDATE tournaments SET media_bytes = media_bytes + ?, media_count = media_count + 1 WHERE id = ?').bind(size, p.id));
        }
        // An upload to a public bucket stored that bucket's own URL in photo_url / logo_url. Once the
        // file has moved, point those back at /media/<key>, which follows the object wherever it lives
        // (otherwise the photo keeps loading from the old bucket, and breaks when its owner deletes it).
        const direct = src.publicUrl?.(r.key);
        if (direct) relink.push([direct, `/media/${r.key.split('/').map(encodeURIComponent).join('/')}`]);
      } else if (r.status === 'missing_source') {
        missing++;
        stmts.push(db.prepare(`UPDATE media_objects SET status = 'missing' WHERE id = ?`).bind(row.id));
      } else {
        failed++;
        errors.push({ key: r.key, code: r.errorCode ?? r.status });
      }
    }
  }
  if (relink.length) {
    const map = JSON.stringify(relink);
    const to = (col: string, table: string) =>
      `(SELECT json_extract(e.value, '$[1]') FROM json_each(?1) e WHERE json_extract(e.value, '$[0]') = ${table}.${col})`;
    const hit = (col: string) => `${col} IN (SELECT json_extract(value, '$[0]') FROM json_each(?1))`;
    stmts.push(
      db.prepare(`UPDATE players SET photo_url = ${to('photo_url', 'players')} WHERE tournament_id = ?2 AND ${hit('photo_url')}`).bind(map, p.id),
      db.prepare(`UPDATE teams SET logo_url = ${to('logo_url', 'teams')} WHERE tournament_id = ?2 AND ${hit('logo_url')}`).bind(map, p.id),
      db.prepare(`UPDATE tournaments SET logo_url = ${to('logo_url', 'tournaments')} WHERE id = ?2 AND ${hit('logo_url')}`).bind(map, p.id),
      db.prepare(`UPDATE tournaments SET banner_url = ${to('banner_url', 'tournaments')} WHERE id = ?2 AND ${hit('banner_url')}`).bind(map, p.id),
    );
  }
  stmts.push(
    storageAuditStatement(c, {
      tournamentId: p.id,
      action: 'migrate',
      result: failed ? 'partial' : 'ok',
      backend: cur && target.direction === 'to_tenant' ? cur : null,
      detail: { direction: target.direction, copied, failed, missing },
    }),
  );
  // Retired buckets that no file uses any more are forgotten (their sealed keys with them).
  stmts.push(
    db
      .prepare(
        `DELETE FROM storage_backends WHERE tournament_id = ? AND status = 'disabled'
            AND NOT EXISTS (SELECT 1 FROM media_objects m WHERE m.backend_id = storage_backends.id)`,
      )
      .bind(p.id),
  );
  await db.batch(stmts);

  const left = await db
    .prepare(`SELECT COUNT(*) AS n FROM media_objects WHERE tournament_id = ? AND status = 'active' AND backend_id != ?`)
    .bind(p.id, target.backendId)
    .first<{ n: number }>();
  const remaining = left?.n ?? 0;
  const result: StorageMigrateResult = {
    direction: target.direction,
    copied,
    failed,
    missing,
    remaining,
    done: remaining === 0,
    errors: errors.slice(0, 20),
    view: await storageView(c, p.id, true),
  };
  return json(result);
}
