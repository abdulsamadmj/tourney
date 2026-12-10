/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readFileSync } from 'node:fs';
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

// Offline demo's Malayalam commentary (scripts/narration/DEMO.md): a clip bundle generated into
// public/narration-demo/ (git-ignored) is picked up when Vite starts. Never under Vitest, so unit
// tests do not depend on a local bundle.
const narrationDemoManifest = path.resolve(import.meta.dirname, 'public/narration-demo/manifest.json');
const narrationDemoDetected = !process.env.VITEST && existsSync(narrationDemoManifest);

function warnFakeNarrationDemo(): Plugin {
  return {
    name: 'warn-fake-narration-demo',
    apply: 'build',
    buildStart() {
      if (!narrationDemoDetected) return;
      try {
        const voice = String((JSON.parse(readFileSync(narrationDemoManifest, 'utf8')) as { voice?: unknown }).voice ?? '');
        if (/fake/i.test(voice)) this.warn(`public/narration-demo holds placeholder clips (voice "${voice}"): they ship with this build. Delete the folder before a real deploy.`);
      } catch {
        /* unreadable manifest: the client treats it as missing */
      }
    },
  };
}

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
  plugins: [react(), tailwindcss(), dropOnnxWasm(), warnFakeNarrationDemo()],
  define: {
    __ORT_WASM_BASE__: JSON.stringify(ORT_WASM_BASE),
    __NARRATION_DEMO_DETECTED__: JSON.stringify(narrationDemoDetected),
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
    // Vitest's default excludes, plus packages/ and the laptop tools (tools/*: their own node:test runner).
    exclude: ['**/node_modules/**', '**/dist/**', '**/.{idea,git,cache,output,temp}/**', 'packages/**', 'tools/**'],
  },
  server: {
    proxy: {
      '/api': { target: workerUrl, ws: true },
      '/media': { target: workerUrl },
    },
  },
});
