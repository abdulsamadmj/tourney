import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // Miniflare and the fake S3 server bind ports in 4880–4889; keep files sequential so the
    // Mac's other sessions never see more than a couple of servers from us at once.
    fileParallelism: false,
  },
});
