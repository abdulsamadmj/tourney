/** Worker auth calls (cookie session). Used by AuthContext when VITE_BACKEND=cloudflare. */
import type { Profile, Team } from '@/types/database.types';
import { get, post } from './api';

export interface WorkerSession {
  user: { id: string; email: string | null; must_change_password: boolean } | null;
  profile: Profile | null;
  captainTeam: Team | null;
}

export const workerAuth = {
  me: () => get<WorkerSession>('/api/auth/me'),
  login: (email: string, password: string) => post<WorkerSession>('/api/auth/login', { email, password }),
  logout: () => post<{ success: boolean }>('/api/auth/logout'),
  /** Captain invite link: the token from /invite#<token>; sets the session cookie. */
  invite: (token: string) => post<WorkerSession & { redirect: string }>('/api/auth/invite', { token }),
  changePassword: (current_password: string, new_password: string) =>
    post<{ success: boolean }>('/api/auth/password', { current_password, new_password }),
};
