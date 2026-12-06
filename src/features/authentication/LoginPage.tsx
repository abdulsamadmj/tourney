import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Shield, ShieldHalf, Trophy, Eye } from 'lucide-react';
import { useAuth, type DemoRole } from './AuthContext';
import { Panel } from '@/components/ui/Panel';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { Loader } from '@/components/ui/Loader';
import { BACKEND } from '@/lib/backend';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { tPath } from '@/lib/tournament/paths';
import { Field, FormError, PasswordInput, Spinner, fromPath, readJoinToken } from './AuthParts';
import { GoogleButton, GoogleCallbackNotice, useCallbackError } from './GoogleButton';

/**
 * `/login` and `/signup` (the same page; `mode` only changes the heading): organisers continue
 * with Google, the only sign-in and sign-up method. A first Google sign-in creates the account when
 * the platform sign-up mode allows it (the Worker decides) and lands on /new. When Google is switched
 * off there is no fallback: the page says sign-in is unavailable. Captains use their invite link.
 * Demo builds show the role buttons; the legacy Supabase backend keeps its own email form.
 */
export const LoginPage: React.FC<{ mode?: 'signin' | 'signup' }> = ({ mode = 'signin' }) => {
  const {
    signIn,
    profile,
    role,
    memberships,
    captainTournament,
    refereeTournaments,
    config,
    isLoading,
    isConfigured,
    isDemoMode,
    authError,
    switchDemoRole,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = fromPath(location.state);
  const callbackError = useCallbackError();
  // A pending co-admin invite: after Google, come back to /join (which accepts it). The token also
  // lets a new account be created when sign-up is by invitation.
  const joinToken = readJoinToken();
  const googleNext = from ?? (joinToken ? '/join' : undefined);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Signed in (already, or just now): state.from; else a captain -> their auction console;
  // an organiser with exactly one tournament -> its admin; otherwise the dashboard.
  useEffect(() => {
    if (isLoading || !profile) return;
    if (role === 'captain' && !captainTournament && refereeTournaments.length) {
      // A referee account: the referee console.
      navigate(from ?? tPath(refereeTournaments[0].slug, '/referee'), { replace: true });
    } else if (role === 'captain') {
      navigate(from ?? (captainTournament ? tPath(captainTournament.slug, '/captain/auction') : '/'), { replace: true });
    } else if (role === 'admin') {
      navigate(from ?? (memberships.length === 1 ? tPath(memberships[0].slug, '/admin') : '/dashboard'), { replace: true });
    }
  }, [isLoading, profile, role, captainTournament, refereeTournaments, memberships, from, navigate]);

  /** Legacy Supabase backend only: its own email + password sign-in. */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setLoading(true);
    setError(null);
    const { error: signInError } = await signIn(email.trim(), password);
    setLoading(false);
    if (signInError) {
      setError(signInError.message || 'Sign in failed. Check your email and password and try again.');
    }
    // Navigation: the effect above, once the profile loads.
  };

  // Demo role buttons (only rendered in demo mode). Admin and captain land through the effect
  // above once the profile changes; a spectator has no profile, so go to the tournament here.
  const handleQuickDemo = (demoRole: DemoRole) => {
    switchDemoRole(demoRole);
    if (demoRole === 'spectator') {
      const slug = config.default_tournament_slug;
      navigate(slug ? tPath(slug) : '/');
    }
  };

  // Four roles in one row, also at 360 px: compact type on phones so the panel stays one row high.
  const roleBtn = 'tf-btn !h-auto min-w-0 !px-1 py-2.5 sm:py-3 flex-col !gap-1 sm:!gap-1.5 !text-[10.5px] sm:!text-[12.5px] !tracking-[0.04em] sm:!tracking-[0.07em]';

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader label="Checking session" />
      </div>
    );
  }

  const shownError = error || authError;
  const live = BACKEND === 'cloudflare';
  const legacyForm = BACKEND === 'supabase' && isConfigured && !isDemoMode;
  const signupNote =
    config.signup === 'open'
      ? 'New here? Continuing with Google creates your organiser account.'
      : config.signup === 'invite' && !joinToken
        ? 'New accounts need a co-admin invite link for now. Existing organisers sign in as usual.'
        : config.signup === 'invite'
          ? 'Your co-admin invite lets you create an account with Google.'
          : 'New sign-ups are closed for now. Existing organisers sign in as usual.';

  return (
    <Stagger className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-6 items-start py-0 sm:py-4 lg:py-14">
      <Reveal className="lg:col-span-6 lg:pr-10">
        <p className="tf-label mb-3 sm:mb-4">Organisers</p>
        <h1 className="tf-display text-[44px] sm:text-[72px]" data-testid={mode === 'signup' ? 'signup-page' : 'login-page'}>
          {mode === 'signup' ? 'Create an account' : 'Sign in'}
        </h1>
        <p className={`mt-3 sm:mt-5 max-w-md text-sm sm:text-base text-muted leading-relaxed ${isDemoMode || callbackError ? 'hidden sm:block' : ''}`}>
          {live
            ? 'Tourney uses Google to sign in: no password to remember. Captains use their invite link. Spectators do not need an account.'
            : 'Organisers sign in here. Captains use their invite link. Spectators do not need an account.'}
        </p>
      </Reveal>

      <div className="lg:col-span-6 flex flex-col gap-5 w-full max-w-[460px] lg:ml-auto">
        {!isConfigured && !isDemoMode && BACKEND === 'supabase' && (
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
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                <button type="button" onClick={() => handleQuickDemo('admin')} className={roleBtn} data-testid="demo-role-admin">
                  <Shield />
                  Admin
                </button>
                <button type="button" onClick={() => handleQuickDemo('coadmin')} className={roleBtn} data-testid="demo-role-coadmin">
                  <ShieldHalf />
                  Co-admin
                </button>
                <button type="button" onClick={() => handleQuickDemo('captain')} className={roleBtn} data-testid="demo-role-captain">
                  <Trophy />
                  Captain
                </button>
                <button type="button" onClick={() => handleQuickDemo('spectator')} className={`${roleBtn} tf-btn-quiet`} data-testid="demo-role-spectator">
                  <Eye />
                  Spectator
                </button>
              </div>
              <p className="mt-3 text-xs text-muted leading-relaxed hidden sm:block">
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

        {live && (
          <Reveal>
            {config.google ? (
              <Panel title="Account">
                <div className="flex flex-col gap-4" data-testid="login-panel">
                  {callbackError && <GoogleCallbackNotice code={callbackError} />}
                  {authError && <FormError testId="login-error">{authError}</FormError>}
                  <GoogleButton mode={mode} next={googleNext} inviteToken={joinToken ?? undefined} />
                  <p className="text-sm text-muted leading-relaxed" data-testid="login-google-note">
                    Tourney uses Google to sign in. {signupNote}
                  </p>
                  <p className="text-xs text-muted">Captains: open the private invite link the organiser sent you (no account needed).</p>
                </div>
              </Panel>
            ) : (
              <Panel title="Sign-in" slab="var(--warn)">
                <div className="flex flex-col gap-3" data-testid="signin-unavailable">
                  {callbackError && <GoogleCallbackNotice code={callbackError} />}
                  <p className="text-base text-ink font-semibold">Sign-in is temporarily unavailable.</p>
                  <p className="text-sm text-muted leading-relaxed">
                    Tourney uses Google to sign in, and it is switched off right now. Try again later. Live tournament pages and
                    captain invite links keep working.
                  </p>
                </div>
              </Panel>
            )}
          </Reveal>
        )}

        {legacyForm && (
          <Reveal>
            <Panel title="Account">
              <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                {shownError && <FormError testId="login-error">{shownError}</FormError>}
                <Field label="Email">
                  {a11y => (
                    <input
                      {...a11y}
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="you@club.com"
                      className="tf-input"
                      data-testid="login-email"
                    />
                  )}
                </Field>
                <Field label="Password">
                  {a11y => (
                    <PasswordInput
                      {...a11y}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      data-testid="login-password"
                    />
                  )}
                </Field>
                <button
                  type="submit"
                  disabled={loading}
                  aria-busy={loading || undefined}
                  className="tf-btn tf-btn-primary tf-btn-lg w-full mt-1"
                  data-testid="login-submit"
                >
                  {loading ? (
                    <Spinner />
                  ) : (
                    <>
                      Sign in <ArrowRight />
                    </>
                  )}
                </button>
                <p className="text-xs text-muted text-center">Need an account? Ask your tournament admin.</p>
              </form>
            </Panel>
          </Reveal>
        )}
      </div>
    </Stagger>
  );
};
