/**
 * Bring-your-own storage (WP-S): the resolver (tournament backend row -> driver), its pure rules,
 * the test-only loopback, the KEK rules and the console's storageInfo. No network: the S3 driver
 * talks to the in-process fake from packages/storage through a stubbed global fetch.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeS3 } from '../../packages/storage/test/fakes/s3';
import { validateUpload } from '../routes/media';
import { storageInfo } from '../platform/storage';
import { driverForBackend, openDriver, type BackendRow } from '../storage/backends';
import { kekConfigured, storageKeyring } from '../storage/keyring';
import { loopbackEnabled, rewriteLoopback } from '../storage/loopback';
import { sealCredential, serializeSealed, SecretError } from '../storage/pkg';
import {
  FALLBACK_MAX_CAP_BYTES,
  PLATFORM_BACKEND_ID,
  fallbackCapBytes,
  migrationTarget,
  nextStatus,
  planUpload,
  presignCacheSeconds,
  serveMode,
} from '../storage/policy';

const LOCAL = new URL('http://127.0.0.1:4950/api/x');
const PROD = new URL('https://tourney.example.org/api/x');
const env = (over: Record<string, unknown> = {}) => ({ ...over }) as unknown as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('status machine', () => {
  const s = (status: 'active' | 'degraded' | 'failed' | 'unverified' | 'disabled', n = 0) => ({ status, consecutive_failures: n });
  it('auth, misconfig and quota fail the bucket at once', () => {
    expect(nextStatus(s('active'), 'auth')).toEqual({ status: 'failed', consecutive_failures: 1 });
    expect(nextStatus(s('degraded', 2), 'misconfig').status).toBe('failed');
    expect(nextStatus(s('active'), 'quota').status).toBe('failed');
  });
  it('three network or provider errors in a row degrade it; a success restores it', () => {
    let st = s('active');
    st = nextStatus(st, 'network');
    st = nextStatus(st, 'unavailable');
    expect(st).toEqual({ status: 'active', consecutive_failures: 2 });
    st = nextStatus(st, 'throttled');
    expect(st).toEqual({ status: 'degraded', consecutive_failures: 3 });
    expect(nextStatus(st, 'ok')).toEqual({ status: 'active', consecutive_failures: 0 });
  });
  it('request faults change nothing; failed stays failed until a test passes; unverified and disabled never move', () => {
    expect(nextStatus(s('active', 1), 'invalid')).toEqual(s('active', 1));
    expect(nextStatus(s('failed', 1), 'ok')).toEqual({ status: 'failed', consecutive_failures: 0 });
    expect(nextStatus(s('unverified'), 'auth')).toEqual(s('unverified'));
    expect(nextStatus(s('disabled'), 'auth')).toEqual(s('disabled'));
  });
});

describe('where an upload goes (fail closed)', () => {
  const MB = 1024 * 1024;
  const b = (status: 'active' | 'degraded' | 'failed' | 'unverified' | 'disabled', fallback = false, cap = 10 * MB) => ({
    status,
    fallback_enabled: fallback,
    fallback_cap_bytes: cap,
  });
  it('no bucket, or one not switched on: Tourney storage', () => {
    expect(planUpload(null, 0, 100)).toEqual({ target: 'platform', fallback: false });
    expect(planUpload(b('unverified'), 0, 100)).toEqual({ target: 'platform', fallback: false });
    expect(planUpload(b('disabled'), 0, 100)).toEqual({ target: 'platform', fallback: false });
  });
  it('an active or degraded bucket takes it, with the fallback allowed only under the cap', () => {
    expect(planUpload(b('active'), 0, 100)).toEqual({ target: 'tenant', fallbackOk: false });
    expect(planUpload(b('degraded', true), 0, 100)).toEqual({ target: 'tenant', fallbackOk: true });
    expect(planUpload(b('active', true, MB), MB, 1)).toEqual({ target: 'tenant', fallbackOk: false });
  });
  it('a failed bucket refuses uploads unless the owner opted into the capped fallback', () => {
    expect(planUpload(b('failed'), 0, 100)).toEqual({ target: 'none', reason: 'storage_unavailable' });
    expect(planUpload(b('failed', true), 0, 100)).toEqual({ target: 'platform', fallback: true });
    expect(planUpload(b('failed', true, MB), MB - 10, 100)).toEqual({ target: 'none', reason: 'fallback_full' });
    // The cap can never exceed the platform maximum, whatever the row says.
    expect(planUpload(b('failed', true, 10 * FALLBACK_MAX_CAP_BYTES), FALLBACK_MAX_CAP_BYTES, 1)).toEqual({ target: 'none', reason: 'fallback_full' });
  });
  it('fallback caps are clamped to 1..100 MB', () => {
    expect(fallbackCapBytes(undefined)).toBe(25 * MB);
    expect(fallbackCapBytes(0)).toBe(MB);
    expect(fallbackCapBytes(5000)).toBe(FALLBACK_MAX_CAP_BYTES);
  });
});

describe('serving and copying', () => {
  it('public only when the probe said so and there is a public URL; else presigned; else proxied', () => {
    expect(serveMode('public', { publicUrl: true, presignGet: true })).toBe('public');
    expect(serveMode('private', { publicUrl: true, presignGet: true })).toBe('presign');
    expect(serveMode('public', { publicUrl: false, presignGet: true })).toBe('presign');
    expect(serveMode('private', { publicUrl: false, presignGet: false })).toBe('proxy');
  });
  it('a redirect to a presigned URL is cacheable until the signing window ends', () => {
    expect(presignCacheSeconds(new Date('2026-12-02T10:00:00Z'))).toBe(3600);
    expect(presignCacheSeconds(new Date('2026-12-02T10:59:30Z'))).toBe(60);
    expect(presignCacheSeconds(new Date('2026-12-02T10:30:00Z'))).toBe(1800);
  });
  it('copies towards the bucket that takes uploads, back to Tourney storage without one, never from a broken one', () => {
    expect(migrationTarget(null)).toEqual({ backendId: PLATFORM_BACKEND_ID, direction: 'to_platform' });
    expect(migrationTarget({ id: 'b1', status: 'active' })).toEqual({ backendId: 'b1', direction: 'to_tenant' });
    expect(migrationTarget({ id: 'b1', status: 'degraded' })).toEqual({ backendId: 'b1', direction: 'to_tenant' });
    expect(migrationTarget({ id: 'b1', status: 'failed' })).toBeNull();
    expect(migrationTarget({ id: 'b1', status: 'unverified' })).toBeNull();
  });
});

describe('test-only loopback', () => {
  it('maps only <label>.loop<port>.storage-fake.dev over https', () => {
    expect(rewriteLoopback('https://s3.loop4952.storage-fake.dev')).toBe('http://127.0.0.1:4952');
    expect(rewriteLoopback('https://pub.loop4952.storage-fake.dev/photos')).toBe('http://127.0.0.1:4952/__pub/photos');
    expect(rewriteLoopback('https://s3.us-west-004.backblazeb2.com')).toBe('https://s3.us-west-004.backblazeb2.com');
    expect(rewriteLoopback('http://s3.loop4952.storage-fake.dev')).toBe('http://s3.loop4952.storage-fake.dev');
    expect(rewriteLoopback('https://s3.loop80.storage-fake.dev')).toBe('https://s3.loop80.storage-fake.dev');
    expect(rewriteLoopback('https://evil.com/s3.loop4952.storage-fake.dev')).toBe('https://evil.com/s3.loop4952.storage-fake.dev');
  });
  it('is on only for localhost requests with the test flag', () => {
    expect(loopbackEnabled({ env: env({ STORAGE_TEST_LOOPBACK: 'on' }), url: LOCAL })).toBe(true);
    expect(loopbackEnabled({ env: env({ STORAGE_TEST_LOOPBACK: ' ON ' }), url: new URL('http://localhost:4970/api/x') })).toBe(true);
    // The fake Google marker no longer switches the storage loopback on.
    expect(loopbackEnabled({ env: env({ GOOGLE_OAUTH_MOCK: 'http://127.0.0.1:4952' }), url: LOCAL })).toBe(false);
    expect(loopbackEnabled({ env: env(), url: LOCAL })).toBe(false);
    expect(loopbackEnabled({ env: env({ STORAGE_TEST_LOOPBACK: 'yes' }), url: LOCAL })).toBe(false);
  });
  it('can never be on in production: any non-localhost host refuses, whatever the flag', () => {
    for (const host of ['https://tourney.samadmj4.workers.dev/api/x', 'https://tourney.example.org/api/x', 'http://localhost.evil.example/api/x', 'http://127.0.0.1.nip.io/api/x', 'http://10.0.0.1/api/x']) {
      expect(loopbackEnabled({ env: env({ STORAGE_TEST_LOOPBACK: 'on', GOOGLE_OAUTH_MOCK: 'x' }), url: new URL(host) })).toBe(false);
    }
    expect(loopbackEnabled({ env: env({ STORAGE_TEST_LOOPBACK: 'on' }), url: PROD })).toBe(false);
  });
  it('no deployed config sets the test flags', () => {
    for (const file of ['wrangler.jsonc', 'wrangler.demo.jsonc']) {
      const text = readFileSync(resolve(import.meta.dirname, '../..', file), 'utf8');
      expect(text, file).not.toMatch(/STORAGE_TEST_LOOPBACK|GOOGLE_OAUTH_MOCK/);
    }
  });
});

describe('key-encryption keys', () => {
  it('without CRED_KEK_V1 production refuses (503) and only localhost gets the development key', async () => {
    expect(kekConfigured(env())).toBe(false);
    await expect(storageKeyring({ env: env(), url: PROD })).rejects.toMatchObject({ status: 503, code: 'storage_unavailable' });
    await expect(storageKeyring({ env: env(), url: LOCAL })).resolves.toMatchObject({ current: 1 });
  });
  it('a configured KEK is used everywhere, the newest version seals', async () => {
    const k1 = btoa('0123456789abcdef0123456789abcdef');
    const k2 = btoa('fedcba9876543210fedcba9876543210');
    expect(kekConfigured(env({ CRED_KEK_V1: k1 }))).toBe(true);
    const ring = await storageKeyring({ env: env({ CRED_KEK_V1: k1, CRED_KEK_V2: k2 }), url: PROD });
    expect(ring.current).toBe(2);
    await expect(storageKeyring({ env: env({ CRED_KEK_V1: 'too-short' }), url: PROD })).rejects.toMatchObject({ status: 503 });
  });
});

// ------------------------------------------------------------------------------- resolver

const CREDS = { AKIDTENANT00000000001: { secret: 'tenant-secret-0000000000000000000000001' } };

async function sealedRow(over: Partial<BackendRow> = {}, config: Record<string, unknown> = {}): Promise<BackendRow> {
  const ring = await storageKeyring({ env: env(), url: LOCAL });
  const id = over.id ?? 'backend-1';
  const tid = over.tournament_id ?? 'tour-1';
  const ctx = (field: string) => ({ tenantId: tid, credentialId: id, field });
  return {
    id,
    tournament_id: tid,
    provider: 'generic',
    kind: 's3',
    config: JSON.stringify({
      kind: 's3',
      provider: 'generic',
      endpoint: 'https://s3.tenant-storage.dev',
      region: 'test-region-1',
      addressing: 'path',
      bucket: 'photos',
      keyPrefix: 'tourney/',
      ...config,
    }),
    form: '{}',
    endpoint_host: 's3.tenant-storage.dev',
    bucket: 'photos',
    key_id_hint: '••••••••0001',
    access_key_id_sealed: serializeSealed(await sealCredential(ring, 'AKIDTENANT00000000001', ctx('accessKeyId'))),
    secret_sealed: serializeSealed(await sealCredential(ring, CREDS.AKIDTENANT00000000001.secret, ctx('secretAccessKey'))),
    key_version: 1,
    status: 'active',
    mode: 'private',
    capabilities: '{}',
    last_verified_at: null,
    last_verify_ok: 1,
    last_verify: null,
    last_error_code: null,
    consecutive_failures: 0,
    cache_gen: 0,
    fallback_enabled: 0,
    fallback_cap_bytes: 0,
    created_by: null,
    created_at: '2026-12-02T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
    activated_at: null,
    disabled_at: null,
    ...over,
  };
}

/** Minimal D1: storage_backends lookups by id. */
function fakeDb(rows: BackendRow[]): D1Database {
  return {
    prepare: () => ({
      bind: (id: string) => ({ first: async () => rows.find((r) => r.id === id) ?? null }),
    }),
  } as unknown as D1Database;
}

