/**
 * Bring-your-own storage (WP-S) against `wrangler dev --local`: /api/tournaments/:id/storage,
 * uploads to a tenant bucket, serving modes, fail-closed with the capped fallback, copying.
 *
 * The tenant bucket is packages/storage's strict SigV4 fake S3, served over HTTP on 127.0.0.1 (a
 * port in 4950-4959, or API_S3_PORT) by this file. The Worker reaches it through the test-only loopback
 * (worker/storage/loopback.ts): endpoints `https://s3.loop<port>.storage-fake.dev` pass the real
 * SSRF validation and are rewritten to the fake only for localhost requests in test mode.
 */
import { execFileSync } from 'node:child_process';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as netServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeS3 } from '../../../packages/storage/test/fakes/s3';
import type { StorageMigrateResult, StorageVerifyResult, StorageView } from '../../../src/types/storage';
import { BASE, Client, GOOGLE, anon, captain, createTournament, fixtures as F, login, signUp, type ApiResult } from './harness';

const AK = 'AKIDTENANTAPI0000001';
const SECRET = 'tenant-api-secret-000000000000000000001';
const REGION = 'test-region-1';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);

// ------------------------------------------------------------------------- fake tenant bucket

const fake = new FakeS3({ region: REGION, credentials: { [AK]: { secret: SECRET } }, buckets: ['photos', 'vault'] });
/** Buckets whose objects the fake serves anonymously under /__pub/<bucket>/<key>. */
const PUBLIC_BUCKETS = new Set(['photos']);
let server: Server;
let PORT = 0;

function portBusy(port: number): boolean {
  try {
    return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().length > 0;
  } catch {
    return false;
  }
}
const canBind = (port: number) =>
  new Promise<boolean>((ok) => {
    const s = netServer();
    s.once('error', () => ok(false));
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
  });

/** API_S3_PORT, else a free port in 4950-4959 that the Worker and fake Google are not using. */
async function pickPort(): Promise<number> {
  const pinned = Number(process.env.API_S3_PORT);
  if (pinned) {
    if (portBusy(pinned) || !(await canBind(pinned))) throw new Error(`API_S3_PORT ${pinned} is busy`);
    return pinned;
  }
  const taken = new Set([process.env.API_PORT, process.env.API_INSPECTOR_PORT, process.env.API_GOOGLE_PORT, new URL(BASE).port].map(Number));
  for (let p = 4950; p <= 4959; p++) if (!taken.has(p) && !portBusy(p) && (await canBind(p))) return p;
  throw new Error('no free port in 4950-4959 for the fake S3');
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `127.0.0.1:${PORT}`}`);
  let r: Response;
  if (url.pathname.startsWith('/__pub/')) {
    const [bucket = '', ...rest] = url.pathname.slice('/__pub/'.length).split('/');
    const key = rest.map(decodeURIComponent).join('/');
    const o = PUBLIC_BUCKETS.has(bucket) ? fake.buckets.get(bucket)?.get(key) : undefined;
    r = o ? new Response(new Uint8Array(o.bytes), { status: 200, headers: { 'content-type': o.contentType } }) : new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
  } else {
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
    const method = req.method ?? 'GET';
    r = await fake.handle(new Request(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks) }));
  }
  const out: Record<string, string> = {};
  r.headers.forEach((v, k) => (out[k] = v));
  res.writeHead(r.status, out);
  res.end(r.body ? Buffer.from(await r.arrayBuffer()) : undefined);
}

beforeAll(async () => {
  PORT = await pickPort();
  server = createServer((req, res) => {
    handle(req, res).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(PORT, '127.0.0.1', () => ok());
  });
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((ok) => server.close(() => ok()));
});

// ------------------------------------------------------------------------------------ helpers

const endpoint = () => `https://s3.loop${PORT}.storage-fake.dev`;
const publicBase = (bucket = 'photos') => `https://pub.loop${PORT}.storage-fake.dev/${bucket}`;
const S = (id: string, sub = '') => `/api/tournaments/${id}/storage${sub}`;

function genericFields(over: Record<string, string | boolean | undefined> = {}) {
  return { endpoint: endpoint(), region: REGION, bucket: 'photos', keyPrefix: 'tourney/', accessKeyId: AK, secretAccessKey: SECRET, publicBaseUrl: publicBase(), ...over };
}

