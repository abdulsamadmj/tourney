/** Worker auth calls (cookie session). Used by AuthContext when VITE_BACKEND=cloudflare. */
import type { GoogleStartInput, GoogleStartResult, RecoverResult, SessionPayload } from '@/types/tenancy';
import { get, post } from './api';
import { clearTournamentViewers } from './dataService';

/** @deprecated Use SessionPayload (src/types/tenancy.ts). Kept as an alias for existing imports. */
export type WorkerSession = SessionPayload;

/** The session changes: drop cached per-tournament viewer roles before and after the call. */
async function sessionChange<T>(call: () => Promise<T>): Promise<T> {
  clearTournamentViewers();
  try {
    return await call();
  } finally {
    clearTournamentViewers();
  }
}

/**
 * Organisers sign in with Google only (googleStart, then the browser follows the redirects);
 * captains with invite links; a locked-out organiser with a one-time recovery link.
 */
export const workerAuth = {
  /** GET /api/auth/me: the session payload (signed out: `user` and `profile` null, `config` always set). */
  me: () => get<SessionPayload>('/api/auth/me'),
  logout: () => sessionChange(() => post<{ success: boolean }>('/api/auth/logout')),
  /** Captain invite link: the token from /invite#<token>; sets the session cookie. `redirect` is where to go next. */
  invite: (token: string) => sessionChange(() => post<SessionPayload & { redirect: string }>('/api/auth/invite', { token })),
  /**
   * Break-glass recovery link: the token from /recover#<token> (single use, 15 minutes). Signs the
   * organiser in; `redirect` is /account. Errors: recovery_invalid, recovery_expired,
   * account_disabled, rate_limited.
   */
  recover: (token: string) => sessionChange(() => post<RecoverResult>('/api/auth/recover', { token })),
  /**
   * POST /api/auth/google/start -> the Google consent URL (the state cookie is set on the response).
   * The caller then navigates there with a full-page `window.location.assign(url)`.
   * Errors: google_off (404), rate_limited, forbidden (link needs an organiser session).
   */
  googleStart: (input: GoogleStartInput) => post<GoogleStartResult>('/api/auth/google/start', input),
};
