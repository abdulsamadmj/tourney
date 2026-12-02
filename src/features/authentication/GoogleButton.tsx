import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { Spinner, errorCode, errorMessage } from './AuthParts';
import { useToast } from '@/components/ui/Toast';
import { workerAuth } from '@/lib/cloudflare/auth';
import { BACKEND } from '@/lib/backend';

export interface GoogleButtonProps {
  /**
   * `signin` and `signup` both start the same "continue" flow (the Worker signs the person in, or
   * creates the account when sign-up is allowed); `link` connects Google to the signed-in account.
   */
  mode?: 'signin' | 'signup' | 'link';
  /** Same-site path to land on after Google (the Worker defaults to /dashboard, /account for link). */
  next?: string;
  /** Pending co-admin invite token (sign-up mode `invite`). */
  inviteToken?: string;
  className?: string;
  testId?: string;
}

/** Google's multicolour "G" mark (brand guidelines: unaltered, on white), inline so no request leaves the page. */
const GoogleG: React.FC = () => (
  <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden focusable="false" className="shrink-0">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

/**
 * "Continue with Google" (docs/design/AUTH_PLATFORM_PLAN.md 4.1), styled to Google's branding
 * guidelines: white button, thin grey border, "G" mark left of the label, label in Google's wording.
 * Renders nothing unless the Worker offers Google (`config.google`, Cloudflare backend only).
 * A click asks the Worker for the consent URL, then navigates the whole page there.
 */
export const GoogleButton: React.FC<GoogleButtonProps> = ({ mode = 'signin', next, inviteToken, className = '', testId = 'google-button' }) => {
  const { config } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  if (BACKEND !== 'cloudflare' || !config.google) return null;

  const label = mode === 'link' ? 'Connect Google' : 'Continue with Google';

  const onClick = async () => {
    setBusy(true);
    try {
      const { url } = await workerAuth.googleStart({
        intent: mode === 'link' ? 'link' : 'continue',
        ...(next ? { next } : {}),
        ...(inviteToken ? { invite_token: inviteToken } : {}),
      });
      window.location.assign(url);
      // Stay busy: the page is about to leave.
    } catch (e) {
      setBusy(false);
      const code = errorCode(e);
      toast.error(
        'Google sign-in did not start',
        code === 'google_off' ? 'Google sign-in is switched off right now.' : errorMessage(e, 'Try again in a moment.'),
      );
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy || undefined}
      data-testid={testId}
      className={`inline-flex items-center justify-center gap-3 w-full h-12 px-4 rounded-[var(--radius-sm)] border border-[#747775] bg-white text-[#1f1f1f] text-sm font-medium font-[Roboto,Arial,sans-serif] cursor-pointer select-none transition-colors hover:bg-[#f2f2f2] active:bg-[#e8e8e8] disabled:opacity-60 disabled:cursor-wait ${className}`}
    >
      {busy ? <Spinner /> : <GoogleG />}
      <span>{label}</span>
    </button>
  );
};

export default GoogleButton;

/* ------------------------------------------------------------ callback errors */

/**
 * Reads `?error=` once (the Worker's Google callback sends failures to `/login?error=<code>`
 * or `/account?error=<code>`), removes it from the address bar and returns the code.
 * Other query parameters and the router state (`state.from`) are kept.
 */
export function useCallbackError(): string | null {
  const location = useLocation();
  const navigate = useNavigate();
  const [code, setCode] = useState<string | null>(() => new URLSearchParams(location.search).get('error'));
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const found = params.get('error');
    if (found === null) return;
    setCode(found || 'google_failed');
    params.delete('error');
    const rest = params.toString();
    navigate({ pathname: location.pathname, search: rest ? `?${rest}` : '', hash: location.hash }, { replace: true, state: location.state });
  }, [location.search, location.pathname, location.hash, location.state, navigate]);
  return code;
}

/** Plain-language copy for a Google callback error code (AUTH_PLATFORM_PLAN.md 4.1). */
export const GoogleCallbackNotice: React.FC<{
  code: string;
  /** Sign-up is open: `signup_disabled` then offers "Create one". */
  signupOpen?: boolean;
  testId?: string;
}> = ({ code, signupOpen = false, testId = 'google-error' }) => {
  const location = useLocation();
  let body: React.ReactNode;
  switch (code) {
    case 'account_not_linked':
      body = 'You already have an account with this email. Sign in with your password, then connect Google under Account.';
      break;
    case 'signup_disabled':
      body = (
        <>
          No account uses that Google address yet.
          {signupOpen && (
            <>
              {' '}
              <Link to="/signup" state={location.state} className="underline underline-offset-2 text-ink">
                Create one
              </Link>
            </>
          )}
        </>
      );
      break;
    case 'banned':
      body = 'This account has been disabled.';
      break;
    case 'access_denied':
      body = 'Google sign-in was cancelled.';
      break;
    default:
      body = 'Google sign-in did not finish. Try again.';
  }
  return (
    <p role="alert" data-testid={testId} data-code={code} className="text-sm text-bad border-l-4 border-bad pl-3 py-1 leading-snug">
      {body}
    </p>
  );
};

/** A thin "or" rule between the Google button and a form. */
export const OrRule: React.FC = () => (
  <div className="flex items-center gap-3 text-muted" role="separator" aria-label="or">
    <span className="h-px flex-1 bg-line" />
    <span className="tf-label">or</span>
    <span className="h-px flex-1 bg-line" />
  </div>
);
