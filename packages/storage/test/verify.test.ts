import { describe, expect, it } from 'vitest';
import { createDriver, createMemoryDriver, verifyConnection, type S3Config, type StorageDriver, type VerifyReport } from '../src/index.js';
import { FakeS3, type Perm } from './fakes/s3.js';

const noSleep = async () => {};
const statuses = (r: VerifyReport) => r.steps.map((s) => `${s.n}:${s.status}`).join(' ');
const step = (r: VerifyReport, id: string) => r.steps.find((s) => s.id === id)!;

function s3(perms?: Perm[], over: Partial<S3Config> = {}, fakeOver: Partial<ConstructorParameters<typeof FakeS3>[0]> = {}) {
  const fake = new FakeS3({
    region: 'eu-west-2',
    credentials: { AKIDVERIFY: { secret: 'verify-secret', perms } },
    buckets: ['photos'],
    ...fakeOver,
  });
  const cfg: S3Config = {
    kind: 's3',
    provider: 'aws',
    endpoint: 'https://s3.eu-west-2.amazonaws.com',
    region: 'eu-west-2',
    addressing: 'path',
    bucket: 'photos',
    accessKeyId: 'AKIDVERIFY',
    secretAccessKey: 'verify-secret',
    keyPrefix: 'tourney/',
    ...over,
  };
  return { fake, driver: createDriver(cfg, { fetch: fake.fetch, sleep: noSleep }) };
}

