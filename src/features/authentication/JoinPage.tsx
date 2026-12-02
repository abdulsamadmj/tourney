import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check } from 'lucide-react';
import { useAuth } from './AuthContext';
import { dataService } from '@/lib/supabase/dataService';
import { Panel } from '@/components/ui/Panel';
import { Loader } from '@/components/ui/Loader';
import { buttonClass } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { tPath } from '@/lib/tournament/paths';
import type { MemberInvitePreview } from '@/types/tenancy';
import {
  NarrowPage,
  Spinner,
  clearJoinToken,
  errorCode,
  errorMessage,
  isNotAvailable,
  readJoinToken,
  writeJoinToken,
} from './AuthParts';
import { GoogleButton } from './GoogleButton';

/** Invite problems that will not go away on a retry: forget the stored token. */
const FINAL_CODES = new Set(['invite_invalid', 'invite_expired', 'invite_revoked', 'invite_used']);

function inviteProblem(e: unknown): string {
  switch (errorCode(e)) {
    case 'invite_invalid':
      return 'This invite link is not valid. Ask the organiser to send a new one.';
    case 'invite_expired':
      return 'This invite link has expired. Ask the organiser to send a new one.';
    case 'invite_revoked':
      return 'The organiser withdrew this invite. Ask them for a new link if you still need one.';
    case 'invite_used':
      return 'This invite link has already been used. Ask the organiser for a new one.';
    case 'captain_account':
      return 'You are signed in with a captain link. Sign out, then sign in with an organiser account.';
    case 'quota_members':
      return errorMessage(e, 'This tournament already has as many co-admins as it can.');
    default:
      return errorMessage(e, 'Could not open this invite. Try again in a moment.');
  }
}

