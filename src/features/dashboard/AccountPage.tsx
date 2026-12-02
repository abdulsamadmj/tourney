import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { Field, FormError, NarrowPage, PasswordInput, Spinner, errorCode, errorMessage } from '@/features/authentication/AuthParts';
import { Panel } from '@/components/ui/Panel';
import { buttonClass } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { workerAuth } from '@/lib/cloudflare/auth';
import { BACKEND } from '@/lib/backend';

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 256;

type PwField = 'current' | 'next' | 'confirm';

/**
 * `/account` (docs/design/MULTI_TENANT.md section 4.4, "Account"): name and email (read only),
 * change password (Cloudflare backend), sign out.
 */
export const AccountPage: React.FC = () => {
  const { user, profile, signOut, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const live = BACKEND === 'cloudflare';
  const mustChange = Boolean((user as { must_change_password?: boolean } | null)?.must_change_password);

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

      <Panel title="Profile">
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

      <Panel title="Password" slab={mustChange ? 'var(--warn)' : undefined}>
        {live ? (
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
