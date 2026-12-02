/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import path from 'path';

// With VITE_BACKEND=cloudflare, `npm run dev` proxies the Worker API, realtime socket
// and media to `npm run cf:dev` (wrangler dev), so the session cookie stays same-origin.
const workerUrl = process.env.CF_DEV_URL || 'http://localhost:8787';

// Public demo build (npm run build:demo): VITE_BACKEND=demo + VITE_PUBLIC_DEMO=true.
const publicDemo = process.env.VITE_PUBLIC_DEMO === 'true';

// The narrator's onnxruntime-web wasm (21.6 MB) is loaded from jsDelivr at the version of
// the installed @huggingface/transformers (whose dist/ ships the matching runtime), so the
// copy Vite would emit is dropped from the build: smaller deploys, and no file near the
// 25 MiB static-asset limit. See src/lib/announcer/neural/kokoro.worker.ts.
const transformersVersion: string = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, 'node_modules/@huggingface/transformers/package.json'), 'utf8'),
).version;
const ORT_WASM_BASE = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${transformersVersion}/dist/`;

function dropOnnxWasm(): Plugin {
  return {
    name: 'drop-onnxruntime-wasm',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const file of Object.keys(bundle)) {
        if (/(^|\/)ort-wasm[^/]*\.wasm$/.test(file)) delete bundle[file];
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), dropOnnxWasm()],
  define: {
    __ORT_WASM_BASE__: JSON.stringify(ORT_WASM_BASE),
    // The public demo has no backend: never bake Supabase settings from .env.local into it.
    ...(publicDemo
      ? { 'import.meta.env.VITE_SUPABASE_URL': '""', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '""' }
      : {}),
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    // packages/* run their own suites with their own config (e.g. `npm test` in packages/storage).
    // Vitest's default excludes, plus packages/.
    exclude: ['**/node_modules/**', '**/dist/**', '**/.{idea,git,cache,output,temp}/**', 'packages/**'],
  },
  server: {
    proxy: {
      '/api': { target: workerUrl, ws: true },
      '/media': { target: workerUrl },
    },
  },
});
