import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Shield, Trophy, Eye } from 'lucide-react';
import { useAuth } from './AuthContext';
import { Panel } from '@/components/ui/Panel';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { Loader } from '@/components/ui/Loader';
import { BACKEND } from '@/lib/backend';
import { PUBLIC_DEMO } from '@/lib/demoFlags';

export const LoginPage: React.FC = () => {
  const { signIn, profile, role, isLoading, isConfigured, isDemoMode, authError, switchDemoRole } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // If user is already logged in, redirect to their dashboard
  useEffect(() => {
    if (!isLoading && profile) {
      if (role === 'admin') navigate('/admin', { replace: true });
      else if (role === 'captain') navigate('/captain', { replace: true });
    }
  }, [isLoading, profile, role, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    setLoading(true);
    setError(null);

    const { error: signInError } = await signIn(email, password);
    setLoading(false);

    if (signInError) {
      setError(signInError.message || 'Sign in failed. Check your credentials and try again.');
      return;
    }
    // Navigation handled by the useEffect above once profile loads
  };

  // Demo mode quick buttons (only rendered when DEMO_ACTIVE)
  const handleQuickDemo = (demoRole: 'admin' | 'captain' | 'spectator') => {
    switchDemoRole(demoRole);
    if (demoRole === 'admin') navigate('/admin');
    else if (demoRole === 'captain') navigate('/captain');
    else navigate('/');
  };

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader label="Checking session" />
      </div>
    );
  }

  const shownError = error || authError;

  return (
    <Stagger className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-start py-4 lg:py-12">
      <Reveal className="lg:col-span-6 lg:pr-10">
        <p className="tf-label mb-4">Admins and captains</p>
        <h1 className="tf-display text-[48px] sm:text-[72px]">Sign in</h1>
        <p className="mt-5 max-w-md text-sm sm:text-base text-muted leading-relaxed">
          Admins run the tournament and the auction floor. Captains bid for players and manage their squad.
          Spectators do not need an account.
        </p>
      </Reveal>

      <div className="lg:col-span-6 flex flex-col gap-5 w-full max-w-[480px] lg:ml-auto">
        {!isConfigured && !isDemoMode && (
          <Reveal>
            <Panel slab="var(--warn)" title="Supabase not configured">
              <p className="text-sm text-muted leading-relaxed">
                Set <code className="font-mono text-ink">VITE_SUPABASE_URL</code> and{' '}
                <code className="font-mono text-ink">VITE_SUPABASE_ANON_KEY</code> in your{' '}
                <code className="font-mono text-ink">.env.local</code> file, then restart the dev server.
              </p>
            </Panel>
          </Reveal>
        )}

        {isDemoMode && (
          <Reveal>
            <Panel slab="var(--warn)" title="Demo mode" actions={<span>Pick a role</span>}>
              <div className="grid grid-cols-3 gap-2">
                <button type="button" onClick={() => handleQuickDemo('admin')} className="tf-btn !h-auto py-3 flex-col !gap-1.5">
                  <Shield />
                  Admin
                </button>
                <button type="button" onClick={() => handleQuickDemo('captain')} className="tf-btn !h-auto py-3 flex-col !gap-1.5">
                  <Trophy />
                  Captain
                </button>
                <button type="button" onClick={() => handleQuickDemo('spectator')} className="tf-btn tf-btn-quiet !h-auto py-3 flex-col !gap-1.5">
                  <Eye />
                  Spectator
                </button>
              </div>
              <p className="mt-3 text-xs text-muted leading-relaxed">
                {PUBLIC_DEMO ? (
                  'This is a demo: everything runs in your browser and resets when you like. Try each role.'
                ) : (
                  <>
                    Shown only because <code className="font-mono text-ink">VITE_DEMO_MODE=true</code> is set in your local
                    .env. It never appears in production builds.
                  </>
                )}
              </p>
            </Panel>
          </Reveal>
        )}

        <Reveal>
          <Panel title="Account">
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {shownError && (
                <p role="alert" className="text-sm text-bad border-l-4 border-bad pl-3 py-1">
                  {shownError}
                </p>
              )}

              <label className="flex flex-col gap-1.5">
                <span className="tf-label">Email</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="you@club.com"
                  className="tf-input"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="tf-label">Password</span>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="tf-input"
                />
              </label>

              <button type="submit" disabled={loading || !isConfigured} className="tf-btn tf-btn-primary tf-btn-lg w-full mt-1">
                {loading ? (
                  <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden />
                ) : (
                  <>
                    Sign in <ArrowRight />
                  </>
                )}
              </button>
              <p className="text-xs text-muted text-center">
                {BACKEND === 'cloudflare'
                  ? 'Captains: open the private invite link the organiser sent you (no password needed).'
                  : 'Need an account? Ask your tournament admin.'}
              </p>
            </form>
          </Panel>
        </Reveal>
      </div>
    </Stagger>
  );
};
