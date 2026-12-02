/**
 * OPTIONAL: the contract against a real S3 server in Docker (RustFS). Runs only when
 * STORAGE_DOCKER=1 and the Docker daemon answers; otherwise every test is skipped cleanly.
 * The container binds 127.0.0.1 on a port in 4880–4889 and is removed afterwards.
 *
 * Unverified: RustFS image name, its credential env vars and readiness timing were not checked
 * on this machine (Docker was not running when this was written).
 */
import { execFileSync } from 'node:child_process';
import { AwsV4Signer } from 'aws4fetch';
import { describe, it } from 'vitest';
import { createDriver, type S3Config } from '../src/index.js';
import { describeDriverContract } from './contract.js';
import { pickPort } from './ports.js';

function dockerUp(): boolean {
  if (process.env.STORAGE_DOCKER !== '1') return false;
  try {
    execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

const enabled = dockerUp();
const IMAGE = process.env.STORAGE_DOCKER_IMAGE ?? 'rustfs/rustfs:latest';
const ACCESS = 'tourneytestaccess';
const SECRET = 'tourneytestsecret0123456789';

if (!enabled) {
  describe.skip('driver contract: s3 (docker RustFS) — set STORAGE_DOCKER=1 with Docker running', () => {
    it('skipped', () => {});
  });
} else {
  describeDriverContract('s3 (docker RustFS)', async () => {
    const port = await pickPort();
    const name = `tourney-storage-test-${process.pid}`;
    execFileSync('docker', [
      'run', '-d', '--rm', '--name', name, '-p', `127.0.0.1:${port}:9000`,
      '-e', `RUSTFS_ACCESS_KEY=${ACCESS}`, '-e', `RUSTFS_SECRET_KEY=${SECRET}`, IMAGE,
    ]);
    const endpoint = `http://127.0.0.1:${port}`;
    // Wait for readiness, then create the bucket with a signed PUT.
    for (let i = 0; i < 60; i++) {
      try {
        await fetch(endpoint);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    const signed = await new AwsV4Signer({
      method: 'PUT', url: `${endpoint}/tourney`, accessKeyId: ACCESS, secretAccessKey: SECRET, service: 's3', region: 'us-east-1',
    }).sign();
    await fetch(signed.url, { method: 'PUT', headers: signed.headers });
    const cfg: S3Config = {
      kind: 's3', provider: 'generic', endpoint, region: 'us-east-1', addressing: 'path', bucket: 'tourney',
      accessKeyId: ACCESS, secretAccessKey: SECRET,
    };
    const deps = { allowInsecureHttp: true };
    return {
      driver: createDriver(cfg, deps),
      broken: {
        badCredentials: () => createDriver({ ...cfg, secretAccessKey: 'wrong' }, deps),
        badBucket: () => createDriver({ ...cfg, bucket: 'missing-bucket' }, deps),
      },
      dispose: async () => {
        execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
      },
    };
  });
}
