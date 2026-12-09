import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { BACKEND } from '@/lib/backend';
import { workerAuth } from '@/lib/cloudflare/auth';
import { buttonClass } from '@/components/ui/Button';
import { tPath } from '@/lib/tournament/paths';
import { inviteRedirect, parseInviteFragment, type InviteDestination } from '@/lib/inviteDestination';

/**
 * /invite#<token>: captain sign-in with a private invite link. The token lives in the URL
 * fragment, so it is never sent to the server in the page request, never logged and never
 * leaks in a Referer. This page takes it, removes it from the address bar and history at
 * once, POSTs it to /api/auth/invite (which sets the session cookie), then replaces itself
 * with the page the server names in `redirect` (the captain's squad in their tournament, or the
 * bidding console while its auction is live), else their squad, else `/` (full load, so the app
 * boots with the new session). A link the organiser pointed at a captain screen
 * (`#<token>&to=lineup`, src/lib/inviteDestination.ts) opens that screen instead.
 */
export const InvitePage: React.FC = () => {
  // Read the fragment once (StrictMode runs effects twice; the first run clears it).
  const token = useRef<string | null>(null);
  const to = useRef<InviteDestination>('auto');
  if (token.current === null) {
    const parsed = parseInviteFragment(window.location.hash);
    token.current = parsed.token;
    to.current = parsed.to;
  }
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
    if (started.current) return;
    started.current = true;
    const t = token.current;
    if (BACKEND !== 'cloudflare') {
      setError('Invite links work on the live tournament site only.');
      return;
    }
    if (!t) {
      setError('This invite link is incomplete. Open the whole link from your message, or ask the organiser to send it again.');
      return;
    }
    workerAuth
      .invite(t)
      .then(res => {
        const slug = res.captainTournament?.slug;
        window.location.replace(inviteRedirect(res.redirect || (slug ? tPath(slug, '/captain/squad') : '/'), to.current));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
      <div className="tf-panel w-full max-w-sm p-6 text-center space-y-3" data-testid="invite-page">
        {error ? (
          <>
            <AlertCircle className="w-8 h-8 text-bad mx-auto" />
            <h1 className="tf-display text-xl">Can't sign you in</h1>
            <p className="text-sm text-muted" role="alert" data-testid="invite-error">{error}</p>
            <Link to="/" className={buttonClass('secondary', 'sm')}>Go to the home page</Link>
          </>
        ) : (
          <>
            <div className="w-10 h-10 rounded-full border-4 border-line border-t-accent animate-spin mx-auto" />
            <h1 className="tf-display text-xl">Signing you in…</h1>
            <p className="text-xs text-muted">Opening your page.</p>
          </>
        )}
      </div>
    </div>
  );
};

export default InvitePage;
