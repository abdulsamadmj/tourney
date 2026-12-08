import React, { createContext, useContext, useEffect, useRef, useState, useMemo } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { BACKEND } from '@/lib/backend';
import { DEMO_SWITCHING } from '@/lib/demoFlags';
import { workerAuth } from '@/lib/cloudflare/auth';
import { dataService, localDemoMemberships, setLegacySessionAccount, subscribeLocalStore } from '@/lib/supabase/dataService';
import { DEFAULT_TOURNAMENT_ID, DEMO_CAPTAIN_ACCOUNT_ID, DEMO_CAPTAIN_PLAYER_ID, INITIAL_PLAYERS, INITIAL_TEAM_MEMBERS, INITIAL_TOURNAMENT } from '@/lib/demo/seed';
import { setDemoPlayerSession } from '@/lib/matchday/playerApi';
import { APP_LIMITS } from '@/lib/tournament/limits';
import type { Profile, Team, UserRole } from '@/types/database.types';
import type { AppConfig, ImpersonationInfo, Membership, PlayerSession, SessionPayload } from '@/types/tenancy';

// ============================================================================
// DEMO MODE (role switching without accounts) is active only when either:
//   1. Vite dev mode (import.meta.env.DEV) with VITE_DEMO_MODE=true in .env.local, or
//   2. the public demo build: VITE_PUBLIC_DEMO=true together with VITE_BACKEND=demo
//      (offline store, no server; see src/lib/demoFlags.ts).
// A normal production build (cloudflare or supabase backend) can never enable it, and
// it also requires that no backend is configured (isConfigured false) below.
// ============================================================================
const DEMO_ACTIVE = DEMO_SWITCHING;

/** VITE_BACKEND=cloudflare: Worker auth (Google for organisers, invite links for captains; HttpOnly session cookie). */
const CLOUDFLARE = BACKEND === 'cloudflare';

