/**
 * The e2e suite's fakes for outside services, so nothing real is ever called:
 *
 *   - Google: worker/__tests__/http/fakeGoogle.ts (the API tests' server), started in the runner's
 *     process. The Worker gets its URL as GOOGLE_OAUTH_MOCK (honoured on localhost only) and the
 *     browser really follows its /authorize redirect.
 *   - S3: lib/fakeS3Server.ts, bundled with esbuild into the run's temp dir and started as a child
 *     process (the runner stops it by PID with the other servers).
 *
 * Specs drive both over HTTP with the helpers at the bottom (no shared memory with the runner).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT } from './env.ts';

export { startFakeGoogle } from '../../worker/__tests__/http/fakeGoogle.ts';
export type { GoogleClaims } from '../../worker/__tests__/http/fakeGoogle.ts';

/** The tenant bucket the storage spec connects (see E2EContext.s3). */
export const S3_FAKE = {
  region: 'e2e-region-1',
  accessKeyId: 'AKIDE2ETENANT0000001',
  secret: 'e2e-tenant-secret-00000000000000000001',
  bucket: 'club-photos',
} as const;

/** Bundles lib/fakeS3Server.ts into `dir` and starts it on `port`. Resolves once it listens. */
export async function startFakeS3(dir: string, port: number): Promise<{ child: ChildProcess; base: string; log: () => string }> {
  const esbuild = createRequire(join(ROOT, 'package.json'))('esbuild') as {
    build(o: Record<string, unknown>): Promise<unknown>;
  };
  const outfile = join(dir, 'fake-s3.mjs');
  await esbuild.build({
    entryPoints: [join(ROOT, 'e2e/lib/fakeS3Server.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile,
    logLevel: 'error',
  });
  const cfg = { port, region: S3_FAKE.region, accessKeyId: S3_FAKE.accessKeyId, secret: S3_FAKE.secret, buckets: [S3_FAKE.bucket], publicBuckets: [S3_FAKE.bucket] };
  let output = '';
  const child = spawn(process.execPath, [outfile, JSON.stringify(cfg)], { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (b: Buffer) => (output = (output + b.toString()).slice(-10_000)));
  child.stderr?.on('data', (b: Buffer) => (output = (output + b.toString()).slice(-10_000)));
  const base = `http://127.0.0.1:${port}`;
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`fake S3 exited (${child.exitCode}): ${output}`);
    try {
      if ((await fetch(`${base}/__ctl/objects`)).ok) return { child, base, log: () => output };
    } catch {
      // not listening yet
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`fake S3 did not start on ${port}: ${output}`);
}

// ---------------------------------------------------------------- spec-side controls

/** Claims of the next fake-Google sign-in, or a cancelled one. */
export async function setGoogleIdentity(googleBase: string, claims: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${googleBase}/__identity`, { method: 'POST', body: JSON.stringify(claims) });
  if (!res.ok) throw new Error(`fake Google /__identity: ${res.status}`);
}

export interface FakeObject {
  key: string;
  size: number;
  contentType: string;
}

/** Objects in the fake tenant bucket. */
export async function bucketObjects(s3Base: string, bucket: string = S3_FAKE.bucket): Promise<FakeObject[]> {
  const res = await fetch(`${s3Base}/__ctl/objects`);
  return ((await res.json()) as Record<string, FakeObject[]>)[bucket] ?? [];
}

/** The owner revoked the key at the provider: every signed call now fails with 403. */
export const revokeBucketKey = (s3Base: string) => fetch(`${s3Base}/__ctl/revoke`, { method: 'POST' }).then(r => r.ok);
export const restoreBucketKey = (s3Base: string) => fetch(`${s3Base}/__ctl/restore`, { method: 'POST' }).then(r => r.ok);
