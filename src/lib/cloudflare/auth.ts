/** Worker auth calls (cookie session). Used by AuthContext when VITE_BACKEND=cloudflare. */
import type { SessionPayload, SignupInput } from '@/types/tenancy';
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

export const workerAuth = {
  /** GET /api/auth/me: the session payload (signed out: `user` and `profile` null, `config` always set). */
  me: () => get<SessionPayload>('/api/auth/me'),
  login: (email: string, password: string) =>
    sessionChange(() => post<SessionPayload>('/api/auth/login', { email, password })),
  /** Organiser sign-up (201 + session cookie). Errors: bad_request, turnstile_failed, signup_closed, email_taken, rate_limited, signup_unavailable. */
  signup: (input: SignupInput) => sessionChange(() => post<SessionPayload>('/api/auth/signup', input)),
  logout: () => sessionChange(() => post<{ success: boolean }>('/api/auth/logout')),
  /** Captain invite link: the token from /invite#<token>; sets the session cookie. `redirect` is where to go next. */
  invite: (token: string) => sessionChange(() => post<SessionPayload & { redirect: string }>('/api/auth/invite', { token })),
  changePassword: (current_password: string, new_password: string) =>
    post<{ success: boolean }>('/api/auth/password', { current_password, new_password }),
};
