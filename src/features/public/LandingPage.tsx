// WP4: replace this placeholder with the landing page (docs/design/MULTI_TENANT.md section 4.4, "Landing").
import React from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/Button';
import { useAuth } from '@/features/authentication/AuthContext';
import { tPath } from '@/lib/tournament/paths';

/** `/`: platform landing. Placeholder: just enough to reach the default tournament and sign in. */
export const LandingPage: React.FC = () => {
  const { user, profile, config } = useAuth();
  const signedIn = Boolean(user || profile);
  const slug = config.default_tournament_slug;
  return (
    <div className="py-16 flex flex-col items-center gap-6 text-center" data-testid="landing-page">
      <h1 className="tf-display text-3xl">Run your tournament</h1>
      <div className="flex flex-wrap justify-center gap-2">
        {config.signup !== 'closed' && (
          <Link to={signedIn ? '/dashboard' : '/signup'} className={buttonClass('primary', 'md')} data-testid="landing-create">
            Create a tournament
          </Link>
        )}
        {!signedIn && (
          <Link to="/login" className={buttonClass('secondary', 'md')}>
            Sign in
          </Link>
        )}
        {slug && (
          <Link to={tPath(slug)} className={buttonClass('secondary', 'md')}>
            Open the tournament
          </Link>
        )}
      </div>
    </div>
  );
};

export default LandingPage;
