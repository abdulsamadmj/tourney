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
}

const TournamentContext = createContext<TournamentContextValue | null>(null);

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; slug: string; bundle: TournamentBundle }
  | { kind: 'not_found'; slug: string }
  | { kind: 'error'; slug: string; message: string };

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
      if (isNotFoundError(e)) setState({ kind: 'not_found', slug });
      else setState({ kind: 'error', slug, message: e instanceof Error ? e.message : String(e) });
    }
  }, [slug]);

  useEffect(() => {
    if (accountKey === null) return; // wait for the session before asking for the viewer role
    let live = true;
    dataService
      .getTournament(slug)
      .then(bundle => live && setState({ kind: 'ready', slug, bundle }))
      .catch(e => {
        if (!live) return;
        if (isNotFoundError(e)) setState({ kind: 'not_found', slug });
        else setState({ kind: 'error', slug, message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      live = false;
    };
  }, [slug, accountKey]);

  const ready = state.kind === 'ready' && state.slug === slug ? state.bundle : null;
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
    };
  }, [ready, slug, load]);

  if (state.kind !== 'loading' && state.slug === slug && state.kind !== 'ready') {
    return state.kind === 'not_found' ? <TournamentNotFoundView /> : <TournamentErrorView message={state.message} onRetry={load} />;
  }
  if (!value) {
    return (
      <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
        <Loader label="Loading tournament" />
      </div>
    );
  }
  return (
    <TournamentContext.Provider value={value}>
      <React.Fragment key={slug}>
        <Outlet />
      </React.Fragment>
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
