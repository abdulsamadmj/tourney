import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

// With VITE_BACKEND=cloudflare, `npm run dev` proxies the Worker API, realtime socket
// and media to `npm run cf:dev` (wrangler dev), so the session cookie stays same-origin.
const workerUrl = process.env.CF_DEV_URL || 'http://localhost:8787';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': { target: workerUrl, ws: true },
      '/media': { target: workerUrl },
    },
  },
});
