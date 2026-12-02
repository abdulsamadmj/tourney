/** Worker auth calls (cookie session). Used by AuthContext when VITE_BACKEND=cloudflare. */
import type { SessionPayload, SignupInput } from '@/types/tenancy';
import { get, post } from './api';

/** @deprecated Use SessionPayload (src/types/tenancy.ts). Kept as an alias for existing imports. */
export type WorkerSession = SessionPayload;

export const workerAuth = {
  me: () => get<SessionPayload>('/api/auth/me'),
  login: (email: string, password: string) => post<SessionPayload>('/api/auth/login', { email, password }),
  /** Organiser sign-up (201 + session cookie). */
  signup: (input: SignupInput) => post<SessionPayload>('/api/auth/signup', input),
  logout: () => post<{ success: boolean }>('/api/auth/logout'),
  /** Captain invite link: the token from /invite#<token>; sets the session cookie. */
  invite: (token: string) => post<SessionPayload & { redirect: string }>('/api/auth/invite', { token }),
  changePassword: (current_password: string, new_password: string) =>
    post<{ success: boolean }>('/api/auth/password', { current_password, new_password }),
};
