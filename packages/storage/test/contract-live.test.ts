/**
 * OPTIONAL live-provider run (nightly matrix). Skipped unless STORAGE_LIVE=1 and
 * STORAGE_LIVE_CONFIG holds `{ "provider": "...", ...PresetInput }` JSON for a throwaway bucket,
 * e.g. {"provider":"r2","accountId":"…","bucket":"…","accessKeyId":"…","secretAccessKey":"…"}.
 * Runs the full contract plus the seven-step check. Never run by `npm test` by default.
 */
import { describe, expect, it } from 'vitest';
import { buildStorageConfig, createDriver, verifyConnection, type PresetInput, type ProviderId } from '../src/index.js';
import { describeDriverContract } from './contract.js';

const raw = process.env.STORAGE_LIVE === '1' ? process.env.STORAGE_LIVE_CONFIG : undefined;

if (!raw) {
  describe.skip('live provider — set STORAGE_LIVE=1 and STORAGE_LIVE_CONFIG', () => {
    it('skipped', () => {});
  });
} else {
  const { provider, ...input } = JSON.parse(raw) as PresetInput & { provider: ProviderId };
  const built = buildStorageConfig(provider, input);
  if (!built.ok) throw built.error;
  const driver = createDriver(built.value);

  describeDriverContract(`live ${provider}`, () => ({ driver }));

  describe(`live ${provider}: connection test`, () => {
    it('passes steps 1–4 and cleans up', async () => {
      const r = await verifyConnection(driver, { provider, corsOrigin: process.env.STORAGE_LIVE_CORS_ORIGIN });
      expect(r.canSave).toBe(true);
      expect(r.cleanedUp).toBe(true);
    });
  });
}