const DEMO_ADMIN_PROFILE: Profile = {
  id: '00000000-0000-0000-0000-000000000099',
  display_name: 'Demo Admin',
  email: 'demo-admin@tourney.dev',
  avatar_url: null,
  role: 'admin',
  phone: null,
  tournament_id: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

/**
 * Demo co-admin (`?as=coadmin`): an organiser account that is co-admin (not owner) of every demo
 * tournament, so the non-owner screens (read-only members, no danger zone) can be checked offline.
 */
const DEMO_COADMIN_PROFILE: Profile = {
  id: '00000000-0000-0000-0000-000000000098',
  display_name: 'Demo Co-admin',
  email: 'demo-coadmin@tourney.dev',
  avatar_url: null,
  role: 'admin',
  phone: null,
  tournament_id: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

/** Demo roles: `?as=`, the saved `tinker_demo_role`, and switchDemoRole(). */
export type DemoRole = UserRole | 'coadmin' | 'spectator' | 'player' | 'referee';
const DEMO_ROLES: readonly string[] = ['admin', 'coadmin', 'captain', 'spectator', 'player', 'referee'];

/**
 * Demo player (`?as=player`, optionally `&player=<id>`): a seeded squad player of the seeded
 * tournament, signed in like a player link would (player module: their home and their photo only).
 */
function demoPlayerFor(playerId: string | null): PlayerSession {
  const member = INITIAL_TEAM_MEMBERS.find(m => m.player_id === playerId) ?? INITIAL_TEAM_MEMBERS[0];
  const id = playerId ?? member.player_id;
  const p = INITIAL_PLAYERS.find(x => x.id === id);
  return {
    player_id: id,
    full_name: p?.full_name ?? 'Demo Player',
    photo_url: p?.photo_url ?? null,
    team_id: INITIAL_TEAM_MEMBERS.find(m => m.player_id === id)?.team_id ?? null,
    tournament: { id: INITIAL_TOURNAMENT.id, slug: INITIAL_TOURNAMENT.slug, name: INITIAL_TOURNAMENT.name },
  };
}

/**
 * Demo captain's own player (a captain is only a player, docs/design/CAPTAIN_AS_PLAYER.md): the
 * seeded player flagged is_captain whose sign-in account is the demo captain's.
 */
function demoCaptainPlayer(): PlayerSession | null {
  const p = INITIAL_PLAYERS.find(x => x.is_captain && x.user_id === DEMO_CAPTAIN_ACCOUNT_ID);
  return p ? demoPlayerFor(p.id) : null;
}

/**
 * Demo referee (`?as=referee`, docs/design/MATCHDAY.md): like a referee link account, kind 'captain'
 * with no tournament; referees the seeded tournament (src/lib/supabase/dataService.ts legacyViewer).
 */
const DEMO_REFEREE_PROFILE: Profile = {
  id: '00000000-0000-0000-0000-000000000002',
  display_name: 'Demo Referee',
  email: null,
  avatar_url: null,
  role: 'captain',
  phone: null,
  tournament_id: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const DEMO_CAPTAIN_ID = DEMO_CAPTAIN_ACCOUNT_ID;
/** Built from the demo captain's player, as the Worker builds a captain's session profile (0021: no stored profile). */
const DEMO_CAPTAIN_PROFILE: Profile = {
  id: DEMO_CAPTAIN_ID,
  display_name: INITIAL_PLAYERS.find(p => p.user_id === DEMO_CAPTAIN_ACCOUNT_ID)?.full_name ?? 'Demo Captain',
  email: null,
  avatar_url: null,
  role: 'captain',
  phone: null,
  tournament_id: DEFAULT_TOURNAMENT_ID,
  player_id: DEMO_CAPTAIN_PLAYER_ID,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

/** Until /api/auth/me answers (or when a pre-multi-tenant Worker sends no config). */
const FALLBACK_CONFIG: AppConfig = {
  signup: 'closed',
  email: false,
  default_tournament_slug: null,
  limits: { ...APP_LIMITS },
  // Google sign-in: only the Cloudflare backend can offer it (config from /api/auth/me).
  google: false,
};

/** Demo backend (section 5): no sign-up; old links go to the seeded tournament. */
const DEMO_CONFIG: AppConfig = { ...FALLBACK_CONFIG, default_tournament_slug: INITIAL_TOURNAMENT.slug };

/** Demo captain: captains a team of the seeded tournament only (section 5). */
const DEMO_CAPTAIN_TOURNAMENT = { id: INITIAL_TOURNAMENT.id, slug: INITIAL_TOURNAMENT.slug, name: INITIAL_TOURNAMENT.name };

// ============================================================================
// Types
// ============================================================================
interface AuthContextType {
  user: any | null;
  profile: Profile | null;
  captainTeam: Team | null;
  role: UserRole | null;
  /** Tournaments this account manages (owner first). Empty for captains and visitors. */
  memberships: Membership[];
  /** The tournament of a captain's player. */
  captainTournament: { id: string; slug: string; name: string } | null;
  /** A signed-in player account (player link, or the demo's `?as=player`): who they are. Null otherwise. */
  player: PlayerSession | null;
  /** Tournaments a referee account referees (its sign-in link; demo `?as=referee`). Empty otherwise. */
  refereeTournaments: { id: string; slug: string; name: string }[];
  /** Platform configuration (sign-up mode, default tournament, limits, Google). */
  config: AppConfig;
  /** Set while a platform admin views the app as another user (read-only). Null otherwise. */
  impersonation: ImpersonationInfo | null;
  /** The account is a platform admin (the `/platform` console). False while impersonating. */
  isPlatformAdmin: boolean;
  /** A Google account is connected (`user.google_linked`), the only organiser sign-in. */
  googleLinked: boolean;
  /** The connected Google account (address, picture). Null when none, or off the Cloudflare backend. */
  googleAccount: { email: string | null; image: string | null } | null;
  /** Organiser account (profiles.role === 'admin'): dashboard, create tournaments. Not a per-tournament right. */
  isOrganiser: boolean;
  /** @deprecated Alias of isOrganiser. Per-tournament rights: useTournament().isManager. */
  isAdmin: boolean;
  isCaptain: boolean;
  isLoading: boolean;
  isConfigured: boolean;
  isDemoMode: boolean;
  authError: string | null;
  /**
   * Email + password: the legacy Supabase backend and the dev demo only. The Cloudflare backend has
   * no password sign-in (organisers continue with Google).
   */
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  /** Re-read /api/auth/me (after creating, deleting or joining a tournament). */
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Only available in demo mode (dev demo or the public demo build). No-op otherwise. `coadmin`: co-admin, not owner. */
  switchDemoRole: (role: DemoRole) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Supabase backend: memberships = the single tournament (dataService.listMyTournaments). */
async function legacyListMyTournaments(): Promise<Membership[]> {
  const list = await dataService.listMyTournaments();
  return list.map(({ tournament_id, slug, name, role, status, tournament_date, logo_url }) => ({
    tournament_id, slug, name, role, status, tournament_date, logo_url,
  }));
}

// ============================================================================
// AuthProvider
// ============================================================================
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<any | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);   // ← null by default, NOT demo admin
  const [captainTeam, setCaptainTeam] = useState<Team | null>(null);
  const [workerMemberships, setWorkerMemberships] = useState<Membership[]>([]);
  const [workerCaptainTournament, setWorkerCaptainTournament] = useState<SessionPayload['captainTournament']>(null);
  const [player, setPlayer] = useState<PlayerSession | null>(null);
  const [workerRefereeTournaments, setWorkerRefereeTournaments] = useState<NonNullable<SessionPayload['refereeTournaments']>>([]);
  const [remoteConfig, setRemoteConfig] = useState<AppConfig | null>(null);
  const [impersonation, setImpersonation] = useState<ImpersonationInfo | null>(null);
  const [supabaseMemberships, setSupabaseMemberships] = useState<Membership[]>([]);
  // Demo: one membership per tournament in the offline store (the demo admin owns them all).
  const [demoMemberships, setDemoMemberships] = useState<Membership[]>(() => (CLOUDFLARE ? [] : localDemoMemberships()));
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const isConfigured = useMemo(() => CLOUDFLARE || isSupabaseConfigured(), []);

  // Demo store: follow created / deleted / renamed tournaments (this tab and others). The store
  // also changes on every bid, so state is only set when the membership list itself changed.
  const demoKey = useRef(JSON.stringify(demoMemberships));
  const syncDemoMemberships = () => {
    const next = localDemoMemberships();
    const key = JSON.stringify(next);
    if (key === demoKey.current) return;
    demoKey.current = key;
    setDemoMemberships(next);
  };
  useEffect(() => {
    if (isConfigured) return;
    syncDemoMemberships();
    return subscribeLocalStore(syncDemoMemberships);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConfigured]);

  /** Apply a Worker session payload (Cloudflare backend). */
  const applyWorkerSession = (s: SessionPayload) => {
    if (s.user && !s.profile && !s.player) {
      setAuthError('Account profile not found or missing role. Contact your administrator.');
    }
    // A player who captains nothing has no profile: signed in for the player module only. A captain
    // (a player flagged is_captain; the Worker builds their profile) is that player too: their own player page.
    setPlayer(s.user && (!s.profile || s.profile.role === 'captain') ? (s.player ?? null) : null);
    const signedIn = Boolean(s.user && s.profile);
    const captain = signedIn && s.profile?.role === 'captain';
    setUser(signedIn ? s.user : null);
    setProfile(signedIn ? s.profile : null);
    setCaptainTeam(captain ? s.captainTeam : null);
    setWorkerCaptainTournament(captain ? (s.captainTournament ?? null) : null);
    setWorkerRefereeTournaments(signedIn ? (s.refereeTournaments ?? []) : []);
    setWorkerMemberships(signedIn && !captain ? (s.memberships ?? []) : []);
    setImpersonation(signedIn ? (s.impersonation ?? null) : null);
    if (s.config) setRemoteConfig(s.config);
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

    if (profileData.role === 'admin') {
      // One tournament on this backend; the admin manages it.
      setLegacySessionAccount({ userId, role: 'admin' });
      legacyListMyTournaments()
        .then(list => setSupabaseMemberships(list))
        .catch(() => setSupabaseMemberships([]));
    } else {
      setSupabaseMemberships([]);
    }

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
      // Dev demo only: ?as=admin|coadmin|captain|spectator sets this tab's role without touching other tabs
      const asParam = new URLSearchParams(window.location.search).get('as');
      const saved = asParam && DEMO_ROLES.includes(asParam) ? asParam : localStorage.getItem('tinker_demo_role');
      if (saved === 'player') {
        const params = new URLSearchParams(window.location.search);
        const picked = (asParam === 'player' ? params.get('player') : null) ?? localStorage.getItem('tinker_demo_player');
        const p = demoPlayerFor(picked);
        setDemoPlayerSession(p);
        setPlayer(p);
        setProfile(null);
        if (asParam === 'player') localStorage.setItem('tinker_demo_player', p.player_id);
      } else if (saved === 'captain') {
        setProfile(DEMO_CAPTAIN_PROFILE);
        const own = demoCaptainPlayer();
        setPlayer(own);
        setDemoPlayerSession(own);
      } else if (saved === 'referee') {
        setProfile(DEMO_REFEREE_PROFILE);
      } else if (saved === 'coadmin') {
        setProfile(DEMO_COADMIN_PROFILE);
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

    // Old links go to the (only) tournament.
    supabase
      .from('tournaments')
      .select('slug')
      .order('created_at')
      .limit(1)
      .then(({ data }) => {
        const slug = (data?.[0] as { slug?: string } | undefined)?.slug ?? null;
        if (mounted) setRemoteConfig({ ...FALLBACK_CONFIG, default_tournament_slug: slug });
      });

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
          setSupabaseMemberships([]);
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

    if (CLOUDFLARE) return { error: new Error('Tourney uses Google to sign in. Use "Continue with Google".') };

    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { error };
      return { error: null };
    } catch (err: any) {
      return { error: err };
    }
  };

  // ------------------------------------------------------------------
  // refresh — re-read the session (memberships change after create / delete / join)
  // ------------------------------------------------------------------
  const refresh = async (): Promise<void> => {
    if (CLOUDFLARE) {
      try {
        applyWorkerSession(await workerAuth.me());
      } catch (err) {
        console.error('Session refresh failed:', err);
      }
      return;
    }
    if (!isConfigured) {
      syncDemoMemberships();
      return;
    }
    if (profile?.role === 'admin') {
      setSupabaseMemberships(await legacyListMyTournaments().catch(() => []));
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
    setWorkerMemberships([]);
    setWorkerCaptainTournament(null);
    setWorkerRefereeTournaments([]);
    setImpersonation(null);
    setSupabaseMemberships([]);
    setPlayer(null);
    setDemoPlayerSession(null);
    if (DEMO_ACTIVE) localStorage.removeItem('tinker_demo_role');
  };

  // ------------------------------------------------------------------
  // switchDemoRole — no-op in production
  // ------------------------------------------------------------------
  const switchDemoRole = (newRole: DemoRole) => {
    if (!DEMO_ACTIVE) return; // disabled in production
    const demoPlayer =
      newRole === 'player' ? demoPlayerFor(localStorage.getItem('tinker_demo_player')) : newRole === 'captain' ? demoCaptainPlayer() : null;
    setPlayer(demoPlayer);
    setDemoPlayerSession(demoPlayer);
    if (newRole === 'player') {
      setProfile(null);
      setCaptainTeam(null);
      localStorage.setItem('tinker_demo_role', 'player');
    } else if (newRole === 'admin' || newRole === 'coadmin') {
      setProfile(newRole === 'admin' ? DEMO_ADMIN_PROFILE : DEMO_COADMIN_PROFILE);
      setCaptainTeam(null);
      localStorage.setItem('tinker_demo_role', newRole);
    } else if (newRole === 'captain') {
      setProfile(DEMO_CAPTAIN_PROFILE);
      localStorage.setItem('tinker_demo_role', 'captain');
    } else if (newRole === 'referee') {
      setProfile(DEMO_REFEREE_PROFILE);
      setCaptainTeam(null);
      localStorage.setItem('tinker_demo_role', 'referee');
    } else {
      setProfile(null);
      setCaptainTeam(null);
      localStorage.setItem('tinker_demo_role', 'spectator');
    }
  };

  const role = profile?.role ?? null;
  const isOrganiser = role === 'admin';
  const demoReferee = !CLOUDFLARE && profile?.id === DEMO_REFEREE_PROFILE.id;
  const isCaptain = role === 'captain' && !demoReferee;
  const isDemoMode = DEMO_ACTIVE && !isConfigured;
  const offlineDemo = !isConfigured; // demo store (with or without role switching)

  // Demo / Supabase: the data layer answers viewer roles from this account (set before children render).
  if (!CLOUDFLARE) {
    setLegacySessionAccount(
      profile
        ? {
            userId: profile.id,
            role: profile.role,
            displayName: profile.display_name,
            email: profile.email,
            // Demo co-admin: admin (not owner) of every demo tournament.
            ...(profile.id === DEMO_COADMIN_PROFILE.id ? { tournamentRole: 'admin' as const } : {}),
            // Demo referee: referees the seeded tournament, no captain or admin rights.
            ...(profile.id === DEMO_REFEREE_PROFILE.id ? { referee: true } : {}),
          }
        : null,
    );
  }

  const memberships: Membership[] = CLOUDFLARE
    ? workerMemberships
    : offlineDemo
      ? (isOrganiser
          ? profile?.id === DEMO_COADMIN_PROFILE.id
            ? demoMemberships.map(m => ({ ...m, role: 'admin' as const }))
            : demoMemberships
          : [])
      : supabaseMemberships;
  const captainTournament = CLOUDFLARE
    ? workerCaptainTournament
    : offlineDemo && isCaptain
      ? DEMO_CAPTAIN_TOURNAMENT
      : null; // Supabase: one tournament, reached through config.default_tournament_slug
  const refereeTournaments = CLOUDFLARE ? workerRefereeTournaments : demoReferee ? [DEMO_CAPTAIN_TOURNAMENT] : [];
  const config: AppConfig = offlineDemo ? DEMO_CONFIG : (remoteConfig ?? FALLBACK_CONFIG);
  // Phase 2 account facts exist on the Cloudflare session only; elsewhere they are false.
  const accountFacts = CLOUDFLARE ? (user as Partial<NonNullable<SessionPayload['user']>> | null) : null;
  const isPlatformAdmin = Boolean(accountFacts?.is_platform_admin);
  const googleLinked = Boolean(accountFacts?.google_linked);
  const googleAccount = accountFacts?.google ?? null;

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        captainTeam,
        role,
        memberships,
        captainTournament,
        player,
        refereeTournaments,
        config,
        impersonation: CLOUDFLARE ? impersonation : null,
        isPlatformAdmin,
        googleLinked,
        googleAccount,
        isOrganiser,
        isAdmin: isOrganiser,
        isCaptain,
        isLoading,
        isConfigured,
        isDemoMode,
        authError,
        signIn,
        refresh,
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
