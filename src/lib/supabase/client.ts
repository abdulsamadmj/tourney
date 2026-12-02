import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

/** Supabase URL and anon key are set (regardless of which backend is selected). */
export const hasSupabaseEnv = () => {
  return (
    Boolean(supabaseUrl) &&
    Boolean(supabaseAnonKey) &&
    !supabaseUrl.includes('placeholder') &&
    !supabaseAnonKey.includes('placeholder')
  );
};

/**
 * The Supabase backend is in use: its env is set and VITE_BACKEND does not pick another
 * backend (VITE_BACKEND=demo or =cloudflare switch every Supabase code path off).
 */
export const isSupabaseConfigured = () => {
  const backend = (import.meta.env.VITE_BACKEND ?? '').trim().toLowerCase();
  if (backend === 'demo' || backend === 'cloudflare') return false;
  return hasSupabaseEnv();
};

// Standard Supabase client
export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  }
);
