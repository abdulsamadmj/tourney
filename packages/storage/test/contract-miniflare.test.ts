/**
 * R2 through Miniflare: the native binding (R2BindingDriver) and Miniflare's experimental local
 * R2 S3 endpoint (`/cdn-cgi/local/r2/s3`, SigV4-verified) through the S3 driver.
 * One Miniflare instance on a port in 4880–4889, disposed after the file.
 */
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { afterAll } from 'vitest';
import { createDriver, type R2BucketLike, type S3Config } from '../src/index.js';
import { describeDriverContract } from './contract.js';
import { pickPort } from './ports.js';

const ACCESS = 'AKIDMINIFLARE0000001';
const SECRET = 'miniflare-local-secret-000000000000001';

let mfPromise: Promise<{ mf: Miniflare; origin: string }> | undefined;
function miniflare() {
  mfPromise ??= (async () => {
    const port = await pickPort();
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: 'export default { fetch() { return new Response("ok") } }',
        host: '127.0.0.1',
        port,
        r2Buckets: { BUCKET: { id: 'tourney-local', s3Credentials: { accessKeyId: ACCESS, secretAccessKey: SECRET } } },
      }),
    );
    const url = await mf.ready;
    return { mf, origin: url.origin };
  })();
  return mfPromise;
}

afterAll(async () => {
  if (mfPromise) await (await mfPromise).mf.dispose();
});

const noSleep = async () => {};

describeDriverContract('r2-binding (Miniflare)', async () => {
  const { mf } = await miniflare();
  const bucket = (await mf.getR2Bucket('BUCKET')) as unknown as R2BucketLike;
  return { driver: createDriver({ kind: 'r2-binding', bucket, publicBaseUrl: 'https://media.example.com' }) };
});

describeDriverContract('r2-binding (Miniflare, key prefix)', async () => {
  const { mf } = await miniflare();
  const bucket = (await mf.getR2Bucket('BUCKET')) as unknown as R2BucketLike;
  return { driver: createDriver({ kind: 'r2-binding', bucket, keyPrefix: 'platform/' }) };
});

describeDriverContract('s3 → Miniflare local R2 S3 endpoint', async () => {
  const { origin } = await miniflare();
  const cfg: S3Config = {
    kind: 's3',
    provider: 'r2',
    endpoint: `${origin}/cdn-cgi/local/r2/s3`,
    region: 'auto',
    addressing: 'path',
    bucket: 'tourney-local',
    accessKeyId: ACCESS,
    secretAccessKey: SECRET,
  };
  const deps = { allowInsecureHttp: true, sleep: noSleep };
  return {
    driver: createDriver(cfg, deps),
    broken: {
      badCredentials: () => createDriver({ ...cfg, secretAccessKey: 'wrong-secret' }, deps),
      badBucket: () => createDriver({ ...cfg, bucket: 'missing-bucket' }, deps),
    },
  };
});
