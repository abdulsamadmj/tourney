import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import type { UserRole } from '@/types/database.types';
import { Loader } from '@/components/ui/Loader';
import { useTournament } from '@/features/tournament/TournamentContext';
import { tPath } from '@/lib/tournament/paths';

/**
 * Guard by global account kind. Kept for compatibility; the route tree uses RequireOrganiser and
 * RequireTournamentRole (below). WP3 owns this file after WP0.
 */
interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRole?: UserRole;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, allowedRole }) => {
  const { user, profile, role, isLoading, isDemoMode } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="tf-shell flex items-center justify-center p-4">
        <Loader label="Checking session" />
      </div>
    );
  }

  // In live Supabase mode, require both a real auth user AND a loaded profile.
  // In demo mode (DEV + VITE_DEMO_MODE=true), only profile is needed.
  const hasValidSession = isDemoMode ? !!profile : !!user && !!profile;

  if (!hasValidSession) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRole && role !== allowedRole) {
    // Logged in but wrong role: redirect to public home
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};

const SessionLoader: React.FC = () => (
  <div className="tf-shell flex items-center justify-center p-4">
    <Loader label="Checking session" />
  </div>
);

/**
 * Organiser-only pages outside a tournament (/dashboard, /new, /account): signed in with
 * profile.role === 'admin' (demo: the demo admin). Signed out -> /login with state.from;
 * a captain -> their tournament's captain console.
 */
export const RequireOrganiser: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, profile, isLoading, isDemoMode, captainTournament } = useAuth();
  const location = useLocation();
  if (isLoading) return <SessionLoader />;
  const signedIn = isDemoMode ? !!profile : !!user && !!profile;
  if (!signedIn) return <Navigate to="/login" state={{ from: location }} replace />;
  if (profile!.role !== 'admin') {
    return <Navigate to={captainTournament ? tPath(captainTournament.slug, '/captain') : '/'} replace />;
  }
  return <>{children}</>;
};

/**
 * Tournament sections, inside TournamentProvider. need="manager": owner or admin of this
 * tournament; need="captain": a captain of this tournament. Signed out -> /login with
 * state.from; signed in without the role -> the tournament home.
 */
export const RequireTournamentRole: React.FC<{ need: 'manager' | 'captain'; children: React.ReactNode }> = ({ need, children }) => {
  const { user, profile, isLoading, isDemoMode } = useAuth();
  const { viewer, path } = useTournament();
  const location = useLocation();
  if (isLoading) return <SessionLoader />;
  const ok = need === 'manager' ? viewer.role === 'owner' || viewer.role === 'admin' : viewer.role === 'captain';
  if (ok) return <>{children}</>;
  const signedIn = isDemoMode ? !!profile : !!user && !!profile;
  if (!signedIn) return <Navigate to="/login" state={{ from: location }} replace />;
  return <Navigate to={path()} replace />;
};
