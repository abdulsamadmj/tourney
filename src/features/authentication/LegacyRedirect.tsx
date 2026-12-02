/**
 * Pre-multi-tenant URLs (`/auction`, `/fixtures`, `/teams/:id`, `/admin/*`, `/captain/*`, ...)
 * redirect to the same sub-path under `/t/<slug>`, keeping the query string and hash
 * (`?theme=`, `?kiosk`, `?as=`, `?team=`). Slug choice: legacyTarget() in
 * src/lib/tournament/paths.ts.
 */
import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader } from '@/components/ui/Loader';
import { getLastActiveSlug } from '@/lib/tournament/active';
import { legacyTarget } from '@/lib/tournament/paths';
import { useAuth } from './AuthContext';

export { legacyTarget };

export const LegacyRedirect: React.FC = () => {
  const { user, profile, isLoading, isDemoMode, memberships, captainTournament, config } = useAuth();
  const location = useLocation();
  if (isLoading) {
    return (
      <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
        <Loader label="Opening" />
      </div>
    );
  }
  const signedIn = isDemoMode ? !!profile : !!user && !!profile;
  const to = legacyTarget(location.pathname, location.search, location.hash, {
    signedIn,
    captainSlug: captainTournament?.slug ?? null,
    membershipSlugs: memberships.map(m => m.slug),
    defaultSlug: config.default_tournament_slug,
    lastSlug: getLastActiveSlug(),
  });
  return <Navigate to={to} replace state={location.state} />;
};

export default LegacyRedirect;