describe('resolver: backend row -> driver', () => {
  it('opens the sealed keys and talks to the tenant bucket (signed, under its folder)', async () => {
    const fake = new FakeS3({ region: 'test-region-1', credentials: { ...CREDS }, buckets: ['photos'] });
    vi.stubGlobal('fetch', fake.fetch);
    const row = await sealedRow();
    const driver = await openDriver({ env: env(), url: LOCAL }, row);
    expect(driver.backendId).toBe('s3:generic');
    await driver.put('player-photos/tour-1/1-ab.webp', new Uint8Array([1, 2, 3]), { contentType: 'image/webp' });
    expect([...fake.buckets.get('photos')!.keys()]).toEqual(['tourney/player-photos/tour-1/1-ab.webp']);
    const back = await driver.get('player-photos/tour-1/1-ab.webp');
    expect(new Uint8Array(await back!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    // Nothing the driver exposes carries the secret.
    expect(JSON.stringify(driver)).not.toContain(CREDS.AKIDTENANT00000000001.secret);
  });

  it('a sealed key copied to another tournament or backend does not open', async () => {
    const row = await sealedRow();
    await expect(openDriver({ env: env(), url: LOCAL }, { ...row, tournament_id: 'tour-2' })).rejects.toBeInstanceOf(SecretError);
    await expect(openDriver({ env: env(), url: LOCAL }, { ...row, id: 'backend-2' })).rejects.toBeInstanceOf(SecretError);
    // Field swap: the access key ID sealed as the secret.
    await expect(openDriver({ env: env(), url: LOCAL }, { ...row, secret_sealed: row.access_key_id_sealed! })).rejects.toBeInstanceOf(SecretError);
  });

  it('rows sealed with the development key never open in production', async () => {
    const row = await sealedRow();
    await expect(openDriver({ env: env(), url: PROD }, row)).rejects.toMatchObject({ status: 503 });
    await expect(openDriver({ env: env({ CRED_KEK_V1: btoa('0123456789abcdef0123456789abcdef') }), url: PROD }, row)).rejects.toBeInstanceOf(SecretError);
  });

  it('under the test loopback, storage-fake.dev endpoints go to 127.0.0.1; otherwise they are left alone', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (input: Request | string | URL) => {
      seen.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return new Response(null, { status: 200 });
    });
    const row = await sealedRow({}, { endpoint: 'https://s3.loop4952.storage-fake.dev', publicBaseUrl: 'https://pub.loop4952.storage-fake.dev/photos' });
    const on = await openDriver({ env: env({ STORAGE_TEST_LOOPBACK: 'on' }), url: LOCAL }, row);
    await on.head('a.webp');
    expect(seen.pop()).toMatch(/^http:\/\/127\.0\.0\.1:4952\/photos\/tourney\/a\.webp$/);
    expect(on.publicUrl?.('a.webp')).toBe('http://127.0.0.1:4952/__pub/photos/tourney/a.webp');
    const off = await openDriver({ env: env(), url: LOCAL }, row);
    await off.head('a.webp');
    expect(seen.pop()).toMatch(/^https:\/\/s3\.loop4952\.storage-fake\.dev\//);
  });

  it('platform-r2 is the R2 binding; an unknown backend id resolves to nothing', async () => {
    const MEDIA = { head: async () => null } as unknown as R2Bucket;
    const row = await sealedRow();
    const c = { env: env({ MEDIA, DB: fakeDb([row]) }), url: LOCAL };
    expect((await driverForBackend(c, PLATFORM_BACKEND_ID))?.backendId).toBe('r2-binding');
    expect((await driverForBackend(c, 'backend-1'))?.backendId).toBe('s3:generic');
    expect(await driverForBackend(c, 'gone')).toBeNull();
  });
});

describe('platform console storage column', () => {
  it('platform R2 by default, and for a bucket saved but never switched on', () => {
    expect(storageInfo({ media_bytes: 2048, media_count: 3 })).toEqual({ backend: 'platform-r2', health: 'ok', bytes: 2048, objects: 3 });
    expect(storageInfo({ media_bytes: 1, media_count: 1, storage_backend: JSON.stringify({ provider: 'r2', status: 'unverified' }) }).backend).toBe('platform-r2');
  });
  it('a connected bucket reports provider, health, last test and its own files', () => {
    const info = storageInfo({
      media_bytes: 500,
      media_count: 2,
      storage_backend: JSON.stringify({ provider: 'b2', status: 'degraded', mode: 'public', last_verified_at: '2026-12-01T10:00:00.000Z', last_error_code: 'network' }),
      storage_usage: JSON.stringify({ objects: 7, bytes: 9000 }),
    });
    expect(info).toEqual({
      backend: 'byo',
      provider: 'b2',
      provider_name: 'Backblaze B2',
      status: 'degraded',
      health: 'degraded',
      mode: 'public',
      checked_at: '2026-12-01T10:00:00.000Z',
      last_error_code: 'network',
      bytes: 9000,
      objects: 7,
      platform_bytes: 500,
      platform_objects: 2,
    });
    expect(storageInfo({ storage_backend: { provider: 'aws', status: 'failed' } })).toMatchObject({ backend: 'byo', health: 'unreachable', bytes: 0 });
  });
});

describe('upload check', () => {
  it('uses the package sniffer but keeps the app to JPEG, PNG and WebP', () => {
    const gif = new TextEncoder().encode('GIF89a......');
    expect(validateUpload('image/gif', gif)).toMatchObject({ status: 415 });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expect(validateUpload('image/png', png)).toEqual({ ext: 'png' });
  });
});
