/**
 * Per-provider request shape through an injected fetch: region string in the credential scope,
 * path vs virtual-hosted URLs, signed Content-Type, and never a checksum, Content-MD5 or ACL header
 * (except Spaces with public links). Also retries, redirects and timeouts.
 */
import { describe, expect, it } from 'vitest';
import { buildStorageConfig, createDriver, type PresetInput, type ProviderId, type S3Config, type StorageEvent } from '../src/index.js';
import { sha256hex } from './fakes/sigv4.js';

interface Captured {
  url: URL;
  method: string;
  headers: Headers;
  redirect?: RequestRedirect;
  signal?: AbortSignal | null;
  body?: Uint8Array;
}

function recorder(respond: (c: Captured) => Response = () => new Response(null, { status: 200, headers: { etag: '"abc"' } })) {
  const calls: Captured[] = [];
  const fetch = async (input: Request | string | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const c: Captured = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      redirect: init?.redirect,
      signal: init?.signal,
      body: init?.body ? new Uint8Array(init.body as Uint8Array) : undefined,
    };
    calls.push(c);
    return respond(c);
  };
  return { calls, fetch };
}

const KEYS = { accessKeyId: ' AKIDSHAPE0001 ', secretAccessKey: 'shape-secret\n' };
const SAMPLES: [ProviderId, PresetInput, { region: string; host: string; path: string }][] = [
  ['r2', { accountId: '0123456789abcdef0123456789abcdef', bucket: 'photos' }, { region: 'auto', host: '0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com', path: '/photos/' }],
  ['r2', { accountId: '0123456789abcdef0123456789abcdef', jurisdiction: 'eu', bucket: 'photos' }, { region: 'auto', host: '0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com', path: '/photos/' }],
  ['aws', { region: 'eu-west-2', bucket: 'photos' }, { region: 'eu-west-2', host: 'photos.s3.eu-west-2.amazonaws.com', path: '/' }],
  ['b2', { endpoint: 'https://s3.us-west-004.backblazeb2.com', bucket: 'photos' }, { region: 'us-west-004', host: 's3.us-west-004.backblazeb2.com', path: '/photos/' }],
  ['wasabi', { region: 'eu-central-1', bucket: 'photos' }, { region: 'eu-central-1', host: 's3.eu-central-1.wasabisys.com', path: '/photos/' }],
  ['spaces', { region: 'fra1', bucket: 'photos' }, { region: 'fra1', host: 'fra1.digitaloceanspaces.com', path: '/photos/' }],
  ['gcs', { bucket: 'photos' }, { region: 'auto', host: 'storage.googleapis.com', path: '/photos/' }],
  ['minio', { endpoint: 'https://minio.example.com:9000', bucket: 'photos' }, { region: 'us-east-1', host: 'minio.example.com:9000', path: '/photos/' }],
  ['supabase', { projectRef: 'abcdefghijklmnopqrst', region: 'eu-central-1', bucket: 'photos' }, { region: 'eu-central-1', host: 'abcdefghijklmnopqrst.storage.supabase.co', path: '/storage/v1/s3/photos/' }],
  ['hetzner', { region: 'nbg1', bucket: 'photos' }, { region: 'nbg1', host: 'nbg1.your-objectstorage.com', path: '/photos/' }],
  ['oci', { namespace: 'axaxnpcrorw5', region: 'us-ashburn-1', bucket: 'photos' }, { region: 'us-ashburn-1', host: 'axaxnpcrorw5.compat.objectstorage.us-ashburn-1.oci.customer-oci.com', path: '/photos/' }],
  ['linode', { region: 'us-east-1', bucket: 'photos' }, { region: 'us-east-1', host: 'us-east-1.linodeobjects.com', path: '/photos/' }],
  ['scaleway', { region: 'fr-par', bucket: 'photos' }, { region: 'fr-par', host: 's3.fr-par.scw.cloud', path: '/photos/' }],
  ['generic', { endpoint: 'https://objects.example.net', bucket: 'photos' }, { region: 'us-east-1', host: 'objects.example.net', path: '/photos/' }],
];

const FORBIDDEN = /^(x-amz-checksum-.*|x-amz-sdk-checksum-algorithm|content-md5|x-amz-acl)$/;

