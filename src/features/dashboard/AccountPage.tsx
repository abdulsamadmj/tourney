import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { NarrowPage } from '@/features/authentication/AuthParts';
import { GoogleButton, GoogleCallbackNotice, useCallbackError } from '@/features/authentication/GoogleButton';
import { Panel } from '@/components/ui/Panel';
import { buttonClass } from '@/components/ui/Button';
import { BACKEND } from '@/lib/backend';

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
 * `/account`: name and email (read only), the Google account this organiser signs in with (address
 * and picture) and sign out. Google is the only sign-in method, so there is no "disconnect"; "Use a
 * different Google account" replaces it (also the way back in after a recovery link). Platform
 * admins also get a link to the console.
 */
export const AccountPage: React.FC = () => {
  const { user, profile, signOut, config, googleLinked, googleAccount, isPlatformAdmin } = useAuth();
  const navigate = useNavigate();
  const live = BACKEND === 'cloudflare';
  const callbackError = useCallbackError();
  const [signingOut, setSigningOut] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  const email = (user as { email?: string | null } | null)?.email ?? profile?.email ?? null;
  const googleEmail = googleAccount?.email ?? null;
  const picture = googleAccount?.image && !imageFailed ? googleAccount.image : null;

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

      <Panel title="Sign-in">
        {live ? (
          <div className="flex flex-col gap-4" data-testid="account-google">
            {callbackError && <GoogleCallbackNotice code={callbackError} testId="account-google-error" />}
            <div className="flex items-center gap-3 min-w-0">
              {picture ? (
                <img
                  src={picture}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setImageFailed(true)}
                  className="w-10 h-10 rounded-full object-cover border border-line shrink-0"
                  data-testid="account-google-avatar"
                />
              ) : (
                <span className="w-10 h-10 rounded-full bg-surface-2 border border-line flex items-center justify-center shrink-0" aria-hidden>
                  <GoogleMark />
                </span>
              )}
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <GoogleMark /> Google
                </p>
                <p className="mt-0.5 text-xs text-muted leading-snug [overflow-wrap:anywhere]" data-testid="account-google-status">
                  {googleLinked
                    ? googleEmail
                      ? `You sign in with ${googleEmail}.`
                      : 'Connected. Its address shows here after your next Google sign-in.'
                    : 'No Google account is connected yet. Connect one now: it is the only way to sign in.'}
                </p>
              </div>
            </div>
            {config.google ? (
              <div className="flex flex-col gap-2 items-start">
                <GoogleButton
                  mode="link"
                  next="/account"
                  className="!w-auto !h-9"
                  testId="account-google-connect"
                  label={googleLinked ? 'Use a different Google account' : 'Connect Google'}
                />
                <p className="text-xs text-muted leading-snug">
                  Tourney uses Google to sign in, so there is no password and no "disconnect".
                  {googleLinked ? ' Switching replaces the Google account above.' : ''}
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted leading-snug" data-testid="account-google-off">
                Google sign-in is switched off on this site right now, so the Google account cannot be changed.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted leading-relaxed">
            Sign-in methods belong to the live site. The demo has no accounts, so there is nothing to change here.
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
