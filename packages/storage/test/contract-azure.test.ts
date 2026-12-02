/** EXPERIMENTAL Azure driver against the in-package fake (SAS and Shared Key modes). */
import { describe, expect, it } from 'vitest';
import { AzureBlobDriver, createDriver, type AzureConfig } from '../src/index.js';
import { describeDriverContract } from './contract.js';
import { FakeAzure } from './fakes/azure.js';

const SAS = 'sv=2022-11-02&ss=b&srt=co&sp=racwdl&se=2099-01-01T00:00:00Z&spr=https&sig=FAKESIGNATURE%3D';
const KEY = Buffer.from('fake-azure-account-key-0123456789abcdef').toString('base64');
const noSleep = async () => {};

function sasConfig(over: Partial<AzureConfig> = {}): AzureConfig {
  return { kind: 'azure', accountName: 'tourneyfake', container: 'tourney', auth: { type: 'sas', sasToken: `?${SAS}` }, ...over };
}

describeDriverContract('azure (fake, SAS) [experimental]', () => {
  const fake = new FakeAzure({ accountName: 'tourneyfake', container: 'tourney', sasSig: 'FAKESIGNATURE=' });
  const deps = { fetch: fake.fetch, sleep: noSleep };
  return {
    driver: createDriver(sasConfig(), deps),
    fetch: fake.fetch,
    broken: {
      badCredentials: () => createDriver(sasConfig({ auth: { type: 'sas', sasToken: SAS.replace('FAKESIGNATURE', 'WRONG') } }), deps),
      badBucket: () => createDriver(sasConfig({ container: 'missing' }), deps),
      badHost: () =>
        createDriver(sasConfig(), {
          fetch: async () => {
            throw new TypeError('fetch failed');
          },
          sleep: noSleep,
        }),
    },
  };
});

describeDriverContract('azure (fake, Shared Key, key prefix) [experimental]', () => {
  const fake = new FakeAzure({ accountName: 'tourneyfake', container: 'tourney', accountKey: KEY });
  return {
    driver: createDriver(
      { kind: 'azure', accountName: 'tourneyfake', container: 'tourney', auth: { type: 'sharedKey', accountKey: KEY }, keyPrefix: 'tenant-1/' },
      { fetch: fake.fetch, sleep: noSleep },
    ),
    fetch: fake.fetch,
  };
});

describe('azure driver specifics', () => {
  it('sends x-ms-blob-type: BlockBlob and a version on every PUT', async () => {
    const fake = new FakeAzure({ accountName: 'tourneyfake', container: 'tourney', sasSig: 'FAKESIGNATURE=' });
    const d = createDriver(sasConfig(), { fetch: fake.fetch });
    await d.put('a.webp', new Uint8Array([1, 2, 3]), { contentType: 'image/webp', cacheControl: 'public, max-age=60' });
    const put = fake.requests.find((r) => r.method === 'PUT')!;
    expect(put.headers['x-ms-blob-type']).toBe('BlockBlob');
    expect(put.headers['x-ms-version']).toBeTruthy();
    expect(put.headers['content-type']).toBe('image/webp');
    expect(put.headers['x-ms-blob-cache-control']).toBe('public, max-age=60');
    expect(put.url).toContain('sig=');
    expect(d.experimental).toBe(true);
  });

  it('accepts a full Blob SAS URL and reports its expiry', () => {
    const d = createDriver(
      sasConfig({ auth: { type: 'sas', sasToken: `https://tourneyfake.blob.core.windows.net/tourney?${SAS}` } }),
    ) as AzureBlobDriver;
    expect(d.sasExpiresAt?.toISOString()).toBe('2099-01-01T00:00:00.000Z');
    expect(d.capabilities.presignGet).toBe(false);
    expect(d.presignGet).toBeUndefined();
  });

  it('maps an expired SAS to the sas_expired hint', async () => {
    const expired = SAS.replace('se=2099-01-01T00:00:00Z', 'se=2020-01-01T00:00:00Z');
    const fake = new FakeAzure({ accountName: 'tourneyfake', container: 'tourney', sasSig: 'FAKESIGNATURE=' });
    const d = createDriver(sasConfig({ auth: { type: 'sas', sasToken: expired } }), { fetch: fake.fetch, sleep: noSleep });
    await expect(d.put('a.txt', 'x', { contentType: 'text/plain' })).rejects.toMatchObject({ code: 'auth', hint: 'sas_expired' });
  });

  it('presignGet (Shared Key) mints a read-only blob SAS that expires', async () => {
    let now = new Date('2026-12-02T10:00:00Z');
    const fake = new FakeAzure({ accountName: 'tourneyfake', container: 'tourney', accountKey: KEY, now: () => now });
    const d = createDriver(
      { kind: 'azure', accountName: 'tourneyfake', container: 'tourney', auth: { type: 'sharedKey', accountKey: KEY } },
      { fetch: fake.fetch, now: () => now },
    );
    await d.put('p.txt', 'pic', { contentType: 'text/plain' });
    const url = new URL(await d.presignGet!('p.txt', { expiresIn: 600 }));
    expect(url.searchParams.get('sp')).toBe('r');
    expect(url.searchParams.get('sr')).toBe('b');
    expect(url.searchParams.get('spr')).toBe('https');
    expect(url.searchParams.get('se')).toBe('2026-12-02T10:10:00Z');
    expect((await fake.fetch(url.toString())).status).toBe(200);
    now = new Date('2026-12-02T10:11:00Z');
    expect((await fake.fetch(url.toString())).status).toBe(403);
  });
});