describe('per-provider request shape', () => {
  for (const [provider, input, expected] of SAMPLES) {
    it(`${provider}${input.jurisdiction ? ` (${input.jurisdiction})` : ''}: region ${expected.region}, ${expected.host}${expected.path}`, async () => {
      const built = buildStorageConfig(provider, { ...input, ...KEYS });
      if (!built.ok) throw built.error;
      const cfg = built.value as S3Config;
      expect(cfg.accessKeyId).toBe('AKIDSHAPE0001'); // pasted whitespace removed
      expect(cfg.secretAccessKey).toBe('shape-secret');
      const r = recorder();
      const d = createDriver(cfg, { fetch: r.fetch, now: () => new Date('2026-12-02T12:00:00Z') });
      const body = new TextEncoder().encode('image-bytes');
      await d.put('t/x.webp', body, { contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' });
      await d.head('t/x.webp');
      await d.delete('t/x.webp');

      for (const c of r.calls) {
        expect(`${c.url.host}`).toBe(expected.host);
        expect(c.url.pathname).toBe(`${expected.path}t/x.webp`);
        expect(c.redirect).toBe('manual');
        expect(c.signal).toBeInstanceOf(AbortSignal);
        const auth = c.headers.get('authorization')!;
        expect(auth).toContain(`/20261202/${expected.region}/s3/aws4_request`);
        for (const name of c.headers.keys()) expect(name).not.toMatch(FORBIDDEN);
      }
      const put = r.calls[0]!;
      expect(put.method).toBe('PUT');
      expect(put.headers.get('content-type')).toBe('image/webp');
      expect(put.headers.get('x-amz-content-sha256')).toBe(sha256hex(body));
      const signed = /SignedHeaders=([^,]+)/.exec(put.headers.get('authorization')!)![1]!.split(';');
      expect(signed).toEqual(expect.arrayContaining(['host', 'content-type', 'cache-control', 'x-amz-content-sha256', 'x-amz-date']));
      expect(put.body).toEqual(body);
    });
  }

  it('Spaces with a public link sends a signed x-amz-acl: public-read', async () => {
    const built = buildStorageConfig('spaces', { region: 'fra1', bucket: 'photos', publicBaseUrl: 'https://photos.fra1.cdn.digitaloceanspaces.com', ...KEYS });
    if (!built.ok) throw built.error;
    expect((built.value as S3Config).aclPublicRead).toBe(true);
    const r = recorder();
    const d = createDriver(built.value, { fetch: r.fetch });
    await d.put('a.webp', 'x', { contentType: 'image/webp' });
    expect(r.calls[0]!.headers.get('x-amz-acl')).toBe('public-read');
    expect(/SignedHeaders=([^,]+)/.exec(r.calls[0]!.headers.get('authorization')!)![1]).toContain('x-amz-acl');
  });

  it('list uses ListObjectsV2 under the prefix and never ListBuckets', async () => {
    const r = recorder(() => new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>', { status: 200 }));
    const d = createDriver(
      { kind: 's3', provider: 'b2', endpoint: 'https://s3.us-west-004.backblazeb2.com', region: 'us-west-004', addressing: 'path', bucket: 'photos', accessKeyId: 'a', secretAccessKey: 'b', keyPrefix: 'tourney/' },
      { fetch: r.fetch },
    );
    await d.list('', { limit: 1 });
    const c = r.calls[0]!;
    expect(c.url.pathname).toBe('/photos');
    expect(c.url.searchParams.get('list-type')).toBe('2');
    expect(c.url.searchParams.get('max-keys')).toBe('1');
    expect(c.url.searchParams.get('prefix')).toBe('tourney/');
  });
});

describe('transport behaviour', () => {
  const base: S3Config = {
    kind: 's3',
    provider: 'aws',
    endpoint: 'https://s3.eu-west-2.amazonaws.com',
    region: 'eu-west-2',
    addressing: 'virtual',
    bucket: 'photos',
    accessKeyId: 'AKID',
    secretAccessKey: 'SECRET',
  };
  const noSleep = async () => {};

  it('retries 5xx twice (re-signing each time), then gives up with unavailable', async () => {
    const r = recorder(() => new Response('<Error><Code>InternalError</Code></Error>', { status: 500 }));
    const d = createDriver(base, { fetch: r.fetch, sleep: noSleep });
    await expect(d.head('a')).rejects.toMatchObject({ code: 'unavailable', retryable: true });
    expect(r.calls).toHaveLength(3);
  });

  it('recovers when a retry succeeds', async () => {
    let n = 0;
    const events: StorageEvent[] = [];
    const r = recorder(() => (++n < 3 ? new Response(null, { status: 503 }) : new Response(null, { status: 200, headers: { 'content-length': '3' } })));
    const d = createDriver(base, { fetch: r.fetch, sleep: noSleep, onEvent: (e) => events.push(e) });
    await expect(d.head('a')).resolves.toMatchObject({ size: 3 });
    expect(events.filter((e) => e.type === 'retry')).toHaveLength(2);
  });

  it('does not retry 4xx', async () => {
    const r = recorder(() => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }));
    await expect(createDriver(base, { fetch: r.fetch, sleep: noSleep }).get('a')).rejects.toMatchObject({ code: 'auth' });
    expect(r.calls).toHaveLength(1);
  });

  it('never follows redirects: a 301 is a misconfig naming the right region', async () => {
    const r = recorder(
      () =>
        new Response('<Error><Code>PermanentRedirect</Code><Endpoint>photos.s3.us-east-2.amazonaws.com</Endpoint></Error>', {
          status: 301,
          headers: { location: 'https://evil.example/' },
        }),
    );
    const err = await createDriver(base, { fetch: r.fetch }).get('a').catch((e) => e);
    expect(err).toMatchObject({ code: 'misconfig', hint: 'wrong_region', hintParams: { region: 'us-east-2' } });
    expect(r.calls).toHaveLength(1);
  });

  it('times out a hung request and reports network/timeout', async () => {
    const hang = (_i: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    const d = createDriver({ ...base, timeoutMs: 30, retries: 0 }, { fetch: hang });
    await expect(d.head('a')).rejects.toMatchObject({ code: 'network', hint: 'timeout' });
  });

  it('turns the ACL off when the bucket answers AccessControlListNotSupported', async () => {
    const events: StorageEvent[] = [];
    const r = recorder((c) =>
      c.headers.has('x-amz-acl')
        ? new Response('<Error><Code>AccessControlListNotSupported</Code></Error>', { status: 400 })
        : new Response(null, { status: 200, headers: { etag: '"e"' } }),
    );
    const d = createDriver({ ...base, aclPublicRead: true }, { fetch: r.fetch, onEvent: (e) => events.push(e) });
    await d.put('a.webp', 'x', { contentType: 'image/webp' });
    await d.put('b.webp', 'x', { contentType: 'image/webp' });
    expect(r.calls.map((c) => c.headers.has('x-amz-acl'))).toEqual([true, false, false]);
    expect(events).toContainEqual({ type: 'acl_disabled', reason: 'AccessControlListNotSupported' });
  });

  it('refuses plain http endpoints unless a test opts in', () => {
    expect(() => createDriver({ ...base, endpoint: 'http://s3.eu-west-2.amazonaws.com' })).toThrow(/misconfig/);
    expect(() => createDriver({ ...base, endpoint: 'https://user:pw@s3.eu-west-2.amazonaws.com' })).toThrow(/misconfig/);
  });

  it('error messages never contain credentials or upstream bodies', async () => {
    const r = recorder(
      () => new Response('<Error><Code>SignatureDoesNotMatch</Code><StringToSign>AWS4-HMAC-SHA256 SECRET AKID</StringToSign></Error>', { status: 403 }),
    );
    const err = await createDriver(base, { fetch: r.fetch }).get('a').catch((e) => e);
    expect(err.code).toBe('auth');
    expect(err.hint).toBe('signature_mismatch');
    const text = `${err.message} ${JSON.stringify(err)}`;
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('AKID');
    expect(text).not.toContain('StringToSign');
  });
});

describe('drivers never serialise credentials', () => {
  it('JSON.stringify and util.inspect hide secrets', async () => {
    const { inspect } = await import('node:util');
    const s3 = createDriver({ kind: 's3', provider: 'r2', endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com', region: 'auto', addressing: 'path', bucket: 'photos', accessKeyId: 'AKIDVISIBLE', secretAccessKey: 'TOP-SECRET-VALUE' });
    const az = createDriver({ kind: 'azure', accountName: 'acct', container: 'tourney', auth: { type: 'sas', sasToken: 'sv=1&sig=TOP-SECRET-SIG' } });
    for (const d of [s3, az]) {
      expect(JSON.stringify(d)).not.toMatch(/TOP-SECRET/);
      expect(inspect(d, { depth: 5 })).not.toMatch(/TOP-SECRET/);
    }
  });
});
