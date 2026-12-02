/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_DEFAULT_TOURNAMENT_SLUG?: string;
  /** cloudflare | supabase | demo. Unset: Supabase when configured, else the offline demo. */
  readonly VITE_BACKEND?: string;
  /** Cloudflare backend origin when the SPA is not served by the Worker (default: same origin). */
  readonly VITE_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
