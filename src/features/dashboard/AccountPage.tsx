import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { Field, FormError, NarrowPage, PasswordInput, Spinner, errorCode, errorMessage, isNotAvailable } from '@/features/authentication/AuthParts';
import { GoogleButton, GoogleCallbackNotice, useCallbackError } from '@/features/authentication/GoogleButton';
import { Panel } from '@/components/ui/Panel';
import { buttonClass } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { workerAuth } from '@/lib/cloudflare/auth';
import { BACKEND } from '@/lib/backend';

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 256;

type PwField = 'current' | 'next' | 'confirm';

/** Google "G" in the row heading (same mark as the button, smaller). */
const GoogleMark: React.FC = () => (
  <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden focusable="false" className="shrink-0">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

/**
 * `/account` (docs/design/MULTI_TENANT.md section 4.4, "Account"; AUTH_PLATFORM_PLAN.md 4.1): name and
 * email (read only), sign-in methods (password: change, or set the first one; Google: connect or
 * disconnect), sign out. Platform admins also get a link to the console.
 */
export const AccountPage: React.FC = () => {
  const { user, profile, signOut, refresh, config, hasPassword, googleLinked, isPlatformAdmin } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const live = BACKEND === 'cloudflare';
  const mustChange = Boolean((user as { must_change_password?: boolean } | null)?.must_change_password);
  const callbackError = useCallbackError();
  // Google is offered, or already connected (the platform may have switched it off since).
  const showGoogle = live && (config.google || googleLinked);
  // A Google-only account has no password yet: the form sets the first one.
  const firstPassword = live && !hasPassword;
  const [unlinking, setUnlinking] = useState(false);
  // With Google shown, the password is a row that opens its form (keeps the page short on phones).
  const [pwOpen, setPwOpen] = useState(mustChange);
  const pwFormShown = !showGoogle || pwOpen;

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Partial<Record<PwField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const refs = {
    current: useRef<HTMLInputElement>(null),
    next: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  const email = (user as { email?: string | null } | null)?.email ?? profile?.email ?? null;

  const onChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const found: Partial<Record<PwField, string>> = {};
    if (!current) found.current = 'Enter your current password.';
    if (next.length < MIN_PASSWORD) found.next = `Use at least ${MIN_PASSWORD} characters.`;
    else if (next.length > MAX_PASSWORD) found.next = 'That password is too long.';
    else if (next === current) found.next = 'Pick a password you are not using now.';
    if (!found.next && confirm !== next) found.confirm = 'The two passwords do not match.';
    setErrors(found);
    const first = (['current', 'next', 'confirm'] as const).find(k => found[k]);
    if (first) {
      refs[first].current?.focus();
      return;
    }
    setBusy(true);
    try {
      await workerAuth.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setPwOpen(false);
      toast.success('Password changed', 'Other devices were signed out.');
      if (mustChange) void refresh();
    } catch (err) {
      const code = errorCode(err);
      if (code === 'invalid_credentials') {
        setErrors({ current: 'That is not your current password.' });
        refs.current.current?.focus();
      } else {
        setFormError(errorMessage(err, 'Could not change the password. Try again.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const onSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const found: Partial<Record<PwField, string>> = {};
    if (next.length < MIN_PASSWORD) found.next = `Use at least ${MIN_PASSWORD} characters.`;
    else if (next.length > MAX_PASSWORD) found.next = 'That password is too long.';
    else if (confirm !== next) found.confirm = 'The two passwords do not match.';
    setErrors(found);
    const first = (['next', 'confirm'] as const).find(k => found[k]);
    if (first) {
      refs[first].current?.focus();
      return;
    }
    setBusy(true);
    try {
      await workerAuth.setPassword(next);
      setNext('');
      setConfirm('');
      setPwOpen(false);
      toast.success('Password set', 'You can now sign in with your email and password too.');
      await refresh();
    } catch (err) {
      if (isNotAvailable(err)) toast.info(errorMessage(err, 'Passwords need the live site.'));
      if (errorCode(err) === 'password_already_set') {
        setFormError('This account already has a password. Use "Change password" instead.');
        await refresh();
      } else {
        setFormError(errorMessage(err, 'Could not set the password. Try again.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const onDisconnect = async () => {
    setUnlinking(true);
    try {
      await workerAuth.googleUnlink();
      await refresh();
      toast.success('Google disconnected');
    } catch (err) {
      if (isNotAvailable(err)) toast.info(errorMessage(err, 'Google needs the live site.'));
      else if (errorCode(err) === 'last_sign_in_method') toast.error('Cannot disconnect Google', 'It is your only way to sign in. Set a password first.');
      else toast.error('Could not disconnect Google', errorMessage(err, 'Try again.'));
      await refresh();
    } finally {
      setUnlinking(false);
    }
  };

  const onSignOut = async () => {
    setSigningOut(true);
    await signOut();
    navigate('/', { replace: true });
  };

  return (
    <NarrowPage testId="account-page" className="flex flex-col gap-4 sm:gap-7 sm:pt-4 lg:pt-8">
      <div>
        <div className="flex items-center justify-between gap-3 mb-2 sm:mb-4">
          <Link to="/dashboard" className={buttonClass('quiet', 'sm')}>
            <ArrowLeft /> My tournaments
          </Link>
          {/* Phones: sign out up here, so the page fits one screen (the row at the bottom is sm+). */}
          <button
            type="button"
            onClick={onSignOut}
            disabled={signingOut}
            className={`${buttonClass('quiet', 'sm')} sm:hidden`}
            data-testid="account-signout-top"
          >
            <LogOut /> Sign out
          </button>
        </div>
        <p className="tf-label mb-2 sm:mb-3">Account</p>
        <h1 className="tf-display text-[36px] sm:text-[56px] [overflow-wrap:anywhere]">
          {profile?.display_name || 'Your account'}
        </h1>
      </div>

      <Panel
        title="Profile"
        actions={
          isPlatformAdmin ? (
            <Link to="/platform" className="inline-flex items-center gap-1.5 text-ink hover:underline underline-offset-4" data-testid="account-platform-link">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden /> Platform console
            </Link>
          ) : undefined
        }
      >
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* The name is the page heading; phones skip the repeat. */}
          <div className="min-w-0 hidden sm:block">
            <dt className="tf-label mb-1.5">Name</dt>
            <dd className="text-sm text-ink truncate" data-testid="account-name">
              {profile?.display_name || '-'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="tf-label mb-1.5">Email</dt>
            <dd className="text-sm text-ink truncate" data-testid="account-email">
              {email || '-'}
            </dd>
          </div>
        </dl>
      </Panel>

      <Panel title={showGoogle ? 'Sign-in methods' : 'Password'} slab={mustChange ? 'var(--warn)' : undefined}>
        {live ? (
          <div className="flex flex-col gap-4">
            {callbackError && <GoogleCallbackNotice code={callbackError} testId="account-google-error" />}

            {showGoogle && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="account-google">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                    <GoogleMark /> Google
                  </p>
                  <p className="mt-0.5 text-xs text-muted leading-snug" data-testid="account-google-status">
                    {googleLinked
                      ? hasPassword
                        ? 'Connected. You can sign in with Google.'
                        : 'Connected. Set a password below to be able to disconnect it.'
                      : 'Not connected. Connect it to sign in with one tap.'}
                  </p>
                </div>
                {googleLinked ? (
                  <button
                    type="button"
                    onClick={onDisconnect}
                    disabled={!hasPassword || unlinking}
                    aria-busy={unlinking || undefined}
                    title={hasPassword ? undefined : 'Google is your only way to sign in. Set a password first.'}
                    className="tf-btn tf-btn-sm"
                    data-testid="account-google-disconnect"
                  >
                    {unlinking ? <Spinner /> : 'Disconnect'}
                  </button>
                ) : (
                  <GoogleButton mode="link" next="/account" className="!w-auto !h-9" testId="account-google-connect" />
                )}
              </div>
            )}

            {showGoogle && (
              <>
                <div className="border-t border-line" />
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="account-password">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                      <KeyRound className="w-4 h-4 shrink-0" aria-hidden /> Password
                    </p>
                    <p className="mt-0.5 text-xs text-muted leading-snug">
                      {hasPassword ? 'Set. You can sign in with your email and password.' : 'Not set. You sign in with Google.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPwOpen(o => !o)}
                    aria-expanded={pwOpen}
                    className="tf-btn tf-btn-sm"
                    data-testid="account-password-toggle"
                  >
                    {pwOpen ? 'Cancel' : hasPassword ? 'Change' : 'Set a password'}
                  </button>
                </div>
              </>
            )}

            {!pwFormShown ? null : firstPassword ? (
              <form onSubmit={onSetPassword} noValidate className="flex flex-col gap-3 sm:gap-4" data-testid="account-set-password-form">
                {!showGoogle && (
                  <p className="text-sm text-muted leading-relaxed">
                    You sign in with Google. Set a password to also sign in with your email.
                  </p>
                )}
                {formError && <FormError testId="account-error">{formError}</FormError>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <Field label="New password" error={errors.next} hint={`At least ${MIN_PASSWORD} characters.`}>
                    {a11y => (
                      <PasswordInput
                        {...a11y}
                        ref={refs.next}
                        autoComplete="new-password"
                        value={next}
                        onChange={e => setNext(e.target.value)}
                        data-testid="account-new"
                      />
                    )}
                  </Field>
                  <Field label="Repeat new password" error={errors.confirm}>
                    {a11y => (
                      <PasswordInput
                        {...a11y}
                        ref={refs.confirm}
                        autoComplete="new-password"
                        value={confirm}
                        onChange={e => setConfirm(e.target.value)}
                        data-testid="account-confirm"
                      />
                    )}
                  </Field>
                </div>
                <div>
                  <button type="submit" disabled={busy} aria-busy={busy || undefined} className="tf-btn tf-btn-primary" data-testid="account-set-password">
                    {busy ? <Spinner /> : 'Set a password'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={onChangePassword} noValidate className="flex flex-col gap-3 sm:gap-4" data-testid="account-password-form">
                {mustChange && (
                  <p className="text-sm text-ink leading-relaxed" role="status">
                    You signed in with a temporary password. Choose your own now.
                  </p>
                )}
                {formError && <FormError testId="account-error">{formError}</FormError>}
                <Field label="Current password" error={errors.current}>
                  {a11y => (
                    <PasswordInput
                      {...a11y}
                      ref={refs.current}
                      autoComplete="current-password"
                      value={current}
                      onChange={e => setCurrent(e.target.value)}
                      data-testid="account-current"
                    />
                  )}
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <Field label="New password" error={errors.next} hint={`At least ${MIN_PASSWORD} characters.`}>
                    {a11y => (
                      <PasswordInput
                        {...a11y}
                        ref={refs.next}
                        autoComplete="new-password"
                        value={next}
                        onChange={e => setNext(e.target.value)}
                        data-testid="account-new"
                      />
                    )}
                  </Field>
                  <Field label="Repeat new password" error={errors.confirm}>
                    {a11y => (
                      <PasswordInput
                        {...a11y}
                        ref={refs.confirm}
                        autoComplete="new-password"
                        value={confirm}
                        onChange={e => setConfirm(e.target.value)}
                        data-testid="account-confirm"
                      />
                    )}
                  </Field>
                </div>
                <div>
                  <button
                    type="submit"
                    disabled={busy}
                    aria-busy={busy || undefined}
                    className="tf-btn tf-btn-primary"
                    data-testid="account-change-password"
                  >
                    {busy ? <Spinner /> : 'Change password'}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted leading-relaxed">
            Passwords belong to the live site. The demo has no accounts, so there is nothing to change here.
          </p>
        )}
      </Panel>

      <div className="hidden sm:flex items-center justify-between gap-3 border-t border-line pt-5">
        <span className="text-sm text-muted">Done here?</span>
        <button
          type="button"
          onClick={onSignOut}
          disabled={signingOut}
          className={buttonClass('secondary', 'md')}
          data-testid="account-signout"
        >
          <LogOut /> Sign out
        </button>
      </div>
    </NarrowPage>
  );
};

export default AccountPage;
