import { hasSupabaseEnv } from '@/lib/supabase/client';

/**
 * Which data/auth/realtime backend the SPA talks to, from VITE_BACKEND:
 *   cloudflare  the Worker API (/api/*) with D1, R2 and Durable Object realtime
 *   supabase    Supabase (Postgres, Auth, Realtime, Storage)
 *   demo        the offline localStorage demo store
 * Unset keeps the original behaviour: Supabase when its env is set, else the demo.
 */
export type BackendKind = 'cloudflare' | 'supabase' | 'demo';

export function resolveBackend(raw: string | undefined, supabaseEnv: boolean): BackendKind {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'cloudflare' || v === 'supabase' || v === 'demo') return v;
  return supabaseEnv ? 'supabase' : 'demo';
}

export const BACKEND: BackendKind = resolveBackend(import.meta.env.VITE_BACKEND, hasSupabaseEnv());