describe('verifyConnection', () => {
  it('passes steps 1–4 and 7 on a private memory bucket and leaves nothing behind', async () => {
    const d = createMemoryDriver();
    const r = await verifyConnection(d);
    expect(statuses(r)).toBe('1:pass 2:pass 3:pass 4:pass 5:skip 6:skip 7:pass');
    expect(r).toMatchObject({ canSave: true, mode: 'private', cleanedUp: true });
    expect(r.probeKey).toMatch(/^\.tourney-check-[0-9a-f]{16}\.txt$/);
    expect(d.store.size).toBe(0);
    expect(r.steps.map((s) => s.label)).toEqual([
      'Can reach your storage',
      'Can see your bucket',
      'Can upload',
      'Can read back',
      'Photos are public',
      'This website is allowed (CORS)',
      'Can delete',
    ]);
  });

  it('detects a public bucket with an anonymous GET', async () => {
    const d = createMemoryDriver({ publicBaseUrl: 'https://media.example.com' });
    const r = await verifyConnection(d, { fetch: d.publicFetch('public') });
    expect(step(r, 'public').status).toBe('pass');
    expect(r.mode).toBe('public');
  });

  it('a private bucket with a public URL is a soft warning, not a failure', async () => {
    const d = createMemoryDriver({ publicBaseUrl: 'https://media.example.com' });
    const r = await verifyConnection(d, { fetch: d.publicFetch('private') });
    expect(step(r, 'public')).toMatchObject({ status: 'warn', error: { hint: 'not_public' } });
    expect(r).toMatchObject({ canSave: true, mode: 'private' });
  });

  it('a wrong public URL says so', async () => {
    const d = createMemoryDriver({ publicBaseUrl: 'https://media.example.com' });
    const r = await verifyConnection(d, { fetch: async () => new Response('nope', { status: 404 }) });
    expect(step(r, 'public').error?.hint).toBe('public_url_wrong');
  });

  it('happy path against S3, probe object under the prefix', async () => {
    const { fake, driver } = s3();
    const r = await verifyConnection(driver, { random: () => 'fixed' });
    expect(statuses(r)).toBe('1:pass 2:pass 3:pass 4:pass 5:skip 6:skip 7:pass');
    const put = fake.requests.find((q) => q.method === 'PUT')!;
    expect(new URL(put.url).pathname).toBe('/photos/tourney/.tourney-check-fixed.txt');
    expect(fake.buckets.get('photos')!.size).toBe(0);
    expect(fake.requests.some((q) => new URL(q.url).pathname === '/' && q.method === 'GET')).toBe(false); // never ListBuckets
  });

  it('wrong secret: reachable, then step 2 explains the signature mismatch', async () => {
    const { driver } = s3(undefined, { secretAccessKey: 'wrong' });
    const r = await verifyConnection(driver);
    expect(statuses(r)).toBe('1:pass 2:fail 3:skip 4:skip 5:skip 6:skip 7:skip');
    expect(step(r, 'bucket').error).toMatchObject({ code: 'auth', hint: 'signature_mismatch', providerCode: 'SignatureDoesNotMatch' });
    expect(r.canSave).toBe(false);
  });

  it('wrong region: names the right one', async () => {
    const { driver } = s3(undefined, { region: 'us-east-1' });
    const r = await verifyConnection(driver);
    expect(step(r, 'bucket').error).toMatchObject({ hint: 'wrong_region', hintText: 'Your bucket is in a different region. Set Region to `eu-west-2`.' });
  });

  it('missing bucket', async () => {
    const { driver } = s3(undefined, { bucket: 'nope' });
    const r = await verifyConnection(driver);
    expect(step(r, 'bucket').error).toMatchObject({ code: 'misconfig', hint: 'no_such_bucket' });
  });

  it('read-only key: bucket visible, upload denied', async () => {
    const { driver } = s3(['read', 'list']);
    const r = await verifyConnection(driver);
    expect(statuses(r)).toBe('1:pass 2:pass 3:fail 4:skip 5:skip 6:skip 7:skip');
    expect(step(r, 'upload').error?.hint).toBe('read_only_key');
  });

  it('key without list permission fails at the bucket step', async () => {
    const { driver } = s3(['read', 'write', 'delete']);
    const r = await verifyConnection(driver);
    expect(step(r, 'bucket').error?.hint).toBe('bucket_access_denied');
  });

  it('key without delete permission: saved with a warning, probe may linger', async () => {
    const { driver } = s3(['read', 'write', 'list']);
    const r = await verifyConnection(driver);
    expect(statuses(r)).toBe('1:pass 2:pass 3:pass 4:pass 5:skip 6:skip 7:warn');
    expect(step(r, 'delete').error?.hint).toBe('cannot_delete');
    expect(r).toMatchObject({ canSave: true, cleanedUp: false });
  });

  it('unreachable endpoint fails step 1 in plain words', async () => {
    const d = createDriver(
      { kind: 's3', provider: 'generic', endpoint: 'https://s3.typo.example.net', region: 'us-east-1', addressing: 'path', bucket: 'bkt', accessKeyId: 'a', secretAccessKey: 'b', retries: 0 },
      { fetch: async () => { throw new TypeError('fetch failed'); } },
    );
    const r = await verifyConnection(d);
    expect(statuses(r)).toBe('1:fail 2:skip 3:skip 4:skip 5:skip 6:skip 7:skip');
    expect(step(r, 'reach').error).toMatchObject({ code: 'network', hint: 'unreachable' });
    expect(step(r, 'reach').error?.hintText).toBe("We couldn't reach that address. Check the Endpoint for typos.");
  });

  it('a redirect on the bucket HEAD fails step 1', async () => {
    const d = createDriver(
      { kind: 's3', provider: 'aws', endpoint: 'https://s3.amazonaws.com', region: 'us-east-1', addressing: 'virtual', bucket: 'bkt', accessKeyId: 'a', secretAccessKey: 'b' },
      { fetch: async () => new Response(null, { status: 301, headers: { 'x-amz-bucket-region': 'eu-west-1' } }) },
    );
    const r = await verifyConnection(d);
    expect(step(r, 'reach').error).toMatchObject({ hint: 'wrong_region', hintText: expect.stringContaining('eu-west-1') });
  });

  it('read-back mismatch fails step 4 but the probe is still deleted', async () => {
    const mem = createMemoryDriver();
    const liar: StorageDriver = new Proxy(mem, {
      get(t, p, rcv) {
        if (p === 'get') return async () => ({ key: 'x', size: 3, body: new Blob(['bad']).stream(), arrayBuffer: async () => new TextEncoder().encode('bad').buffer });
        const v = Reflect.get(t, p, rcv);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const r = await verifyConnection(liar);
    expect(statuses(r)).toBe('1:pass 2:pass 3:pass 4:fail 5:skip 6:skip 7:pass');
    expect(step(r, 'readback').error?.hint).toBe('read_back_mismatch');
    expect(mem.store.size).toBe(0);
  });

  it('CORS probe passes when the bucket allows the app origin', async () => {
    const { fake, driver } = s3(undefined, {}, { corsOrigins: ['https://tourney.example.org'] });
    const r = await verifyConnection(driver, { corsOrigin: 'https://tourney.example.org', fetch: fake.fetch });
    expect(step(r, 'cors').status).toBe('pass');
  });

  it('CORS probe warns with the paste-this-rule hint otherwise', async () => {
    const { fake, driver } = s3();
    const r = await verifyConnection(driver, { corsOrigin: 'https://tourney.example.org', fetch: fake.fetch });
    expect(step(r, 'cors')).toMatchObject({ status: 'warn', blocking: false, error: { code: 'cors', hint: 'cors_blocked' } });
    expect(r.canSave).toBe(true);
  });

  it('GCS auth failures add the "new keys take a minute" hint', async () => {
    const { driver } = s3(undefined, { accessKeyId: 'GOOGNEWKEY' });
    const r = await verifyConnection(driver, { provider: 'gcs' });
    const e = step(r, 'bucket').error!;
    expect(e.hint).toBe('invalid_access_key');
    expect(e.alsoHints.map((h) => h.hint)).toContain('gcs_key_propagation');
  });

  it('times out a hanging step', async () => {
    const mem = createMemoryDriver();
    const slow: StorageDriver = new Proxy(mem, {
      get(t, p, rcv) {
        if (p === 'list') return () => new Promise(() => {});
        const v = Reflect.get(t, p, rcv);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const r = await verifyConnection(slow, { timeoutMs: 30 });
    expect(step(r, 'bucket').error).toMatchObject({ code: 'network', hint: 'timeout' });
  });
});
