/**
 * Platform console API client (docs/design/AUTH_PLATFORM_PLAN.md 3.3, 4.2). Cloudflare backend only:
 * the demo and Supabase backends have no console. WP-E owns this file (and may mock it until WP-C
 * lands); the endpoints and types are the contract.
 */
import type {
  AbuseReport,
  AuditAction,
  AuditPage,
  DisableIpResult,
  OkResult,
  PlatformOverview,
  PlatformSettingsPatch,
  PlatformSettingsResponse,
  PlatformTournamentQuery,
  PlatformTournamentsPage,
  PlatformUserDetail,
  PlatformUserQuery,
  PlatformUsersPage,
  ResetPasswordResult,
} from '@/types/platform';
import { api, get, patch, post } from './api';

/** `?a=1&b=2` from the defined, non-empty values. */
function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const id = (v: string) => encodeURIComponent(v);

/** GET /api/platform/audit (WP-C): 100 per page, newest first. */
export interface PlatformAuditQuery {
  /** An exact action, or a group such as `user` (matches `user.*`). */
  action?: AuditAction | 'user' | 'tournament' | 'setting' | 'impersonation' | 'abuse';
  /** `<type>:<id>`, a bare type (`tournament`), or a bare id. Exact match, no label search. */
  target?: string;
  /** Actor user id (not an email). */
  actor?: string;
  /** Actor email contains this (case-insensitive), 2-80 characters. */
  actor_email?: string;
  /** Inclusive ISO bounds on the entry time. */
  since?: string;
  until?: string;
  /** The previous page's `next_cursor` (a numeric string). */
  cursor?: string;
}

export const platformApi = {
  overview: () => get<PlatformOverview>('/api/platform/overview'),

  users: (q: PlatformUserQuery = {}) => get<PlatformUsersPage>(`/api/platform/users${qs({ ...q })}`),
  user: (userId: string) => get<PlatformUserDetail>(`/api/platform/users/${id(userId)}`),
  disableUser: (userId: string, reason?: string) => post<OkResult>(`/api/platform/users/${id(userId)}/disable`, { reason }),
  enableUser: (userId: string) => post<OkResult>(`/api/platform/users/${id(userId)}/enable`),
  signOutUser: (userId: string) => post<OkResult>(`/api/platform/users/${id(userId)}/sign-out`),
  resetPassword: (userId: string) => post<ResetPasswordResult>(`/api/platform/users/${id(userId)}/reset-password`),
  setPlatformAdmin: (userId: string, grant: boolean) => post<OkResult>(`/api/platform/users/${id(userId)}/platform-admin`, { grant }),
  /** `confirm_email` is the email, or the name for a captain (no real email). 409 `owns_tournaments`. */
  deleteUser: (userId: string, confirm_email: string) => api<OkResult>('DELETE', `/api/platform/users/${id(userId)}`, { confirm_email }),
  /** Sets the impersonation cookie; reload the session (AuthContext) afterwards. */
  impersonate: (userId: string) => post<OkResult>(`/api/platform/users/${id(userId)}/impersonate`),
  stopImpersonating: () => post<OkResult>('/api/platform/impersonation/stop'),

  tournaments: (q: PlatformTournamentQuery = {}) => get<PlatformTournamentsPage>(`/api/platform/tournaments${qs({ ...q })}`),
  /** 409 `auction_live` while its auction runs: confirm, then resend with `force: true`. */
  disableTournament: (tournamentId: string, o: { reason?: string; force?: boolean } = {}) =>
    post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/disable`, o),
  enableTournament: (tournamentId: string) => post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/enable`),
  setVisibility: (tournamentId: string, is_public: boolean) => post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/visibility`, { is_public }),
  transferTournament: (tournamentId: string, user_id: string) => post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/transfer`, { user_id }),
  deleteTournament: (tournamentId: string, confirm_name: string) => api<OkResult>('DELETE', `/api/platform/tournaments/${id(tournamentId)}`, { confirm_name }),

  settings: () => get<PlatformSettingsResponse>('/api/platform/settings'),
  updateSettings: (changes: PlatformSettingsPatch) => patch<PlatformSettingsResponse>('/api/platform/settings', changes),

  audit: (q: PlatformAuditQuery = {}) => get<AuditPage>(`/api/platform/audit${qs({ ...q })}`),
  abuse: () => get<AbuseReport>('/api/platform/abuse'),
  disableIp: (ip: string) => post<DisableIpResult>('/api/platform/abuse/disable-ip', { ip }),
};

export type PlatformApi = typeof platformApi;
