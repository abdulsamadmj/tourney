/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_DEFAULT_TOURNAMENT_SLUG?: string;
  /** cloudflare | supabase | demo. Unset: Supabase when configured, else the offline demo. */
  readonly VITE_BACKEND?: string;
  /** Cloudflare backend origin when the SPA is not served by the Worker (default: same origin). */
  readonly VITE_API_BASE?: string;
  /** "true" in the public demo build (npm run build:demo); only honoured with VITE_BACKEND=demo. */
  readonly VITE_PUBLIC_DEMO?: string;
  /** "true" enables demo role switching in `vite dev` (offline demo only). */
  readonly VITE_DEMO_MODE?: string;
  /** Offline demo only: where the Malayalam commentary clip bundle is served (default /narration-demo/ when present; `off` disables). */
  readonly VITE_NARRATION_DEMO_BASE?: string;
}

/** jsDelivr base URL of onnxruntime-web's wasm, pinned to the installed transformers.js (vite.config.ts). */
declare const __ORT_WASM_BASE__: string;

/** public/narration-demo/manifest.json existed when Vite started (vite.config.ts; false under Vitest). */
declare const __NARRATION_DEMO_DETECTED__: boolean;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
