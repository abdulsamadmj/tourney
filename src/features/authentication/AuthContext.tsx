import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { BACKEND } from '@/lib/backend';
import { DEMO_SWITCHING } from '@/lib/demoFlags';
import { workerAuth, type WorkerSession } from '@/lib/cloudflare/auth';
import type { Profile, Team, UserRole } from '@/types/database.types';

// ============================================================================
// DEMO MODE (role switching without accounts) is active only when either:
//   1. Vite dev mode (import.meta.env.DEV) with VITE_DEMO_MODE=true in .env.local, or
//   2. the public demo build: VITE_PUBLIC_DEMO=true together with VITE_BACKEND=demo
//      (offline store, no server; see src/lib/demoFlags.ts).
// A normal production build (cloudflare or supabase backend) can never enable it, and
// it also requires that no backend is configured (isConfigured false) below.
// ============================================================================
const DEMO_ACTIVE = DEMO_SWITCHING;

/** VITE_BACKEND=cloudflare: Worker auth (email + password, HttpOnly session cookie). */
const CLOUDFLARE = BACKEND === 'cloudflare';

const DEMO_ADMIN_PROFILE: Profile = {
  id: '00000000-0000-0000-0000-000000000099',
  display_name: 'Demo Admin',
  email: 'demo-admin@tinkerfootball.dev',
  avatar_url: null,
  role: 'admin',
  phone: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const DEMO_CAPTAIN_PROFILE: Profile = {
  id: '00000000-0000-0000-0000-000000000001',
  display_name: 'Demo Captain',
  email: 'demo-captain@tinkerfootball.dev',
  avatar_url: null,
  role: 'captain',
  phone: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

// ============================================================================
// Types
// ============================================================================
interface AuthContextType {
  user: any | null;
  profile: Profile | null;
  captainTeam: Team | null;
  role: UserRole | null;
  isAdmin: boolean;
  isCaptain: boolean;
  isLoading: boolean;
  isConfigured: boolean;
  isDemoMode: boolean;
  authError: string | null;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  /** Only available in demo mode (dev demo or the public demo build). No-op otherwise. */
  switchDemoRole: (role: UserRole | 'spectator') => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ============================================================================
// AuthProvider
// ============================================================================
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<any | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);   // ← null by default, NOT demo admin
  const [captainTeam, setCaptainTeam] = useState<Team | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const isConfigured = useMemo(() => CLOUDFLARE || isSupabaseConfigured(), []);

  /** Apply a Worker session payload (Cloudflare backend). */
  const applyWorkerSession = (s: WorkerSession) => {
    if (s.user && !s.profile) {
      setAuthError('Account profile not found or missing role. Contact your administrator.');
    }
    const signedIn = Boolean(s.user && s.profile);
    setUser(signedIn ? s.user : null);
    setProfile(signedIn ? s.profile : null);
    setCaptainTeam(signedIn && s.profile?.role === 'captain' ? s.captainTeam : null);
  };

  // ------------------------------------------------------------------
  // Helper: load profile + captainTeam for a given auth user id
  // ------------------------------------------------------------------
  const loadProfileAndTeam = async (userId: string): Promise<void> => {
    setAuthError(null);
    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (profileError || !profileData) {
      // Profile missing or query failed — sign out and surface error
      const msg = 'Account profile not found or missing role. Contact your administrator.';
      console.error('Profile load failed:', profileError?.message ?? 'No profile row');
      await supabase.auth.signOut();
      setUser(null);
      setProfile(null);
      setCaptainTeam(null);
      setAuthError(msg);
      return;
    }

    setProfile(profileData as Profile);

    if (profileData.role === 'captain') {
      const { data: teamData } = await supabase
        .from('teams')
        .select('*')
        .eq('captain_user_id', userId)
        .single();
      setCaptainTeam(teamData ? (teamData as Team) : null);
    } else {
      setCaptainTeam(null);
    }
  };

  // ------------------------------------------------------------------
  // Bootstrap: check existing session on mount
  // ------------------------------------------------------------------
  useEffect(() => {
    if (DEMO_ACTIVE && !isConfigured) {
      // Dev demo mode — load persisted role from localStorage
      // Dev demo only: ?as=admin|captain|spectator sets this tab's role without touching other tabs
      const asParam = new URLSearchParams(window.location.search).get('as');
      const saved =
        asParam === 'admin' || asParam === 'captain' || asParam === 'spectator'
          ? asParam
          : localStorage.getItem('tinker_demo_role');
      if (saved === 'captain') {
        setProfile(DEMO_CAPTAIN_PROFILE);
      } else if (saved === 'spectator') {
        setProfile(null);
      } else {
        setProfile(DEMO_ADMIN_PROFILE);
      }
      setIsLoading(false);
      return;
    }

    if (!isConfigured) {
      // Supabase not configured and not in demo mode — stay unauthenticated
      setIsLoading(false);
      return;
    }

    if (CLOUDFLARE) {
      // Cloudflare Worker: the session is an HttpOnly cookie, so ask the API who we are.
      let mounted = true;
      workerAuth
        .me()
        .then(s => {
          if (mounted) applyWorkerSession(s);
        })
        .catch(err => console.error('Auth bootstrap error:', err))
        .finally(() => {
          if (mounted) setIsLoading(false);
        });
      return () => {
        mounted = false;
      };
    }

    // Live Supabase mode
    let mounted = true;

    const bootstrap = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user && mounted) {
          setUser(session.user);
          await loadProfileAndTeam(session.user.id);
        }
      } catch (err) {
        console.error('Auth bootstrap error:', err);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    bootstrap();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, session) => {
        if (!mounted) return;
        if (session?.user) {
          setUser(session.user);
          await loadProfileAndTeam(session.user.id);
        } else {
          setUser(null);
          setProfile(null);
          setCaptainTeam(null);
        }
        setIsLoading(false);
      }
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConfigured]);

  // ------------------------------------------------------------------
  // signIn — requires a real password, never infers role from email
  // ------------------------------------------------------------------
  const signIn = async (email: string, password: string): Promise<{ error: Error | null }> => {
    setAuthError(null);
    if (DEMO_ACTIVE && !isConfigured) {
      // Dev demo: treat any login as admin unless email contains 'captain'
      if (email.toLowerCase().includes('captain')) {
        setProfile(DEMO_CAPTAIN_PROFILE);
        localStorage.setItem('tinker_demo_role', 'captain');
      } else {
        setProfile(DEMO_ADMIN_PROFILE);
        localStorage.setItem('tinker_demo_role', 'admin');
      }
      return { error: null };
    }

    if (!isConfigured) {
      return {
        error: new Error(
          'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
        ),
      };
    }

    if (CLOUDFLARE) {
      try {
        applyWorkerSession(await workerAuth.login(email, password));
        return { error: null };
      } catch (err: any) {
        return { error: err instanceof Error ? err : new Error(String(err)) };
      }
    }

    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { error };
      return { error: null };
    } catch (err: any) {
      return { error: err };
    }
  };

  // ------------------------------------------------------------------
  // signOut
  // ------------------------------------------------------------------
  const signOut = async () => {
    if (CLOUDFLARE) {
      await workerAuth.logout().catch(err => console.error('Sign out failed:', err));
    } else if (isConfigured) {
      await supabase.auth.signOut();
    }
    setUser(null);
    setProfile(null);
    setCaptainTeam(null);
    if (DEMO_ACTIVE) localStorage.removeItem('tinker_demo_role');
  };

  // ------------------------------------------------------------------
  // switchDemoRole — no-op in production
  // ------------------------------------------------------------------
  const switchDemoRole = (newRole: UserRole | 'spectator') => {
    if (!DEMO_ACTIVE) return; // disabled in production
    if (newRole === 'admin') {
      setProfile(DEMO_ADMIN_PROFILE);
      setCaptainTeam(null);
      localStorage.setItem('tinker_demo_role', 'admin');
    } else if (newRole === 'captain') {
      setProfile(DEMO_CAPTAIN_PROFILE);
      localStorage.setItem('tinker_demo_role', 'captain');
    } else {
      setProfile(null);
      setCaptainTeam(null);
      localStorage.setItem('tinker_demo_role', 'spectator');
    }
  };

  const role = profile?.role ?? null;
  const isAdmin = role === 'admin';
  const isCaptain = role === 'captain';

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        captainTeam,
        role,
        isAdmin,
        isCaptain,
        isLoading,
        isConfigured,
        isDemoMode: DEMO_ACTIVE && !isConfigured,
        authError,
        signIn,
        signOut,
        switchDemoRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