async function upload(c: Client, tournamentId: string, bucket = 'player-photos'): Promise<ApiResult<{ key: string; url: string; backend: string; fallback: boolean; code?: string }>> {
  const res = await fetch(`${BASE}/api/media/${bucket}?tournament_id=${tournamentId}`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', cookie: c.cookie ?? '' },
    body: PNG,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

const media = (path: string, query = '') => fetch(`${BASE}${path}${query}`, { redirect: 'manual' });

/** A fresh organiser with a fresh tournament (storage rate limits are per tournament and always on). */
async function owner(label: string): Promise<{ c: Client; id: string }> {
  const c = await signUp(`storage-${label}`);
  const t = await createTournament(c);
  return { c, id: t.tournament.id };
}

/** Save + test + switch on a bucket. */
async function connect(c: Client, id: string, fields = genericFields(), acceptPrivate = false): Promise<StorageView> {
  const put = await c.request<StorageView>('PUT', S(id), { provider: 'generic', fields });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  const v = await c.post<StorageVerifyResult>(S(id, '/verify'));
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  expect(v.body.can_save, JSON.stringify(v.body.steps)).toBe(true);
  const a = await c.post<StorageView>(S(id, '/activate'), { accept_private: acceptPrivate });
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  return a.body;
}

const tenantKey = (key: string, bucket = 'photos', prefix = 'tourney/') => fake.buckets.get(bucket)!.has(`${prefix}${key}`);

// -------------------------------------------------------------------------------------- tests

describe('who may see and change storage', () => {
  let A: Client;
  let A2: Client;
  let B: Client;
  beforeAll(async () => {
    [A, A2, B] = await Promise.all([login(F.A), login(F.A2), login(F.B)]);
  });

  it('owner reads and manages; co-admin reads only; strangers, captains and the signed-out get nothing', async () => {
    const own = await A.get<StorageView>(S(F.TA.id));
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({ can_manage: true, backend: null, uploads_to: 'platform', available: true });

    const co = await A2.get<StorageView>(S(F.TA.id));
    expect(co.status).toBe(200);
    expect(co.body.can_manage).toBe(false);

    expect((await anon().get(S(F.TA.id))).status).toBe(401);
    expect((await B.get(S(F.TA.id))).status).toBe(403);
    expect((await (await captain(F.captainA.inviteToken)).get(S(F.TA.id))).status).toBe(403);
    expect((await A.get(S('no-such-tournament'))).status).toBe(403);
  });

  it('only the owner may save, test, switch on, copy, change the fallback or disconnect', async () => {
    const body = { provider: 'generic', fields: genericFields() };
    for (const c of [A2, B]) {
      expect((await c.request('PUT', S(F.TA.id), body)).status).toBe(403);
      expect((await c.patch(S(F.TA.id), { fallback_enabled: true })).status).toBe(403);
      expect((await c.post(S(F.TA.id, '/verify'))).status).toBe(403);
      expect((await c.post(S(F.TA.id, '/activate'), {})).status).toBe(403);
      expect((await c.post(S(F.TA.id, '/migrate'))).status).toBe(403);
      expect((await c.del(S(F.TA.id))).status).toBe(403);
    }
    // B cannot touch TA's storage, nor A TB's.
    expect((await A.request('PUT', S(F.TB.id), body)).status).toBe(403);
    expect((await A.get(S(F.TB.id))).status).toBe(403);
    expect((await A.get<StorageView>(S(F.TA.id))).body.backend).toBeNull();
  });
});

describe('saving settings', () => {
  it('rejects endpoints that point inside, at the app, or at the wrong provider (SSRF), and saves nothing', async () => {
    const { c, id } = await owner('ssrf');
    const bad: [string, Record<string, string>, string][] = [
      ['generic', { endpoint: 'http://s3.example-store.com' }, 'endpoint'],
      ['generic', { endpoint: 'https://127.0.0.1' }, 'endpoint'],
      ['generic', { endpoint: 'https://169.254.169.254' }, 'endpoint'],
      ['generic', { endpoint: 'https://[::1]' }, 'endpoint'],
      ['generic', { endpoint: 'https://0x7f000001' }, 'endpoint'],
      ['generic', { endpoint: 'https://localhost' }, 'endpoint'],
      ['generic', { endpoint: 'https://metadata.google.internal' }, 'endpoint'],
      ['generic', { endpoint: 'https://10.0.0.1.nip.io' }, 'endpoint'],
      ['generic', { endpoint: 'https://user:pw@s3.example-store.com' }, 'endpoint'],
      ['generic', { endpoint: 'https://tourney.samadmj4.workers.dev' }, 'endpoint'],
      ['generic', { publicBaseUrl: 'https://192.168.1.10/photos' }, 'publicBaseUrl'],
      ['b2', { endpoint: 'https://evil-storage.com' }, 'endpoint'],
      ['r2', { accountId: 'not-an-account' }, 'accountId'],
    ];
    for (const [provider, over, field] of bad) {
      const r = await c.request<{ code: string; details: { field: string } }>('PUT', S(id), { provider, fields: genericFields(over) });
      expect(r.status, `${provider} ${JSON.stringify(over)}`).toBe(400);
      expect(r.body.code).toBe('invalid_storage_settings');
      expect(r.body.details.field, JSON.stringify(over)).toBe(field);
    }
    expect((await c.request('PUT', S(id), { provider: 'nope', fields: {} })).status).toBe(400);
    expect((await c.get<StorageView>(S(id))).body.backend).toBeNull();
  });

  it('resolves the endpoint over DNS-over-HTTPS: a private answer is refused, an unanswered lookup only warns', async () => {
    const { c, id } = await owner('dns');
    // The fake resolver (fakeGoogle.ts /dns-query, STORAGE_TEST_DOH_URL); no real resolver is asked.
    await fetch(`${GOOGLE}/__dns`, {
      method: 'POST',
      body: JSON.stringify({ 'inside.example-store.com': { A: ['10.0.0.5'] }, 'outside.example-store.com': { A: ['104.16.1.1'] }, 'cdn-inside.example-store.com': { AAAA: ['fd00::1'] } }),
    });
    const inside = await c.request<{ code: string; details: { field: string; hint: string } }>('PUT', S(id), { provider: 'generic', fields: genericFields({ endpoint: 'https://inside.example-store.com' }) });
    expect(inside.status).toBe(400);
    expect(inside.body).toMatchObject({ code: 'invalid_storage_settings', details: { field: 'endpoint', hint: 'endpoint_private_address' } });
    const pub = await c.request<{ details: { field: string } }>('PUT', S(id), {
      provider: 'generic',
      fields: genericFields({ endpoint: 'https://outside.example-store.com', publicBaseUrl: 'https://cdn-inside.example-store.com/photos' }),
    });
    expect(pub.status).toBe(400);
    expect(pub.body.details.field).toBe('publicBaseUrl');
    expect((await c.get<StorageView>(S(id))).body.backend).toBeNull();
    // A public answer saves; so does a name the resolver cannot answer (soft: the test would fail on its own).
    expect((await c.request('PUT', S(id), { provider: 'generic', fields: genericFields({ endpoint: 'https://outside.example-store.com', publicBaseUrl: undefined }) })).status).toBe(200);
    expect((await c.request('PUT', S(id), { provider: 'generic', fields: genericFields({ endpoint: 'https://unknown.example-store.com', publicBaseUrl: undefined }) })).status).toBe(200);
  });

  it('never returns a secret, keeps saved keys on edit, and refuses a new key ID without its secret', async () => {
    const { c, id } = await owner('secrets');
    const put = await c.request<StorageView>('PUT', S(id), { provider: 'generic', fields: genericFields() });
    expect(put.status).toBe(200);
    const get = await c.get<StorageView>(S(id));
    for (const text of [JSON.stringify(put.body), JSON.stringify(get.body)]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(AK);
    }
    expect(get.body.backend).toMatchObject({ status: 'unverified', provider: 'generic', bucket: 'photos', key_prefix: 'tourney/', key_id_hint: `••••••••${AK.slice(-4)}` });
    expect(get.body.backend!.form).not.toHaveProperty('secretAccessKey');
    expect(get.body.backend!.form).not.toHaveProperty('accessKeyId');
    expect(get.body.uploads_to).toBe('platform');

    // Edit without keys: the saved ones are kept (the test still passes).
    const edit = await c.request<StorageView>('PUT', S(id), { provider: 'generic', fields: genericFields({ accessKeyId: undefined, secretAccessKey: undefined }) });
    expect(edit.status).toBe(200);
    const v = await c.post<StorageVerifyResult>(S(id, '/verify'));
    expect(v.body.can_save).toBe(true);
    expect(JSON.stringify(v.body)).not.toContain(SECRET);

    const newId = await c.request<{ code: string; details: { field: string } }>('PUT', S(id), {
      provider: 'generic',
      fields: genericFields({ accessKeyId: 'AKIDSOMEOTHERKEY0001', secretAccessKey: undefined }),
    });
    expect(newId.status).toBe(400);
    expect(newId.body.details.field).toBe('secretAccessKey');
  });
});

describe('connection test and switching on', () => {
  it('names the failing step with a plain hint, then passes once the key is right', async () => {
    const { c, id } = await owner('verify');
    expect((await c.post(S(id, '/verify'))).status).toBe(409); // nothing saved yet
    await c.request('PUT', S(id), { provider: 'generic', fields: genericFields({ secretAccessKey: 'wrong-secret-0000000000000000000000000' }) });
    const bad = await c.post<StorageVerifyResult>(S(id, '/verify'));
    expect(bad.status).toBe(200);
    expect(bad.body.can_save).toBe(false);
    const failed = bad.body.steps.find((s) => s.status === 'fail')!;
    expect(failed.blocking).toBe(true);
    expect(failed.error?.code).toBe('auth');
    expect(failed.error?.hintText.length).toBeGreaterThan(10);
    const notVerified = await c.post<{ code: string }>(S(id, '/activate'), {});
    expect(notVerified.status).toBe(409);
    expect(notVerified.body.code).toBe('storage_not_verified');
    expect((await c.get<StorageView>(S(id))).body.backend).toMatchObject({ status: 'unverified', last_verify_ok: false, last_error_code: 'auth' });

    await c.request('PUT', S(id), { provider: 'generic', fields: genericFields() });
    const ok = await c.post<StorageVerifyResult>(S(id, '/verify'));
    expect(ok.body.can_save).toBe(true);
    expect(ok.body.mode).toBe('public');
    expect(ok.body.cleaned_up).toBe(true);
    expect(ok.body.steps.map((s) => `${s.id}:${s.status}`)).toEqual(['reach:pass', 'bucket:pass', 'upload:pass', 'readback:pass', 'public:pass', 'cors:skip', 'delete:pass']);
    // The probe object is gone.
    expect([...fake.buckets.get('photos')!.keys()].some((k) => k.includes('.tourney-check-'))).toBe(false);
    const on = await c.post<StorageView>(S(id, '/activate'), {});
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ uploads_to: 'tenant', backend: { status: 'active', mode: 'public' } });
  });

  it('a private bucket needs the explicit "save anyway"', async () => {
    const { c, id } = await owner('private');
    await c.request('PUT', S(id), { provider: 'generic', fields: genericFields({ bucket: 'vault', publicBaseUrl: undefined }) });
    const v = await c.post<StorageVerifyResult>(S(id, '/verify'));
    expect(v.body).toMatchObject({ can_save: true, mode: 'private' });
    expect(v.body.steps.find((s) => s.id === 'public')?.status).not.toBe('pass');
    const refused = await c.post<{ code: string }>(S(id, '/activate'), {});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('confirm_private');
    expect((await c.post<StorageView>(S(id, '/activate'), { accept_private: true })).body.backend?.status).toBe('active');
  });

  it('is rate-limited per tournament', async () => {
    const { c, id } = await owner('rate');
    await c.request('PUT', S(id), { provider: 'generic', fields: genericFields() });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await c.post(S(id, '/verify'))).status);
    // "Other S3-compatible" has the stricter limit (5 per hour).
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

describe('uploads and serving', () => {
  it('goes to the platform before connecting and to the tenant bucket after; each object is served from its backend', async () => {
    const { c, id } = await owner('upload');
    const before = await upload(c, id);
    expect(before.status).toBe(201);
    expect(before.body).toMatchObject({ backend: 'platform', fallback: false });
    expect(before.body.url).toBe(`/media/${before.body.key}`);
    const legacy = await media(before.body.url, '?probe=platform');
    expect(legacy.status).toBe(200);
    expect(new Uint8Array(await legacy.arrayBuffer())).toEqual(PNG);

    await connect(c, id);
    const after = await upload(c, id, 'team-logos');
    expect(after.status).toBe(201);
    expect(after.body.backend).toBe('tenant');
    expect(after.body.key).toMatch(new RegExp(`^team-logos/${id}/`));
    expect(tenantKey(after.body.key)).toBe(true);
    // Public bucket: the stored URL is the bucket's own (no Worker request per view)...
    expect(after.body.url).toBe(`http://127.0.0.1:${PORT}/__pub/photos/tourney/${after.body.key}`);
    expect(new Uint8Array(await (await fetch(after.body.url)).arrayBuffer())).toEqual(PNG);
    // ...and /media/<key> redirects there too.
    const r = await media(`/media/${after.body.key}`);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(after.body.url);
    // The old platform object still serves from R2.
    expect((await media(before.body.url, '?probe=platform-2')).status).toBe(200);

    const view = (await c.get<StorageView>(S(id))).body;
    expect(view.usage.tenant).toEqual({ objects: 1, bytes: PNG.byteLength });
    expect(view.usage.to_copy).toBe(1);
  });

  it('a private bucket is served through presigned GETs that stay the same within the hour', async () => {
    const { c, id } = await owner('presign');
    await connect(c, id, genericFields({ bucket: 'vault', publicBaseUrl: undefined }), true);
    const up = await upload(c, id);
    expect(up.body).toMatchObject({ backend: 'tenant', url: `/media/${up.body.key}` });
    expect(tenantKey(up.body.key, 'vault')).toBe(true);
    const r1 = await media(up.body.url);
    const r2 = await media(up.body.url, '?again');
    expect(r1.status).toBe(302);
    const loc = r1.headers.get('location')!;
    expect(loc).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${PORT}/vault/tourney/`));
    expect(loc).toContain('X-Amz-Signature=');
    expect(r2.headers.get('location')).toBe(loc);
    const maxAge = Number(/max-age=(\d+)/.exec(r1.headers.get('cache-control') ?? '')?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(60);
    expect(maxAge).toBeLessThanOrEqual(3600);
    const got = await fetch(loc);
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
  });
});

describe('fail closed, capped fallback, copying', () => {
  it('refuses uploads when the bucket breaks, uses the fallback only when opted in, and copies it back once fixed', async () => {
    const { c, id } = await owner('failclosed');
    await connect(c, id);
    const creds = fake.opts.credentials as Record<string, { secret: string }>;
    delete creds[AK]; // the owner revoked the key at the provider
    try {
      const refused = await upload(c, id);
      expect(refused.status).toBe(503);
      expect(refused.body.code).toBe('storage_unavailable');
      const failed = (await c.get<StorageView>(S(id))).body;
      expect(failed.backend?.status).toBe('failed');
      expect(failed.uploads_to).toBe('blocked');
      expect((await c.post<{ code: string }>(S(id, '/migrate'))).body.code).toBe('storage_not_ready');

      expect((await c.patch(S(id), { fallback_enabled: true, fallback_cap_mb: 0 })).status).toBe(400);
      const fb = await c.patch<StorageView>(S(id), { fallback_enabled: true, fallback_cap_mb: 1 });
      expect(fb.body.backend).toMatchObject({ fallback_enabled: true, fallback_cap_bytes: 1024 * 1024 });
      const kept = await upload(c, id);
      expect(kept.status).toBe(201);
      expect(kept.body).toMatchObject({ backend: 'platform', fallback: true });
      expect((await c.get<StorageView>(S(id))).body.usage.fallback_bytes).toBe(PNG.byteLength);
      expect((await media(kept.body.url)).status).toBe(200);

      // Still failing: the test says so and nothing switches.
      const still = await c.post<StorageVerifyResult>(S(id, '/verify'));
      expect(still.body.can_save).toBe(false);
      expect(still.body.view.backend?.status).toBe('failed');

      creds[AK] = { secret: SECRET };
      const fixed = await c.post<StorageVerifyResult>(S(id, '/verify'));
      expect(fixed.body.can_save).toBe(true);
      expect(fixed.body.view.backend?.status).toBe('active');
      expect(fixed.body.view.usage.to_copy).toBe(1);

      const m = await c.post<StorageMigrateResult>(S(id, '/migrate'));
      expect(m.status).toBe(200);
      expect(m.body).toMatchObject({ direction: 'to_tenant', copied: 1, failed: 0, remaining: 0, done: true });
      expect(tenantKey(kept.body.key)).toBe(true);
      expect(m.body.view.usage.fallback_bytes).toBe(0);
      expect((await media(kept.body.url, '?after-copy')).status).toBe(302);
    } finally {
      creds[AK] = { secret: SECRET };
    }
  });

  it('copies existing photos in resumable batches, verifies them, and switches each to the bucket', async () => {
    const { c, id } = await owner('migrate');
    const keys: string[] = [];
    for (let i = 0; i < 3; i++) keys.push((await upload(c, id)).body.key);
    await connect(c, id);
    const view = (await c.get<StorageView>(S(id))).body;
    expect(view.usage.to_copy).toBe(3);
    expect(view.usage.tenant.objects).toBe(0);

    const m = await c.post<StorageMigrateResult>(S(id, '/migrate'));
    expect(m.body).toMatchObject({ direction: 'to_tenant', copied: 3, remaining: 0, done: true });
    for (const k of keys) {
      expect(tenantKey(k)).toBe(true);
      const r = await media(`/media/${k}`, '?moved');
      expect(r.status).toBe(302);
      expect(r.headers.get('location')).toContain(`/__pub/photos/tourney/${k}`);
    }
    expect(m.body.view.usage.tenant.objects).toBe(3);
    // A second run has nothing to do.
    expect((await c.post<StorageMigrateResult>(S(id, '/migrate'))).body).toMatchObject({ copied: 0, remaining: 0, done: true });
  });

  it('disconnecting returns uploads to Tourney storage; old photos keep showing and can be copied back', async () => {
    const { c, id } = await owner('disconnect');
    await connect(c, id);
    const inBucket = await upload(c, id);
    expect(inBucket.body.backend).toBe('tenant');

    const off = await c.del<StorageView>(S(id));
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ backend: null, uploads_to: 'platform' });
    expect(off.body.usage.retired.objects).toBe(1);
    expect(off.body.usage.to_copy).toBe(1);
    // Nothing in the bucket was deleted, and the photo still resolves there.
    expect(tenantKey(inBucket.body.key)).toBe(true);
    expect((await media(`/media/${inBucket.body.key}`)).status).toBe(302);
    expect((await upload(c, id)).body.backend).toBe('platform');

    // A player saved with the bucket's own public URL (what the upload returned).
    expect(inBucket.body.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/__pub\//);
    const player = await c.post<{ id: string; photo_url: string }>('/api/players', { tournament_id: id, full_name: 'Direct Url', position: 'MID', photo_url: inBucket.body.url });
    expect(player.status).toBe(201);

    const back = await c.post<StorageMigrateResult>(S(id, '/migrate'));
    expect(back.body).toMatchObject({ direction: 'to_platform', copied: 1, remaining: 0, done: true });
    // Once copied back, the stored URL follows the object (not the old bucket).
    const players = (await c.get<{ id: string; photo_url: string | null }[]>(`/api/tournaments/${id}/players`)).body;
    expect(players.find(x => x.id === player.body.id)?.photo_url).toBe(`/media/${inBucket.body.key}`);
    const served = await media(`/media/${inBucket.body.key}`, '?copied-back');
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
    expect(tenantKey(inBucket.body.key)).toBe(true); // copying never deletes the source

    // A bucket nothing uses any more is forgotten on disconnect.
    await connect(c, id);
    const gone = await c.del<StorageView>(S(id));
    expect(gone.body.usage.retired.objects).toBe(0);
  });
});

// ------------------------------------------------------------------------- streamed uploads

const MB = 1024 * 1024;
/** `size` bytes that sniff as PNG (the rest is noise, so nothing compresses it away). */
function pngOf(size: number): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(size, i + 65536)));
  b.set(PNG);
  return b;
}

async function uploadBytes(c: Client, id: string, body: Uint8Array, bucket = 'player-photos') {
  const res = await fetch(`${BASE}/api/media/${bucket}?tournament_id=${id}`, { method: 'POST', headers: { 'content-type': 'image/png', cookie: c.cookie ?? '' }, body });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as { key: string; url: string; backend: string; fallback: boolean; code?: string; error?: string } };
}

/** Starts an upload that declares `declared` bytes, sends `sent` of them, then drops the connection. */
function cutOffUpload(c: Client, id: string, declared: number, sent: number): Promise<void> {
  const url = new URL(`${BASE}/api/media/player-photos?tournament_id=${id}`);
  return new Promise((done) => {
    const req = httpRequest(url, { method: 'POST', headers: { 'content-type': 'image/png', 'content-length': String(declared), cookie: c.cookie ?? '' } });
    req.on('error', () => done());
    req.on('response', (r) => {
      r.resume();
      done();
    });
    req.write(pngOf(sent), () => setTimeout(() => req.destroy(), 300));
    setTimeout(done, 3000);
  });
}

async function eventually(check: () => Promise<boolean>, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 200));
  }
}

describe('streamed uploads (1 MB cap, never buffered)', () => {
  it('refuses from the headers alone: no Content-Length 411, over 1 MB 413, not an image type 415', async () => {
    const { c, id } = await owner('stream-refuse');
    const chunked = await fetch(`${BASE}/api/media/player-photos?tournament_id=${id}`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', cookie: c.cookie ?? '' },
      body: new Blob([PNG]).stream(),
      duplex: 'half',
    } as RequestInit);
    expect(chunked.status).toBe(411);
    expect((await chunked.json()).code).toBe('length_required');

    const big = await uploadBytes(c, id, pngOf(MB + 1));
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({ code: 'too_large', error: 'Image must be 1 MB or smaller.' });

    const svg = await fetch(`${BASE}/api/media/player-photos?tournament_id=${id}`, { method: 'POST', headers: { 'content-type': 'image/svg+xml', cookie: c.cookie ?? '' }, body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    expect(svg.status).toBe(415);
    const view = (await c.get<StorageView>(S(id))).body;
    expect(view.limits.upload_max_bytes).toBe(MB);
    expect(view.usage.platform.objects).toBe(0);
  });

  it('stores exactly 1 MB byte for byte, in platform R2 and in a tenant bucket', async () => {
    const { c, id } = await owner('stream-1mb');
    const a = pngOf(MB);
    const platform = await uploadBytes(c, id, a);
    expect(platform.status, JSON.stringify(platform.body)).toBe(201);
    expect(platform.body.backend).toBe('platform');
    const served = await media(platform.body.url, '?stream-1mb');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(a);
    expect((await c.get<StorageView>(S(id))).body.usage.platform).toEqual({ objects: 1, bytes: MB });

    await connect(c, id);
    const b = pngOf(MB);
    const tenant = await uploadBytes(c, id, b);
    expect(tenant.status, JSON.stringify(tenant.body)).toBe(201);
    expect(tenant.body.backend).toBe('tenant');
    expect(new Uint8Array(fake.buckets.get('photos')!.get(`tourney/${tenant.body.key}`)!.bytes)).toEqual(b);
    expect((await c.get<StorageView>(S(id))).body.usage.tenant).toEqual({ objects: 1, bytes: MB });
  });

  it('a body cut off mid-upload stores nothing, gives the quota back and does not count against the bucket', async () => {
    const { c, id } = await owner('stream-cut');
    await cutOffUpload(c, id, 600_000, 200_000);
    await eventually(async () => (await c.get<StorageView>(S(id))).body.usage.platform.objects === 0);
    // The reservation was released (a full-size upload still fits and the counter is exact).
    const ok = await uploadBytes(c, id, pngOf(300_000));
    expect(ok.status).toBe(201);
    expect((await c.get<StorageView>(S(id))).body.usage.platform).toEqual({ objects: 1, bytes: 300_000 });

    await connect(c, id);
    const before = fake.buckets.get('photos')!.size;
    await cutOffUpload(c, id, 600_000, 150_000);
    await new Promise((r) => setTimeout(r, 1000));
    expect(fake.buckets.get('photos')!.size).toBe(before);
    const view = (await c.get<StorageView>(S(id))).body;
    expect(view.usage.tenant.objects).toBe(0);
    expect(view.backend?.status).toBe('active');
  });

  it('the capped fallback takes the spare copy of a streamed body the bucket refused', async () => {
    const { c, id } = await owner('stream-fallback');
    await connect(c, id);
    expect((await c.patch<StorageView>(S(id), { fallback_enabled: true, fallback_cap_mb: 2 })).status).toBe(200);
    const creds = fake.opts.credentials as Record<string, { secret: string }>;
    delete creds[AK];
    try {
      const body = pngOf(700_000);
      const kept = await uploadBytes(c, id, body);
      expect(kept.status, JSON.stringify(kept.body)).toBe(201);
      expect(kept.body).toMatchObject({ backend: 'platform', fallback: true });
      expect(new Uint8Array(await (await media(kept.body.url, '?fallback-stream')).arrayBuffer())).toEqual(body);
      expect((await c.get<StorageView>(S(id))).body.usage.fallback_bytes).toBe(700_000);
    } finally {
      creds[AK] = { secret: SECRET };
    }
  });
});
