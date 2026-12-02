import { describe, expect, it } from 'vitest';
import { bucketedSignTime, createDriver, MAX_PRESIGN_SECONDS, type S3Config } from '../src/index.js';
import { FakeS3 } from './fakes/s3.js';

const cfg: S3Config = {
  kind: 's3',
  provider: 'r2',
  endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
  region: 'auto',
  addressing: 'path',
  bucket: 'tourney',
  accessKeyId: 'AKIDR2TEST',
  secretAccessKey: 'r2-secret',
  keyPrefix: 'tenant-1',
};
const now = new Date('2026-12-02T10:17:42Z');

describe('presigned URLs', () => {
  const d = createDriver(cfg, { now: () => now });

  it('presignGet carries expiry, explicit region, s3 service and host-only signing', async () => {
    const url = new URL(await d.presignGet!('t/abc.webp', { expiresIn: 900 }));
    expect(url.origin).toBe('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/tourney/tenant-1/t/abc.webp');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('AKIDR2TEST/20261202/auto/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261202T101742Z');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('caps expiry at 7 days and rejects nonsense', async () => {
    await expect(d.presignGet!('a.webp', { expiresIn: MAX_PRESIGN_SECONDS })).resolves.toContain('X-Amz-Expires=604800');
    for (const bad of [0, -1, 1.5, MAX_PRESIGN_SECONDS + 1, Number.NaN]) {
      await expect(d.presignGet!('a.webp', { expiresIn: bad })).rejects.toMatchObject({ code: 'invalid' });
      await expect(d.presignPut!('a.webp', { expiresIn: bad, contentType: 'image/webp' })).rejects.toMatchObject({ code: 'invalid' });
    }
  });

  it('presignPut signs Content-Type and nothing optional', async () => {
    const p = await d.presignPut!('t/up.webp', { expiresIn: 300, contentType: 'image/webp' });
    const url = new URL(p.url);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(p.headers).toEqual({ 'content-type': 'image/webp' });
    expect(p.method).toBe('PUT');
    expect(p.expiresAt.toISOString()).toBe('2026-12-02T10:22:42.000Z');
    expect([...url.searchParams.keys()].some((k) => /checksum|md5|acl/i.test(k))).toBe(false);
  });

  it('presignPut on Spaces signs the ACL header it asks the browser to send', async () => {
    const spaces = createDriver(
      { ...cfg, provider: 'spaces', endpoint: 'https://fra1.digitaloceanspaces.com', region: 'fra1', aclPublicRead: true },
      { now: () => now },
    );
    const p = await spaces.presignPut!('a.webp', { expiresIn: 300, contentType: 'image/webp' });
    expect(new URL(p.url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host;x-amz-acl');
    expect(p.headers).toEqual({ 'content-type': 'image/webp', 'x-amz-acl': 'public-read' });
  });

  it('time-bucketed signing gives one cacheable URL per window', async () => {
    const a = await d.presignGet!('a.webp', { expiresIn: 3 * 3600, signAt: bucketedSignTime(new Date('2026-12-02T10:01:00Z')) });
    const b = await d.presignGet!('a.webp', { expiresIn: 3 * 3600, signAt: bucketedSignTime(new Date('2026-12-02T10:59:59Z')) });
    const c = await d.presignGet!('a.webp', { expiresIn: 3 * 3600, signAt: bucketedSignTime(new Date('2026-12-02T11:00:00Z')) });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(new URL(a).searchParams.get('X-Amz-Date')).toBe('20261202T100000Z');
  });

  it('a presigned GET stops working after its expiry (fake S3 enforces it)', async () => {
    let clock = new Date('2026-12-02T10:00:00Z');
    const fake = new FakeS3({ region: 'auto', credentials: { AKIDR2TEST: { secret: 'r2-secret' } }, buckets: ['tourney'], now: () => clock });
    const drv = createDriver({ ...cfg, endpoint: 'https://s3.fake.test' }, { fetch: fake.fetch, now: () => clock });
    await drv.put('x.txt', 'hi', { contentType: 'text/plain' });
    const url = await drv.presignGet!('x.txt', { expiresIn: 60 });
    expect((await fake.fetch(url)).status).toBe(200);
    clock = new Date('2026-12-02T10:01:01Z');
    expect((await fake.fetch(url)).status).toBe(403);
  });

  it('a presigned PUT refuses a body sent with a different Content-Type', async () => {
    const fake = new FakeS3({ region: 'auto', credentials: { AKIDR2TEST: { secret: 'r2-secret' } }, buckets: ['tourney'] });
    const drv = createDriver({ ...cfg, endpoint: 'https://s3.fake.test' }, { fetch: fake.fetch });
    const p = await drv.presignPut!('y.webp', { expiresIn: 60, contentType: 'image/webp' });
    expect((await fake.fetch(p.url, { method: 'PUT', headers: { 'content-type': 'image/svg+xml' }, body: '<svg/>' })).status).toBe(403);
    expect((await fake.fetch(p.url, { method: 'PUT', headers: p.headers, body: 'RIFF' })).status).toBe(200);
  });
});
