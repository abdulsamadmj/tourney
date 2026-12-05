/**
 * The tournament of the current URL (`/t/:slug/...`), docs/design/MULTI_TENANT.md section 4.2.
 *
 * TournamentProvider sets the module-level active slug synchronously during render, so the pages
 * that call `dataService.getTournament()` with no argument get this tournament; it loads the
 * bundle (tournament, settings, viewer role), shows a loader / not-found state, and renders the
 * child routes under `key={slug}` so switching tournaments remounts every page and subscription.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useParams } from 'react-router-dom';
import { Loader } from '@/components/ui/Loader';
import { buttonClass } from '@/components/ui/Button';
import { useAuth } from '@/features/authentication/AuthContext';
import { dataService } from '@/lib/supabase/dataService';
import { getActiveSlug, setActiveSlug } from '@/lib/tournament/active';
import { isNotFoundError } from '@/lib/tournament/errors';
import { tPath } from '@/lib/tournament/paths';
import { tournamentThemeOf } from '@/lib/tournament/theme';
import { RouteMeta } from '@/lib/seo/RouteMeta';
import { seoTournamentFromBundle } from '@/lib/seo/meta';
import { useTournamentThemeSync } from '@/theme/ThemeProvider';
import { SettingsSyncContext, sameSettings } from './settingsSync';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import type { TournamentBundle, TournamentViewer } from '@/types/tenancy';

export interface TournamentContextValue {
  slug: string;
  tournament: Tournament;
  settings: TournamentSettings;
  viewer: TournamentViewer;
  /** Owner or admin of this tournament. */
  isManager: boolean;
  isOwner: boolean;
  /** Path inside this tournament: path('/admin/teams') -> '/t/<slug>/admin/teams'. */
  path: (sub?: string) => string;
  /** Re-read the bundle (after a settings, slug or visibility change). */
  reload: () => Promise<void>;
  /**
   * Replace the settings with a fresher copy (a write's response, or a live snapshot) without a
   * request. Ignored when unchanged or for another tournament.
   */
  syncSettings: (settings: TournamentSettings) => void;
}

const TournamentContext = createContext<TournamentContextValue | null>(null);

/**
 * The last stored theme seen per slug in this tab (memory only, never device storage). While a
 * tournament (re)loads, e.g. coming back from the dashboard or switching between tournaments, its
 * screens keep its theme instead of flashing the default one.
 */
const lastThemeBySlug = new Map<string, string | null>();

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; slug: string; bundle: TournamentBundle }
  | { kind: 'not_found'; slug: string }
  | { kind: 'disabled'; slug: string }
  | { kind: 'error'; slug: string; message: string };

/** 403 `tournament_disabled`: the platform switched this tournament off (members and captains only; the public gets 404). */
function isDisabledError(e: unknown): boolean {
  const err = e as { status?: unknown; code?: unknown } | null;
  return !!err && err.status === 403 && err.code === 'tournament_disabled';
}

function failedState(slug: string, e: unknown): LoadState {
  if (isNotFoundError(e)) return { kind: 'not_found', slug };
  if (isDisabledError(e)) return { kind: 'disabled', slug };
  return { kind: 'error', slug, message: e instanceof Error ? e.message : String(e) };
}

/** Route element for `/t/:slug`: reads the slug, renders <Outlet /> once the tournament is loaded. */
export const TournamentProvider: React.FC = () => {
  const { slug = '' } = useParams<{ slug: string }>();
  const { profile, isLoading: authLoading } = useAuth();

  // Synchronously, before any child effect runs (see active.ts).
  if (getActiveSlug() !== slug) setActiveSlug(slug);
  useEffect(() => {
    setActiveSlug(slug);
    return () => {
      if (getActiveSlug() === slug) setActiveSlug(null);
    };
  }, [slug]);

  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  // Reload when the account changes (sign-in, sign-out, demo role switch): the viewer role depends on it.
  const accountKey = authLoading ? null : `${profile?.id ?? 'anon'}:${profile?.role ?? ''}`;

  const load = useCallback(async () => {
    try {
      const bundle = await dataService.getTournament(slug);
      setState({ kind: 'ready', slug, bundle });
    } catch (e) {
      setState(failedState(slug, e));
    }
  }, [slug]);

  useEffect(() => {
    if (accountKey === null) return; // wait for the session before asking for the viewer role
    let live = true;
    dataService
      .getTournament(slug)
      .then(bundle => live && setState({ kind: 'ready', slug, bundle }))
      .catch(e => {
        if (live) setState(failedState(slug, e));
      });
    return () => {
      live = false;
    };
  }, [slug, accountKey]);

  const syncSettings = useCallback(
    (settings: TournamentSettings) => {
      setState(prev => {
        if (prev.kind !== 'ready' || prev.slug !== slug) return prev;
        if (settings.tournament_id !== prev.bundle.tournament.id || sameSettings(prev.bundle.settings, settings)) return prev;
        return { ...prev, bundle: { ...prev.bundle, settings } };
      });
    },
    [slug],
  );

  const ready = state.kind === 'ready' && state.slug === slug ? state.bundle : null;
  // Every page of the tournament renders the theme its admins chose (stored server side).
  const storedTheme = ready ? tournamentThemeOf(ready.settings) : null;
  if (ready) lastThemeBySlug.set(slug, storedTheme);
  useTournamentThemeSync(ready ? storedTheme : (lastThemeBySlug.get(slug) ?? null));
  const location = useLocation();
  const value = useMemo<TournamentContextValue | null>(() => {
    if (!ready) return null;
    const role = ready.viewer.role;
    return {
      slug,
      tournament: ready.tournament,
      settings: ready.settings,
      viewer: ready.viewer,
      isManager: role === 'owner' || role === 'admin',
      isOwner: role === 'owner',
      path: (sub?: string) => tPath(slug, sub),
      reload: load,
      syncSettings,
    };
  }, [ready, slug, load, syncSettings]);

  // Title and link-preview tags of this route: the tournament's once loaded, generic when it is
  // missing or not visible, untouched while loading (the server-rendered ones stay).
  const seo = useMemo(() => (ready ? seoTournamentFromBundle(ready.tournament, ready.settings) : null), [ready]);
  const failed = state.kind !== 'loading' && state.slug === slug && state.kind !== 'ready';
  const routeMeta = <RouteMeta tournament={ready ? seo : failed ? null : undefined} />;

  if (failed) {
    return (
      <>
        {routeMeta}
        {state.kind === 'not_found' ? (
          <TournamentNotFoundView />
        ) : state.kind === 'disabled' ? (
          <TournamentDisabledView />
        ) : (
          <TournamentErrorView message={state.message} onRetry={load} />
        )}
      </>
    );
  }
  if (!value) {
    // Full-screen story pages paint black while loading (not the default theme's shell).
    if (/\/wrapped\/?$/.test(location.pathname)) {
      return <div className="fixed inset-0 bg-black" aria-busy="true" aria-label="Loading tournament" />;
    }
    return (
      <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
        <Loader label="Loading tournament" />
      </div>
    );
  }
  return (
    <TournamentContext.Provider value={value}>
      {routeMeta}
      <SettingsSyncContext.Provider value={syncSettings}>
        <React.Fragment key={slug}>
          <Outlet />
        </React.Fragment>
      </SettingsSyncContext.Provider>
    </TournamentContext.Provider>
  );
};

