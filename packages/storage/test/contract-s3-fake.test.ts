/**
 * S3 driver contract against the in-package fake S3 (strict SigV4, refuses checksum/MD5/ACL
 * headers): in-process over an injected fetch (path and virtual-hosted), and over real HTTP.
 */
import { createDriver, type S3Config } from '../src/index.js';
import { describeDriverContract } from './contract.js';
import { FakeS3, startFakeS3Server } from './fakes/s3.js';

const creds = { AKIDFAKE0000000001: { secret: 'fake-secret-key-000000000000000000000001' } };
const noSleep = async () => {};
const failingFetch = async () => {
  throw new TypeError('fetch failed');
};

function base(over: Partial<S3Config>): S3Config {
  return {
    kind: 's3',
    provider: 'generic',
    endpoint: 'https://s3.fake.test',
    region: 'test-region-1',
    addressing: 'path',
    bucket: 'tourney',
    accessKeyId: 'AKIDFAKE0000000001',
    secretAccessKey: creds.AKIDFAKE0000000001.secret,
    ...over,
  };
}

describeDriverContract('s3 (fake, in-process, path-style)', () => {
  const fake = new FakeS3({ region: 'test-region-1', credentials: creds, buckets: ['tourney'] });
  const deps = { fetch: fake.fetch, sleep: noSleep };
  return {
    driver: createDriver(base({}), deps),
    fetch: fake.fetch,
    broken: {
      badCredentials: () => createDriver(base({ secretAccessKey: 'wrong-secret' }), deps),
      badBucket: () => createDriver(base({ bucket: 'missing-bucket' }), deps),
      badHost: () => createDriver(base({}), { fetch: failingFetch, sleep: noSleep }),
    },
  };
});

describeDriverContract('s3 (fake, in-process, virtual-hosted, key prefix)', () => {
  const fake = new FakeS3({ region: 'test-region-1', credentials: creds, buckets: ['tourney'], virtualHostSuffix: 's3.fake.test' });
  const deps = { fetch: fake.fetch, sleep: noSleep };
  return {
    driver: createDriver(base({ addressing: 'virtual', keyPrefix: 'tenant-7/', publicBaseUrl: 'https://cdn.fake.test' }), deps),
    fetch: fake.fetch,
    broken: {
      badCredentials: () => createDriver(base({ addressing: 'virtual', accessKeyId: 'AKIDUNKNOWN' }), deps),
      badBucket: () => createDriver(base({ addressing: 'virtual', bucket: 'missing-bucket' }), deps),
    },
  };
});

describeDriverContract('s3 (fake, in-process, Supabase-style base path)', () => {
  const fake = new FakeS3({ region: 'eu-central-1', credentials: creds, buckets: ['tourney'], basePath: '/storage/v1/s3' });
  return {
    driver: createDriver(
      base({ provider: 'supabase', endpoint: 'https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3', region: 'eu-central-1' }),
      { fetch: fake.fetch, sleep: noSleep },
    ),
    fetch: fake.fetch,
  };
});

describeDriverContract('s3 (fake, real HTTP on 4880-4889)', async () => {
  const fake = new FakeS3({ region: 'test-region-1', credentials: creds, buckets: ['tourney'] });
  const server = await startFakeS3Server(fake);
  const deps = { allowInsecureHttp: true, sleep: noSleep };
  return {
    driver: createDriver(base({ endpoint: server.url }), deps),
    broken: {
      badCredentials: () => createDriver(base({ endpoint: server.url, secretAccessKey: 'nope' }), deps),
      badBucket: () => createDriver(base({ endpoint: server.url, bucket: 'missing-bucket' }), deps),
    },
    dispose: () => server.close(),
  };
});
