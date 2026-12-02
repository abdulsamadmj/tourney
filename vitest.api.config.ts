/**
 * API tests against `wrangler dev --local` (npm run test:api). Files: worker/__tests__/http/*.api.ts.
 * globalSetup migrates a temp D1, seeds the fixtures and starts the Worker on a free port.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['worker/__tests__/http/**/*.api.ts'],
    globalSetup: ['worker/__tests__/http/globalSetup.ts'],
    environment: 'node',
    // One shared Worker and database: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
