import React, { useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from './AuthContext';
import { Panel } from '@/components/ui/Panel';
import { Loader } from '@/components/ui/Loader';
import { Turnstile } from '@/components/ui/Turnstile';
import { buttonClass } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { BACKEND } from '@/lib/backend';
import { tPath } from '@/lib/tournament/paths';
import {
  AuthLayout,
  Field,
  FormError,
  PasswordInput,
  Spinner,
  errorCode,
  errorMessage,
  fromPath,
  isNotAvailable,
  readJoinToken,
} from './AuthParts';
import { GoogleButton, OrRule } from './GoogleButton';

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 256;
const MAX_NAME = 80;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldName = 'name' | 'email' | 'password';
type FieldErrors = Partial<Record<FieldName, React.ReactNode>>;

function validate(name: string, email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!name.trim()) errors.name = 'Enter your name.';
  else if (name.trim().length > MAX_NAME) errors.name = `Use at most ${MAX_NAME} characters.`;
  if (!EMAIL_RE.test(email.trim())) errors.email = 'Enter a valid email address.';
  if (password.length < MIN_PASSWORD) errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  else if (password.length > MAX_PASSWORD) errors.password = 'That password is too long.';
  return errors;
}

/**
 * `/signup`: organiser sign-up (docs/design/MULTI_TENANT.md section 4.4). Name, email, password,
 * Turnstile when the platform has a site key. Success -> the create wizard, or back to `/join`
 * when a co-admin invite is pending. Demo: no accounts, a button to the dashboard instead.
 */
export const SignupPage: React.FC = () => {
  const { signUp, signOut, profile, role, config, isLoading, isConfigured, isDemoMode } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [widgetKey, setWidgetKey] = useState(0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  /** Set while our own sign-up navigates, so the "already signed in" redirect does not race it. */
  const submitted = useRef(false);
  const refs = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };

  const joinToken = readJoinToken();
  const next = joinToken ? '/join' : (fromPath(location.state) ?? '/new');
  const siteKey = config.turnstile_site_key;
  const offline = BACKEND !== 'cloudflare';

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader label="Checking session" />
      </div>
    );
  }

  // Demo / Supabase: accounts are not created here.
  if (offline) {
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
  }

  // Already signed in as an organiser: nothing to do here.
  if (profile && role === 'admin' && !submitted.current) return <Navigate to={joinToken ? '/join' : '/dashboard'} replace />;

  const closed = config.signup === 'closed';
  const inviteOnly = config.signup === 'invite' && !joinToken;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const found = validate(name, email, password);
    setErrors(found);
    const first = (['name', 'email', 'password'] as const).find(k => found[k]);
    if (first) {
      refs[first].current?.focus();
      return;
    }
    if (siteKey && !token) {
      setFormError('Complete the bot check above the button first.');
      return;
    }
    setBusy(true);
    submitted.current = true;
    const { error } = await signUp({
      email: email.trim(),
      password,
      display_name: name.trim(),
      ...(token ? { turnstile_token: token } : {}),
      ...(joinToken ? { invite_token: joinToken } : {}),
    });
    setBusy(false);
    if (!error) {
      navigate(next, { replace: true });
      return;
    }
    submitted.current = false;
    // Turnstile tokens are single use: get a fresh one for the next try.
    if (siteKey) {
      setToken(null);
      setWidgetKey(k => k + 1);
    }
    const code = errorCode(error);
    if (isNotAvailable(error)) {
      toast.info(errorMessage(error, 'Sign-up needs the live site.'));
      setFormError(errorMessage(error, 'Sign-up needs the live site.'));
    } else if (code === 'email_taken') {
      setErrors({
        email: (
          <>
            There is already an account with this email.{' '}
            <Link to="/login" state={location.state} className="underline underline-offset-2 text-ink">
              Sign in
            </Link>
          </>
        ),
      });
      refs.email.current?.focus();
    } else if (code === 'turnstile_failed') {
      setFormError('The bot check did not pass. Try it again.');
    } else {
      setFormError(errorMessage(error, 'Sign-up failed. Try again.'));
    }
  };

  return (
    <AuthLayout
      testId="signup-page"
      eyebrow="Organisers"
      title="Create an account"
      lead={
        // Phones with the Google button: the lead goes, so the form fits one screen.
        <span className={config.google ? 'hidden sm:inline' : undefined}>
          {joinToken
            ? 'Create your organiser account, then accept the invite to help run the tournament.'
            : 'Free. Set up your tournament in a couple of minutes, then invite your captains.'}
        </span>
      }
    >
      {profile && role === 'captain' ? (
        <Panel title="Signed in as a captain">
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted leading-relaxed">
              This browser is signed in with a captain invite link. Sign out first to create an organiser account.
            </p>
            <button type="button" className={buttonClass('secondary', 'md')} onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </Panel>
      ) : closed || inviteOnly ? (
        <Panel title="Sign-up" slab="var(--warn)">
          <div className="flex flex-col gap-4" data-testid="signup-closed">
            <p className="text-sm text-muted leading-relaxed">
              {inviteOnly
                ? 'Sign-up is by invitation for now. Open the co-admin link you were sent, or sign in.'
                : 'Sign-up is closed for now. If you already have an account, sign in.'}
            </p>
            <Link to="/login" state={location.state} className={buttonClass('primary', 'lg')}>
              Sign in <ArrowRight />
            </Link>
          </div>
        </Panel>
      ) : (
        <Panel title="New account">
          <form onSubmit={onSubmit} className={`flex flex-col ${config.google ? 'gap-3 sm:gap-4' : 'gap-4'}`} noValidate data-testid="signup-form">
            {formError && <FormError testId="signup-error">{formError}</FormError>}

            {config.google && (
              <>
                {/* No bot check for Google: Google has already checked the person. */}
                <GoogleButton mode="signup" next={joinToken ? '/join' : fromPath(location.state) ?? undefined} inviteToken={joinToken ?? undefined} />
                <OrRule />
              </>
            )}

            <Field label="Your name" error={errors.name}>
              {a11y => (
                <input
                  {...a11y}
                  ref={refs.name}
                  type="text"
                  autoComplete="name"
                  maxLength={MAX_NAME}
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Alex Morgan"
                  className="tf-input"
                  data-testid="signup-name"
                />
              )}
            </Field>

            <Field label="Email" error={errors.email}>
              {a11y => (
                <input
                  {...a11y}
                  ref={refs.email}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="you@club.com"
                  className="tf-input"
                  data-testid="signup-email"
                />
              )}
            </Field>

            <Field label="Password" error={errors.password} hint={`At least ${MIN_PASSWORD} characters.`}>
              {a11y => (
                <PasswordInput
                  {...a11y}
                  ref={refs.password}
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD}
                  maxLength={MAX_PASSWORD}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  data-testid="signup-password"
                />
              )}
            </Field>

            <Turnstile key={widgetKey} siteKey={siteKey} action="signup" onToken={setToken} />

            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="tf-btn tf-btn-primary tf-btn-lg w-full mt-1"
              data-testid="signup-submit"
            >
              {busy ? (
                <Spinner />
              ) : (
                <>
                  Create account <ArrowRight />
                </>
              )}
            </button>
            <p className="text-sm text-muted text-center">
              Have an account?{' '}
              <Link to="/login" state={location.state} className="text-ink font-semibold underline underline-offset-4">
                Sign in
              </Link>
            </p>
          </form>
        </Panel>
      )}
    </AuthLayout>
  );
};

export default SignupPage;
