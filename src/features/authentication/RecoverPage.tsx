import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { BACKEND } from '@/lib/backend';
import { workerAuth } from '@/lib/cloudflare/auth';
import { buttonClass } from '@/components/ui/Button';
import { errorCode } from './AuthParts';

function problem(e: unknown): string {
  switch (errorCode(e)) {
    case 'recovery_expired':
      return 'This recovery link has expired (they last 15 minutes). Ask the platform admin for a new one.';
    case 'account_disabled':
      return 'This account has been disabled.';
    case 'rate_limited':
      return 'Too many recovery attempts. Try again in an hour.';
    default:
      return 'This recovery link is not valid or was already used (each link works once). Ask the platform admin for a new one.';
  }
}

/**
 * /recover#<token>: the break-glass recovery link (docs/PLATFORM_ADMIN.md). Minted only with
 * database access (`node scripts/cf-platform.ts recovery-link <email>`); single use, 15 minutes.
 * Like /invite, the token stays in the fragment (never in a request line, log or Referer): it is
 * removed from the address bar at once, POSTed to /api/auth/recover, then the page replaces itself
 * with /account (full load, so the app boots with the new session), where the organiser connects
 * a Google account.
 */
export const RecoverPage: React.FC = () => {
  const token = useRef<string | null>(null);
  if (token.current === null) {
    const raw = window.location.hash.replace(/^#/, '').trim();
    try {
      token.current = decodeURIComponent(raw);
    } catch {
      token.current = raw;
    }
  }
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
    if (started.current) return; // StrictMode runs effects twice
    started.current = true;
    const t = token.current;
    if (BACKEND !== 'cloudflare') {
      setError('Recovery links work on the live site only.');
      return;
    }
    if (!t) {
      setError('This recovery link is incomplete. Open the whole link you were sent.');
      return;
    }
    workerAuth
      .recover(t)
      .then(res => window.location.replace(res.redirect || '/account'))
      .catch((e: unknown) => setError(problem(e)));
  }, []);

  return (
    <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
      <div className="tf-panel w-full max-w-sm p-6 text-center space-y-3" data-testid="recover-page">
        {error ? (
          <>
            <AlertCircle className="w-8 h-8 text-bad mx-auto" />
            <h1 className="tf-display text-xl">Can't sign you in</h1>
            <p className="text-sm text-muted" role="alert" data-testid="recover-error">
              {error}
            </p>
            <Link to="/login" className={buttonClass('secondary', 'sm')}>
              Go to sign-in
            </Link>
          </>
        ) : (
          <>
            <div className="w-10 h-10 rounded-full border-4 border-line border-t-accent animate-spin mx-auto" />
            <h1 className="tf-display text-xl">Signing you in…</h1>
            <p className="text-xs text-muted">One-time recovery link. Next: connect your Google account.</p>
          </>
        )}
      </div>
    </div>
  );
};

export default RecoverPage;
