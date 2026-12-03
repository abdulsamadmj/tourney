import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from './AuthContext';
import { Panel } from '@/components/ui/Panel';
import { buttonClass } from '@/components/ui/Button';
import { BACKEND } from '@/lib/backend';
import { tPath } from '@/lib/tournament/paths';
import { AuthLayout } from './AuthParts';
import { LoginPage } from './LoginPage';

/**
 * `/signup`: the sign-in page with a sign-up heading (Google-only: a first "Continue with Google"
 * creates the organiser account when the platform sign-up mode allows it, then lands on /new).
 * Demo / Supabase: accounts are not created here.
 */
export const SignupPage: React.FC = () => {
  const { config, isConfigured, isDemoMode } = useAuth();
  if (BACKEND === 'cloudflare') return <LoginPage mode="signup" />;

  const slug = config.default_tournament_slug;
  return (
    <AuthLayout
      testId="signup-page"
      eyebrow="Organisers"
      title="Create an account"
      lead="Sign up to run your own tournament: teams, players, a live auction with your captains, fixtures and standings."
    >
      <Panel title={isDemoMode || !isConfigured ? 'Demo' : 'Accounts'} slab="var(--warn)">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted leading-relaxed">
            {isDemoMode || !isConfigured
              ? 'No account needed in the demo. You are already the organiser: open the dashboard to see your tournaments.'
              : 'Organiser accounts are created on the live site. Ask your tournament admin for access.'}
          </p>
          {isDemoMode ? (
            <Link to="/dashboard" className={buttonClass('primary', 'lg')} data-testid="signup-demo-dashboard">
              Open the dashboard <ArrowRight />
            </Link>
          ) : slug ? (
            <Link to={tPath(slug)} className={buttonClass('primary', 'lg')}>
              Open the tournament <ArrowRight />
            </Link>
          ) : (
            <Link to="/login" className={buttonClass('primary', 'lg')}>
              Sign in <ArrowRight />
            </Link>
          )}
        </div>
      </Panel>
    </AuthLayout>
  );
};

export default SignupPage;