const TournamentNotFoundView: React.FC = () => {
  const location = useLocation();
  const { user, profile } = useAuth();
  const signedIn = Boolean(user || profile);
  return (
    <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
      <div className="tf-panel w-full max-w-sm p-6 text-center space-y-4" data-testid="tournament-not-found">
        <h1 className="tf-display text-xl">Tournament not found or private</h1>
        <p className="text-sm text-muted">Check the link, or sign in with an account that runs this tournament.</p>
        <div className="flex justify-center gap-2">
          {!signedIn && (
            <Link to="/login" state={{ from: location }} className={buttonClass('primary', 'sm')}>
              Sign in
            </Link>
          )}
          <Link to="/" className={buttonClass('secondary', 'sm')}>
            Home
          </Link>
        </div>
      </div>
    </div>
  );
};

/** Shown to a disabled tournament's members and captains instead of the tournament. */
export const TournamentDisabledView: React.FC = () => {
  const { profile } = useAuth();
  return (
    <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
      <div className="tf-panel w-full max-w-md p-6 sm:p-8 text-center space-y-4" data-testid="tournament-disabled">
        <p className="tf-label">Tournament unavailable</p>
        <h1 className="tf-display text-2xl sm:text-3xl [overflow-wrap:anywhere]">This tournament has been disabled by the platform</h1>
        <p className="text-sm text-muted leading-relaxed">
          It is hidden from the public and cannot be used for now. Nothing has been deleted. To find out why, or to ask for it to be
          restored, contact the platform admin.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          {profile && (
            <Link to="/dashboard" className={buttonClass('primary', 'sm')}>
              My tournaments
            </Link>
          )}
          <Link to="/" className={buttonClass(profile ? 'secondary' : 'primary', 'sm')}>
            Home
          </Link>
        </div>
      </div>
    </div>
  );
};

const TournamentErrorView: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
    <div className="tf-panel w-full max-w-sm p-6 text-center space-y-4" data-testid="tournament-error">
      <h1 className="tf-display text-xl">Could not load the tournament</h1>
      <p className="text-sm text-muted" role="alert">{message}</p>
      <div className="flex justify-center gap-2">
        <button type="button" onClick={onRetry} className={buttonClass('primary', 'sm')}>
          Try again
        </button>
        <Link to="/" className={buttonClass('secondary', 'sm')}>
          Home
        </Link>
      </div>
    </div>
  </div>
);

/** The current tournament. Throws outside TournamentProvider. */
export function useTournament(): TournamentContextValue {
  const ctx = useContext(TournamentContext);
  if (!ctx) throw new Error('useTournament must be used inside /t/:slug (TournamentProvider)');
  return ctx;
}

/** The current tournament, or null outside TournamentProvider. */
export function useOptionalTournament(): TournamentContextValue | null {
  return useContext(TournamentContext);
}

/**
 * Path builder that works anywhere: inside the provider it is ctx.path; outside it uses the
 * active slug, else returns `sub` unchanged.
 */
export function useTournamentPath(): (sub?: string) => string {
  const ctx = useContext(TournamentContext);
  return useCallback(
    (sub?: string) => {
      if (ctx) return ctx.path(sub);
      const active = getActiveSlug();
      return active ? tPath(active, sub) : (sub ?? '/');
    },
    [ctx],
  );
}