/** Reads the token once: the fragment (`/join#<token>`), else the one kept for after sign-in. */
function initialToken(): string {
  const raw = window.location.hash.replace(/^#/, '').trim();
  if (raw) {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return readJoinToken() ?? '';
}

type Preview = { state: 'loading' } | { state: 'ready'; invite: MemberInvitePreview } | { state: 'error'; message: string };

/**
 * `/join#<token>`: accept a co-admin invite (docs/design/MULTI_TENANT.md section 4.4, "Join").
 * Keeps the token in sessionStorage and clears the fragment, so signing in or signing up can
 * come back here. Organiser session: Accept. Signed out: create an account or sign in.
 * Captain session: sign out first.
 */
export const JoinPage: React.FC = () => {
  const { profile, role, user, config, isLoading, refresh, signOut } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const token = useRef<string | null>(null);
  if (token.current === null) token.current = initialToken();
  const started = useRef(false);

  const [preview, setPreview] = useState<Preview>({ state: 'loading' });
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  useEffect(() => {
    // Take the secret out of the address bar and history at once.
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
    if (started.current) return; // StrictMode runs effects twice
    started.current = true;
    const t = token.current;
    if (!t) {
      setPreview({
        state: 'error',
        message: 'This invite link is incomplete. Open the whole link from your message, or ask the organiser to send it again.',
      });
      return;
    }
    writeJoinToken(t);
    dataService
      .previewMemberInvite(t)
      .then(invite => setPreview({ state: 'ready', invite }))
      .catch((e: unknown) => {
        // The page itself shows the problem (no toast on top of it).
        if (isNotAvailable(e)) {
          clearJoinToken();
        } else if (FINAL_CODES.has(errorCode(e) ?? '')) {
          clearJoinToken();
        }
        setPreview({
          state: 'error',
          message: isNotAvailable(e) ? errorMessage(e, 'Co-admins need the live site.') : inviteProblem(e),
        });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = async () => {
    const t = token.current;
    if (!t) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const res = await dataService.acceptMemberInvite(t);
      clearJoinToken();
      await refresh();
      toast.success(`You now help run ${res.tournament.name}`);
      navigate(tPath(res.tournament.slug, '/admin'), { replace: true });
    } catch (e) {
      if (isNotAvailable(e)) toast.info(errorMessage(e, 'Co-admins need the live site.'));
      if (FINAL_CODES.has(errorCode(e) ?? '')) clearJoinToken();
      setAcceptError(inviteProblem(e));
      setAccepting(false);
    }
  };

  if (preview.state === 'loading') {
    return (
      <NarrowPage testId="join-page" className="py-24 flex justify-center">
        <Loader label="Opening invite" />
      </NarrowPage>
    );
  }

  if (preview.state === 'error') {
    return (
      <NarrowPage testId="join-page" className="max-w-[480px] py-6 sm:py-16">
        <Panel>
          <div className="flex flex-col items-start gap-4 p-1 sm:p-2">
            <AlertCircle className="w-7 h-7 text-bad" aria-hidden />
            <h1 className="tf-display text-[32px] sm:text-[40px]">Can't open this invite</h1>
            <p className="text-sm text-muted leading-relaxed" role="alert" data-testid="join-error">
              {preview.message}
            </p>
            <Link to="/" className={buttonClass('secondary', 'md')}>
              Go to the home page
            </Link>
          </div>
        </Panel>
      </NarrowPage>
    );
  }

  const { invite } = preview;
  const t = invite.tournament;
  const signedIn = Boolean(profile);
  const email = (user as { email?: string | null } | null)?.email ?? profile?.email ?? null;
  const backHere = { from: '/join' };

  let action: React.ReactNode;
  if (isLoading) {
    action = <Loader label="Checking session" className="items-start" />;
  } else if (signedIn && role === 'admin') {
    action = (
      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={accept}
          disabled={accepting}
          aria-busy={accepting || undefined}
          className="tf-btn tf-btn-primary tf-btn-lg w-full"
          data-testid="join-accept"
        >
          {accepting ? (
            <Spinner />
          ) : (
            <>
              <Check /> Accept invite
            </>
          )}
        </button>
        <p className="text-xs text-muted">
          Signed in as <span className="text-ink">{email ?? profile?.display_name}</span>.{' '}
          <button type="button" onClick={() => signOut()} className="underline underline-offset-2 hover:text-ink">
            Not you? Sign out
          </button>
        </p>
      </div>
    );
  } else if (signedIn) {
    action = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted leading-relaxed">
          This browser is signed in with a captain invite link. Sign out first, then sign in with an organiser account.
        </p>
        <button type="button" onClick={() => signOut()} className={buttonClass('secondary', 'md')}>
          Sign out
        </button>
      </div>
    );
  } else {
    action = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">You need an organiser account to accept.</p>
        {/* Google returns here: /join finds the kept token and shows Accept. */}
        <GoogleButton mode={config.signup !== 'closed' ? 'signup' : 'signin'} next="/join" inviteToken={token.current || undefined} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {config.signup !== 'closed' && (
            <Link to="/signup" state={backHere} className={buttonClass('primary', 'lg')} data-testid="join-signup">
              Create account
            </Link>
          )}
          <Link
            to="/login"
            state={backHere}
            className={buttonClass(config.signup !== 'closed' ? 'secondary' : 'primary', 'lg')}
            data-testid="join-login"
          >
            Sign in <ArrowRight />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <NarrowPage testId="join-page" className="max-w-[520px] py-2 sm:py-14">
      <Panel slab="var(--accent)">
        <div className="flex flex-col gap-5 p-1 sm:p-3">
          <div className="flex items-center gap-3">
            {t.logo_url ? (
              <img src={t.logo_url} alt="" className="w-12 h-12 rounded-full object-cover border border-line" />
            ) : (
              <span
                className="w-12 h-12 rounded-full bg-surface-2 border border-line flex items-center justify-center font-display font-bold text-lg text-ink"
                aria-hidden
              >
                {t.name.trim().charAt(0).toUpperCase() || 'T'}
              </span>
            )}
            <span className="tf-label">Co-admin invite</span>
          </div>
          <div>
            <h1 className="tf-display text-[34px] sm:text-[44px] [overflow-wrap:anywhere]">{t.name}</h1>
            <p className="mt-3 text-sm sm:text-base text-muted leading-relaxed">
              {invite.inviter_name ? (
                <>
                  <span className="text-ink font-semibold">{invite.inviter_name}</span> invited you to help run{' '}
                  <span className="text-ink font-semibold">{t.name}</span>.
                </>
              ) : (
                <>
                  You are invited to help run <span className="text-ink font-semibold">{t.name}</span>.
                </>
              )}{' '}
              Co-admins manage teams, players, captains, the auction and matches.
            </p>
          </div>
          {acceptError && (
            <p role="alert" data-testid="join-error" className="text-sm text-bad border-l-4 border-bad pl-3 py-1">
              {acceptError}
            </p>
          )}
          <div className="border-t border-line pt-5">{action}</div>
        </div>
      </Panel>
    </NarrowPage>
  );
};

export default JoinPage;
